"""Independent packers and bidirectional loopback transfers. See README.md."""
import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import selectors
import shutil
import subprocess
import sys
import tempfile
import time

import libtorrent as lt

HERE = Path(__file__).resolve().parent
CLI = [sys.executable, "-B", "-m", "modelswarm"]


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def run(command, env):
    result = subprocess.run(command, env=env, check=False, timeout=120, stdout=subprocess.PIPE, text=True)
    if result.returncode:
        raise RuntimeError(f"{command} failed ({result.returncode}): {result.stdout}")
    return result.stdout


def wait_for_peer(stream, command, timeout):
    # Readability guarantees bytes, not a complete line. A partial event must
    # not keep a stalled child alive beyond the original deadline.
    deadline = time.monotonic() + timeout
    pending = bytearray()
    os.set_blocking(stream.fileno(), False)
    with selectors.DefaultSelector() as events:
        events.register(stream, selectors.EVENT_READ)
        while (remaining := deadline - time.monotonic()) > 0 and events.select(remaining):
            try:
                chunk = os.read(stream.fileno(), 65536)
            except BlockingIOError:
                continue
            if not chunk:
                raise RuntimeError(f"Seeder exited early: {command}")
            pending.extend(chunk)
            lines = pending.split(b"\n")
            pending = lines.pop()
            for line in lines:
                if line.startswith(b"{") and (event := json.loads(line)).get("event") == "seeding":
                    return event["peer"]
                print(line.decode().strip(), flush=True)
            if len(pending) > 1024 * 1024:
                raise RuntimeError(f"Seeder output line too long: {command}")
    raise TimeoutError(f"Seeder not ready: {command}")


@contextmanager
def seeder(command, env, *, ready_timeout=60):
    process = subprocess.Popen(command, env=env, stdin=subprocess.PIPE, stderr=subprocess.STDOUT, stdout=subprocess.PIPE, bufsize=0)
    try:
        yield wait_for_peer(process.stdout, command, ready_timeout)
        if command[0] == sys.executable:
            process.terminate()
        output = process.communicate(timeout=10)[0]
        if process.wait(timeout=10) not in ((0, -15, 130) if command[0] == sys.executable else (0,)):
            raise RuntimeError(f"{command} failed: {output.decode()}")
    finally:
        if process.poll() is None:
            process.kill()
        process.wait()
        process.stdin.close()
        process.stdout.close()


def verify(folder, files):
    for file in files:
        path = folder / file['name']
        if path.stat().st_size != file['size'] or digest(path) != file['sha256']:
            raise ValueError(f"Received file mismatch: {path}")


def compare(work, source, pf, nf, env, pack_only, repo_pack):
    ms_torrent, pf_torrent, nf_torrent = [work / (client + ".torrent") for client in ('ms', 'pf', 'nf')]
    files = [dict(name=p.relative_to(source).as_posix(), size=p.stat().st_size, sha256=digest(p))
             for p in source.rglob("*") if p.is_file()]
    repo = "test/" + source.name
    revision = "0123456789abcdef0123456789abcdef01234567" if repo_pack else None
    options = ["--repo", repo, "--revision", revision] if repo_pack else []
    if repo_pack:
        # Both staged packers must exclude this dummy file from NostrFace's expected set.
        with (source / "id_ed25519").open("xb") as dummy:
            dummy.write(b"excluded test fixture")
    meta = json.loads(run([*CLI, "pack", source, "-o", ms_torrent, *options], env))
    v1, v2 = meta["infohash_v1"], meta["infohash_v2"]
    run([*pf, "pack", source, pf_torrent, *([repo, revision] if repo_pack else [])], env)
    event = work / "event.json"
    event.write_text(json.dumps(dict(modelId=repo, revision=revision, infoHashHex=v1, infoHashV2=v2,
                                     files=files, trackers=[], categories=["pirateface"])))
    run([*nf, "pack", source, nf_torrent, event], env)
    reference = lt.torrent_info(ms_torrent.read_bytes()).info_section()
    for torrent in [ms_torrent, pf_torrent, nf_torrent]:
        raw = torrent.read_bytes()
        info = lt.torrent_info(raw).info_section()
        if info != reference:
            raise ValueError(f"Different info bytes in {torrent}")
        if hashlib.sha1(info).hexdigest() != v1 or hashlib.sha256(info).hexdigest() != v2:
            raise ValueError(f"Wrong infohash in {torrent}")
        # Keep the upstream packer's own metadata on each return trip.
        # Remove external transport hints before its seeding engine starts.
        meta = lt.bdecode(raw)
        clean = lt.bencode({k: meta[k] for k in (b"info", b"piece layers") if k in meta})
        if lt.torrent_info(clean).info_section() != reference:
            raise ValueError("Stripping transport hints changed the swarm")
        torrent.with_suffix(".local").write_bytes(clean)
    name = lt.bdecode(reference)[b"name"].decode()
    print("All three packers agree", name, v1, v2, sum(f["size"] for f in files), "bytes", flush=True)
    if pack_only:
        return
    expected = ["--expect-v1", v1, "--expect-v2", v2]
    pf_dest, nf_dest = work / "pf-in", work / "nf-in"
    with seeder([*CLI, "seed-torrent", ms_torrent, source, *expected], env) as peer:
        for client, dest, folder, adapter in [("Pirate Face", pf_dest, pf_dest / name, pf),
                                               ("NostrFace", nf_dest, nf_dest, nf)]:
            dest.mkdir()
            run([*adapter, "pull", dest, ms_torrent, peer], env)
            verify(folder, files)
            print("ModelSwarm ->", client, "all SHA-256 digests match", flush=True)
    for client, dest, adapter, archive in [("Pirate Face", pf_dest, pf, pf_torrent),
                                           ("NostrFace", nf_dest, nf, nf_torrent)]:
        with seeder([*adapter, "seed", dest, archive.with_suffix(".local")], env) as peer:
            output = work / (client + "-out")
            run([*CLI, "pull-torrent", archive, "--peer", peer, "-o", output, *expected, "--timeout", "40"], env)
            verify(output, files)
            print(client, "-> ModelSwarm all SHA-256 digests match", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pf-python", required=True, type=Path)
    parser.add_argument("--nf-dist", required=True, type=Path)
    parser.add_argument("--gguf", type=Path)
    parser.add_argument("--pack-only", action="store_true")
    parser.add_argument("--repo-pack", action="store_true", help="test v1.1 repository naming and staged exclusions")
    args = parser.parse_args()
    pf = [args.pf_python.absolute(), "-B", HERE / "pf_client.py"]
    nf = ["node", HERE / "nostrface.mjs", args.nf_dist.resolve()]
    with tempfile.TemporaryDirectory(prefix="ms-interop-") as tmp:
        work = Path(tmp).resolve()
        env = dict(PATH=os.environ["PATH"], HOME=str(work), PYTHONPATH=str(HERE.parent / "src"),
                   PF_LISTEN="127.0.0.1:0", PF_NO_DHT="1", PF_STALL_TIMEOUT="20", PF_NO_INCOMING="1", PF_NO_PATCH="1")
        source = work / "interop"
        source.mkdir()
        if args.gguf:
            shutil.copyfile(args.gguf, source / args.gguf.name)
        else:
            (source / "docs").mkdir()
            (source / "docs" / "notes.txt").write_text("A multi-piece sample.\n" * 84077)
            (source / "README.md").write_text("Independent transfers.\n" * 129)
        compare(work, source, pf, nf, env, args.pack_only, args.repo_pack)


if __name__ == "__main__":
    main()

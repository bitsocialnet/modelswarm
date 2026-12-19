"""Use the packaged Mac worker to share a verified GGUF through two existing archives."""
import argparse
from pathlib import Path
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import threading
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
NATIVE = Path(sys.executable).resolve().parents[2]
sys.path.insert(0, str(NATIVE))
import cache_seeding as cache
import libtorrent as lt
import worker
from modelswarm.engine import download_file, file_sha256, session_settings


def check(args, temp):
    catalogue = json.loads((NATIVE / "openface.json").read_text())
    if args.qwen:
        repo = file = catalogue["demo"]
        listings = json.loads((HERE.parents[1] / "src/data/nostrface.json").read_text())
        nostr, = [row for row in listings["entries"]
                  if (row["name"], row["revision"]) == (repo["name"], repo["revision"])]
    else:
        repo, = [r for r in catalogue["entries"] if r["name"] == "unsloth/SmolLM2-360M-Instruct-GGUF"]
        file = repo["files"][0]
        nostr = repo
    digest = file["sha256"]
    demo = worker.model("demo")
    records = cache.catalogue(NATIVE, demo)
    if args.gguf or args.qwen:
        store = temp / ".openagents/models"
        store.mkdir(parents=True)
        shutil.copyfile(args.gguf or args.qwen, store / "renamed.gguf")
    # Limit the test to one pinned model even after a catalogue refresh.
    staging = temp / "staging"
    staging.mkdir()
    native = NATIVE
    if args.rebuild:
        # Give the worker only the catalogue pins and the NostrFace archive.
        # The independent Pirate Face receiver retains its original reference.
        native = temp / "native"
        (native / "weights").mkdir(parents=True)
        shutil.copyfile(NATIVE / "swarm-sources.json", native / "swarm-sources.json")
        original = NATIVE / "weights" / (nostr["infohashV2"] + ".torrent")
        shutil.copyfile(original, native / "weights" / original.name)
        assert not (native / "weights" / (repo["pirateFace"]["infohashV2"] + ".torrent")).exists()
    share = cache.Sharing(native, demo, records, staging, 100, file["bytes"], lambda *a, **kw: None)
    share.sources["scarce"] = [digest]
    try:
        share.check_caches()
        if args.fetch:
            share.rescue()
        assert set(share.active) == {digest} and share.failed == 0, (share.failed, share.downloaded)
        assert file_sha256(staging / digest) == digest
        if args.rebuild:
            pirate = repo["pirateFace"]
            ti = share.handles[pirate["infohashV2"]].torrent_file()
            assert str(ti.info_hashes().v1) == pirate["infohash"] and share.downloaded == 0
            print("Rebuilt without Pirate Face metadata", ti.name(), pirate["infohash"], flush=True)
        deadline = time.monotonic() + 60
        while not share.last or share.last["swarms"] < (3 if args.qwen else 2):
            if time.monotonic() > deadline:
                raise TimeoutError("Expected all verified swarms to become ready")
            share.report()
            time.sleep(0.1)
        settings = share.session.get_settings()
        assert not settings["enable_dht"] and settings["listen_interfaces"] == "127.0.0.1:0"
        peer = f"127.0.0.1:{share.session.listen_port()}"
        print("Verified", file["path"], digest, share.last, flush=True)
        if args.qwen:
            # The original signed v0 torrent remains usable alongside both hybrids.
            dest = temp / "v0"
            dest.mkdir()
            received = download_file(
                {**demo, "sources": []}, dest, peers=[("127.0.0.1", share.session.listen_port())],
                discovery=False, timeout=60, rate=0, checkpoint_interval=5,
                cancel=threading.Event(), emit=lambda *args, **kwargs: None,
            )
            status = share.handles[None].status()
            assert file_sha256(received) == digest and status.total_payload_upload > 0 and not status.total_payload_download
            print("ModelSwarm v0", demo["torrent"]["infohash_v2"], "SHA-256 matched", file["bytes"], flush=True)
        for client, command, swarm in [
            ("NostrFace", ["node", HERE / "nostrface.mjs", args.nf_dist.resolve()], nostr),
            ("Pirate Face", [args.pf_python.absolute(), "-B", HERE / "pf_client.py"], repo["pirateFace"]),
        ]:
            dest = temp / client
            dest.mkdir()
            archive = NATIVE / "weights" / (swarm["infohashV2"] + ".torrent")
            env = dict(HOME=str(temp), PATH=os.environ["PATH"], PF_LISTEN="127.0.0.1:0", PF_NO_DHT="1", PF_STALL_TIMEOUT="20")
            selection = [] if args.qwen and client == "Pirate Face" else [file["path"]]
            if client == "NostrFace":
                # WebTorrent deselects the last shared piece when its virtual
                # BEP-47 padding file is excluded. Request that pad too.
                paths = lt.bdecode(archive.read_bytes())[b"info"][b"files"]
                index, = (i for i, f in enumerate(paths) if f[b"path"] == [file["path"].encode()])
                following = paths[index + 1:index + 2]
                if following and following[0].get(b"attr") == b"p":
                    selection.append(b"/".join(following[0][b"path"]).decode())
            subprocess.run([*command, "pull", dest, archive, peer, *selection], env=env, check=True, timeout=90)
            received, = dest.rglob(file["path"])
            assert file_sha256(received) == digest
            status = share.handles[swarm["infohashV2"]].status()
            assert status.total_payload_upload > 0 and not status.total_payload_download
            print(client, swarm["infohash"], "SHA-256 matched", status.total_payload_upload, "bytes uploaded", flush=True)
    finally:
        share.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pf-python", required=True, type=Path)
    parser.add_argument("--nf-dist", required=True, type=Path)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--gguf", type=Path)
    action.add_argument("--qwen", type=Path, help="seed the signed v0 and both existing Qwen hybrids")
    action.add_argument("--fetch", action="store_true", help="download the pinned SmolLM2 GGUF from Hugging Face")
    parser.add_argument("--rebuild", action="store_true", help="with --qwen, withhold the Pirate Face torrent from the worker")
    args = parser.parse_args()
    if args.rebuild and not args.qwen:
        parser.error("--rebuild requires --qwen")
    with tempfile.TemporaryDirectory() as work:
        # Keep real hashing, file selection, downloads and peer engines. Confine
        # the server to localhost and replace only the public peer address policy.
        with patch.dict(os.environ, HOME=str(Path(work).resolve())), patch.object(cache, "public_source_filter", lt.ip_filter), \
                patch.object(cache, "session_settings", lambda _, rate: session_settings(False, rate)):
            check(args, Path(work).resolve())


if __name__ == "__main__":
    main()

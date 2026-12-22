"""Exercise the installed worker's real Hub download with one loopback seed and no origin."""
import hashlib
import io
import json
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory
import time
from unittest.mock import patch

native, profile, fixture = map(Path, sys.argv[1:4])
sys.path.insert(0, str(native))
import libtorrent as lt
import worker
from modelswarm import fit, swarm
from modelswarm.engine import session_settings
from modelswarm.upstream import OriginUnavailable, PublicHub

request = json.loads(sys.stdin.read())
target = request["target"]
digest = request["sha256"]
pin = fit.catalogue_files(target["repo"], target["revision"])[target["path"], digest]
assert pin["bytes"] == target["bytes"] == fixture.stat().st_size
with fixture.open("rb") as weights:
    assert hashlib.file_digest(weights, "sha256").hexdigest() == digest
archive = pin["swarms"][0]["v2"]
raw = (native / "weights" / (archive + ".torrent")).read_bytes()
receive = swarm.receive


def local_settings(discovery, rate):
    assert not discovery
    return session_settings(False, rate)


def local_peer(entry, path, identity, *args, **kwargs):
    assert identity == archive and not entry["sources"]
    return receive(entry, path, identity, *args, peer=("127.0.0.1", session.listen_port()), **kwargs)


with TemporaryDirectory(dir=profile) as seed:
    shutil.copyfile(fixture, Path(seed) / digest)
    session = lt.session(local_settings(False, 0))
    params = swarm.upload_params(raw, [dict(pin, path=target["path"])], Path(seed), archive)
    handle = session.add_torrent(params)
    end = time.monotonic() + 20
    while not handle.status().is_finished and time.monotonic() < end:
        time.sleep(0.05)
    assert handle.status().is_finished
    prompt = json.loads((native / "test-prompts.json").read_text())["planet-v1"]
    packet = {"prompt": prompt, "target": target, "expectedRoot": pin["piecesRoot"]}
    args = ["worker", "swarm", str(profile / "models"), digest, "--request"]
    missing = OriginUnavailable(404, "origin missing", "RepoNotFound")
    with patch.object(sys, "argv", args), patch.object(sys, "stdin", io.StringIO(json.dumps(packet))), \
            patch.object(PublicHub, "_get_metadata", side_effect=missing), \
            patch.object(PublicHub, "_response", side_effect=AssertionError("Unexpected HTTP request")), \
            patch.object(swarm, "session_settings", local_settings), patch.object(swarm, "receive", side_effect=local_peer):
        worker.main()
    assert handle.status().total_payload_upload >= pin["bytes"]
    session.remove_torrent(handle)

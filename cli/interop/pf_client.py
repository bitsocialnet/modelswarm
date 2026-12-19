"""Adapter for an isolated, unmodified Pirate Face install. No API calls."""
from pathlib import Path
import json
import re
import sys
import tempfile
import time
from types import SimpleNamespace

import libtorrent as lt
from pirateface.client.torrent.session import _get_session
from pirateface.client.files import _relative, real_files
from pirateface.fleet.download import fetch_model
from pirateface.seed import hybrid


def pack(directory, torrent, repo=None, revision=None):
    # Pirate Face requires an announce field. It lives outside info.
    trackers = ["http://127.0.0.1:1/announce"]
    if repo is None:
        raw, v1, v2 = hybrid.build(directory, trackers)
    else:
        from pirateface._internal.folders import packing_name
        from pirateface.seed.submit.helpers import build_torrent
        name = packing_name(repo, revision)
        if not re.fullmatch(r"[A-Za-z0-9._-]+@[0-9a-f]{12}", name):
            raise ValueError("Expected a single v1.1 staging folder")
        with tempfile.TemporaryDirectory() as staging:
            _, _, raw, v1, v2 = build_torrent(Path(directory), Path(staging), name, trackers)
    Path(torrent).write_bytes(raw)
    print(v1, v2)


def run(mode, directory, torrent, peer=None, selected=None):
    session = _get_session()
    session.apply_settings({"enable_natpmp": False, "enable_lsd": False})
    settings = session.get_settings()
    assert settings["listen_interfaces"] == "127.0.0.1:0" and not settings["enable_dht"]
    ti = lt.torrent_info(Path(torrent).read_bytes())
    assert set(lt.bdecode(Path(torrent).read_bytes())) <= {b"info", b"piece layers"}
    hashes = ti.info_hashes()
    assert mode in ("pull", "seed")
    # Give Smart Seeding an existing, local handle so it never asks a site for
    # metadata or trackers. It selects, checks, flushes and seeds the payload.
    model = SimpleNamespace(repo_id="test/" + ti.name(), infohash=str(hashes.v1))
    # Pirate Face retains the root prefix for a one-entry file store.
    files = [SimpleNamespace(path=_relative(ti, i)) for i in real_files(ti.layout())]
    if selected:
        files = [file for file in files if file.path == selected]
        assert len(files) == 1
    params = lt.add_torrent_params()
    params.flags |= lt.torrent_flags.default_dont_download
    params.ti, params.save_path = ti, directory
    handle = session.add_torrent(params)
    if mode == "pull":
        assert re.fullmatch(r"127\.0\.0\.1:\d+", peer)
        handle.connect_peer(("127.0.0.1", int(peer.split(":")[-1])))
    fetch_model(model, files, Path(directory), {model.infohash: handle})
    if mode == "pull":
        assert handle.status().total_payload_download > 0
        session.remove_torrent(handle)
        return
    print(json.dumps({"event": "seeding", "peer": f"127.0.0.1:{session.listen_port()}"}), flush=True)
    sys.stdin.read()
    for _ in range(20):
        if handle.status().total_payload_upload > 0:
            break
        time.sleep(0.1)
    assert handle.status().total_payload_upload > 0
    session.remove_torrent(handle)


if __name__ == "__main__":
    if sys.argv[1] == "pack":
        pack(*sys.argv[2:])
    else:
        run(*sys.argv[1:])

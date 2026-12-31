"""Prove the packaged seeder uploads and stops on a local, trackerless v2 fixture."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import signal
import sys
import tempfile
import threading
from unittest.mock import patch

# Run this with the interpreter inside the app: native/python/bin/python3.11 or native/python/python.exe.
NATIVE = next(folder for folder in Path(sys.executable).resolve().parents if folder.name == "native")
sys.path.insert(0, str(NATIVE))
import worker
from modelswarm.engine import MIB, describe_file, download_file, session_settings


def test_cancel(folder):
    from modelswarm.engine import InterruptedDownload
    cancelled = threading.Event()
    cancelled.set()
    with patch.object(worker.lt, "session") as session, patch.object(worker, "download_file") as transfer:
        for operation in (lambda: worker.seed({}, folder, cancelled),
                          lambda: worker.download({}, folder, True, cancelled)):
            try:
                operation()
            except InterruptedDownload:
                pass
            else:
                raise AssertionError("A cancelled operation was accepted")
        session.assert_not_called()
        transfer.assert_not_called()

    previous = signal.getsignal(signal.SIGTERM)

    def interrupted_check(*_):
        signal.raise_signal(signal.SIGTERM)
        return "ready"

    try:
        for command in ("status", "seed", "swarm"):
            with patch.object(sys, "argv", ["worker", command, str(folder), "demo"]), \
                    patch.object(worker, "local_state", interrupted_check), patch.object(worker, "seed") as seed:
                try:
                    worker.main()
                except SystemExit as stopped:
                    assert stopped.code == 130
                else:
                    raise AssertionError("A cancelled file check continued")
                seed.assert_not_called()
    finally:
        signal.signal(signal.SIGTERM, previous)
    print("Stopped during verification without starting a session.")


def test_share(folder):
    source = folder / "fixture.txt"
    source.write_bytes(b"modelswarm\n" * (2 * MIB // 11))
    entry = describe_file(source, source.name, "text", [])
    settings = session_settings(False, 0)
    assert settings["listen_interfaces"] == "127.0.0.1:0" and not settings["enable_dht"]
    session = worker.lt.session(settings)
    ready, sent, stop = threading.Event(), threading.Event(), threading.Event()

    def notice(event, uploaded):
        assert event == "seed"
        ready.set()
        if uploaded:
            sent.set()

    with patch.object(worker, "emit", notice), ThreadPoolExecutor(1) as pool:
        future = pool.submit(worker.share, entry, source, stop, session)
        try:
            assert ready.wait(10), "No local seeder"
            staging = folder / "staging"
            staging.mkdir()
            payload = download_file(
                entry, staging, peers=[("127.0.0.1", session.listen_port())],
                discovery=False, timeout=10, rate=0, checkpoint_interval=5,
                cancel=threading.Event(), emit=lambda *_args, **_kwargs: None,
            )
            assert sent.wait(5) and payload.read_bytes() == source.read_bytes()
        finally:
            stop.set()
            future.result(timeout=5)
        print(f"Seeded and verified {entry['size']} bytes on loopback, stopped cleanly.")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as root:
        test_cancel(Path(root).resolve())
        test_share(Path(root).resolve())

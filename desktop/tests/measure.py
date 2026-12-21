"""Collect repeatable local trials against a prepared Mac runtime. Does not fetch, sign or publish."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "desktop"))
import worker
from modelswarm.engine import check_file, create_file_torrent


def identity(path):
    snapshot = json.loads((ROOT / "src/data/openface.json").read_text())
    files = [{**snapshot["demo"], "quantization": "Q4_K_M"}]
    files.extend(f for entry in snapshot["entries"] for f in entry["files"])
    matches = [f for f in files if f["bytes"] == path.stat().st_size]
    for file in matches:
        entry = {"path": file["path"], "sha256": file["sha256"], "size": file["bytes"], "format": "gguf"}
        try:
            check_file(entry, path, check_root=False)
        except ValueError:
            continue
        _, torrent = create_file_torrent(path)
        if str(torrent.layout().root(0)) != file["piecesRoot"]:
            raise ValueError("Pieces root mismatch")
        return {"path": file["path"], "sha256": file["sha256"], "pieces_root": file["piecesRoot"],
                "quantization": file["quantization"]}
    raise ValueError("Supply an exact GGUF from the catalogue")


def trial(native, path, workload, context):
    worker.ROOT = native
    prompt = json.loads((native / "test-prompts.json").read_text())[workload]
    settings = worker.run_settings({"context": context, "cacheType": "f16", "gpuLayers": "auto"})
    worker.infer(path, prompt, settings)


def measure(native, path, file, workload, context):
    trials = []
    for index in range(3):
        print(f"{file['path']} / {workload} / {context} / trial {index + 1}", file=sys.stderr)
        # A fresh process ensures ru_maxrss does not include previous measurements.
        raw = subprocess.check_output([sys.executable, "-IB", __file__, "--native", str(native),
                                       "--single", workload, str(context), str(path)])
        event = json.loads(raw)
        if event["event"] != "result":
            raise ValueError("Missing result")
        report = {**event["metrics"], "verdict": event["verdict"]}
        if report["profile"]["workload"] != workload:
            raise ValueError("Unexpected benchmark prompt")
        print(event["verdict"], "expected text", report["profile"].get("sample_match"), file=sys.stderr)
        trials.append(report)
    return {"file": file, "trials": trials}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--native", required=True, type=Path, help="directory containing llama/ and test-prompts.json")
    parser.add_argument("--single", nargs=2, help=argparse.SUPPRESS)
    parser.add_argument("files", nargs="+", type=Path)
    args = parser.parse_args()
    if args.single:
        trial(args.native, args.files[0], args.single[0], int(args.single[1]))
        return
    if (args.native / "test-prompts.json").read_bytes() != (ROOT / "cli/src/modelswarm/test-prompts.json").read_bytes():
        raise ValueError("Rebuild the app to pick up the current prompts")
    version = subprocess.run([str(args.native / "llama/llama-completion"), "--version"],
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, check=True, text=True)
    if "build 13171," not in version.stdout:
        raise ValueError("Expected llama.cpp b13171")
    measurements = []
    for path in args.files:
        file = identity(path)
        for workload, context in [("planet-v1", 2048), ("inventory-v1", 8192)]:
            measurements.append(measure(args.native, path, file, workload, context))
    print(json.dumps({"date": datetime.now(timezone.utc).date().isoformat(), "runs": measurements}, indent=2))


if __name__ == "__main__":
    main()

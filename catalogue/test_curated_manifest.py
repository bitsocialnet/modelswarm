from contextlib import contextmanager
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from catalogue import curated_manifest as builder
from modelswarm.engine import describe_file


class CuratedManifestTests(unittest.TestCase):
    def test_every_curated_repository_fits_an_ipfs_manifest(self):
        for entry in json.loads(builder.CATALOGUE.read_bytes())["entries"]:
            total = sum(file["bytes"] for file in entry["files"])
            size = builder.piece_size(total)
            with self.subTest(repo=entry["name"]):
                self.assertLess(total / size * 32 * 4 / 3, builder.MAX_IPFS_MANIFEST_BYTES * 0.9)
                self.assertLessEqual(size, 16 * builder.MIB)

    def test_manifest_holds_the_bytes_that_were_hashed_and_refuses_other_ones(self):
        with tempfile.TemporaryDirectory() as directory:
            weights = Path(directory) / "tiny.gguf"
            weights.write_bytes(b"GGUF" + (3).to_bytes(4, "little") + bytes(16) + bytes(5 * builder.MIB))
            pin = describe_file(weights, "tiny.gguf", "gguf", [])
            entry = {"name": "owner/tiny-GGUF", "revision": "a" * 40, "license": "apache-2.0",
                     "files": [{"path": "tiny.gguf", "bytes": pin["size"], "sha256": pin["sha256"], "piecesRoot": pin["pieces_root"]}]}

            @contextmanager
            def payload(*_args):
                yield weights

            with patch.object(builder, "_hub_payload", payload):
                manifest = json.loads(builder.curated_manifest(entry, "curated-v1"))
                self.assertEqual((manifest["name"], manifest["license"]), ("owner/tiny-GGUF", "apache-2.0"))
                self.assertEqual(manifest["files"][0]["sources"][0]["url"],
                                 f"https://huggingface.co/owner/tiny-GGUF/resolve/{'a' * 40}/tiny.gguf")
                # Larger pieces shorten the manifest and leave the pinned root as it is.
                with patch.object(builder, "piece_size", return_value=4 * builder.MIB):
                    larger = builder.curated_manifest(entry, "curated-v1")
                self.assertEqual(json.loads(larger)["files"][0]["pieces_root"], pin["pieces_root"])
                self.assertLess(len(larger), len(json.dumps(manifest)))
                for field, other in (("bytes", pin["size"] + 1), ("sha256", "0" * 64), ("piecesRoot", "0" * 64)):
                    changed = {**entry, "files": [{**entry["files"][0], field: other}]}
                    with self.subTest(field=field), self.assertRaisesRegex(ValueError, "differs from the curated"):
                        builder.curated_manifest(changed, "curated-v1")


if __name__ == "__main__":
    unittest.main()

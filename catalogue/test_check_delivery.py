"""Offline tests for bounded Hub checks and model-specific memory geometry."""
import json
from pathlib import Path
import struct
import unittest
from urllib.request import Request

from check_delivery import DATA, HubRedirect, LIMIT, header_fields


def string(text):
    return struct.pack("<Q", len(text)) + text.encode("ascii")


def prefix(arch, **fields):
    result = b"GGUF" + struct.pack("<IQQ", 3, 5, len(fields) + 1)
    result += string("general.architecture") + struct.pack("<I", 8) + string(arch)
    for key, value in fields.items():
        result += string(arch + "." + key) + struct.pack("<II", 4, value)
    return result


class HeaderTests(unittest.TestCase):
    def test_f16_kv_cost_requires_complete_attention_geometry(self):
        fields = {"context_length": 32768, "block_count": 40, "embedding_length": 5120,
                  "attention.head_count": 40, "attention.head_count_kv": 8}
        info = header_fields(prefix("qwen3", **fields))
        self.assertEqual(info, {"architecture": "qwen3", "maxContext": 32768, "kvBytesPerToken": 163840})
        for raw in (prefix("qwen35", **fields), prefix("qwen3", **fields)[:-1],
                    prefix("llama", **fields, **{"attention.sliding_window": 4096})):
            self.assertNotIn("kvBytesPerToken", header_fields(raw))

    def test_bad_or_unbounded_headers_do_not_create_estimates(self):
        raw = prefix("qwen3")
        self.assertEqual(header_fields(raw + b"x" * LIMIT), {"architecture": "qwen3"})
        for bad in (raw[:4], raw[:-1], raw[:24] + struct.pack("<Q", 2**40), b"bad magic", prefix("invalid/trust")):
            self.assertEqual(header_fields(bad), {})

    def test_redirect_requires_correct_revision_digest_size_and_known_host(self):
        handler = HubRedirect()
        handler.expected = {"sha256": "d" * 64, "bytes": 100000}
        handler.revision = "a" * 40
        request = Request("https://huggingface.co/owner/repo/resolve/main/model.gguf")
        headers = {"x-linked-etag": "d" * 64, "x-linked-size": "100000", "x-repo-commit": handler.revision}
        target = "https://cas-bridge.xethub.hf.co/object"
        for field in headers:
            with self.assertRaises(ValueError):
                handler.redirect_request(request, None, 302, "", {**headers, field: "wrong"}, target)
        for url in ("http://x.hf.co/f", "https://x.hf.co.invalid/f", "https://user@x.hf.co/f", "https://x.hf.co:9443/f"):
            with self.assertRaises(ValueError):
                handler.redirect_request(request, None, 302, "", headers, url)
        self.assertEqual(handler.redirect_request(request, None, 302, "", headers, target).full_url, target)
        self.assertTrue(handler.matched)

    def test_every_dated_observation_is_bound_to_the_pinned_catalogue(self):
        catalogue = json.loads((DATA / "openface.json").read_bytes())
        pairs = [(catalogue["demo"], catalogue["demo"])]
        pairs += [(repo, file) for repo in catalogue["entries"] for file in repo["files"]]
        expected = {(f"https://huggingface.co/{repo['name']}/resolve/{repo['revision']}/{file['path']}", file["sha256"], file["bytes"])
                    for repo, file in pairs}
        rows = json.loads((Path(__file__).resolve().parents[1] / "cli/src/modelswarm/delivery.json").read_bytes())
        self.assertEqual(len(rows), len(expected))
        self.assertEqual({(row["url"], row["sha256"], row["bytes"]) for row in rows}, expected)
        for row in rows:
            self.assertIs(type(row["available"]), bool)
            self.assertRegex(row["checkedAt"], r"^\d{4}-\d\d-\d\dT")

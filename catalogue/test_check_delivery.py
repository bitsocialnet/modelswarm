"""Offline tests for bounded Hub checks and model-specific memory geometry."""
import json
from pathlib import Path
import struct
import unittest
from urllib.request import Request

from check_delivery import DATA, HubRedirect, LIMIT, header_fields, swarm_pins


def string(text):
    return struct.pack("<Q", len(text)) + text.encode("ascii")


def prefix(arch, **fields):
    result = b"GGUF" + struct.pack("<IQQ", 3, 5, len(fields) + 1)
    result += string("general.architecture") + struct.pack("<I", 8) + string(arch)
    for key, value in fields.items():
        result += string(arch + "." + key)
        if isinstance(value, list):
            kind = 7 if type(value[0]) is bool else 4
            result += struct.pack("<IIQ", 9, kind, len(value))
            result += b"".join(struct.pack("<?" if kind == 7 else "<I", v) for v in value)
        else:
            result += struct.pack("<II", 4, value)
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

    def test_qwen35_only_full_attention_scales_with_context(self):
        fields = {"block_count": 32, "attention.head_count_kv": 4, "rope.dimension_sections": [11, 11, 10, 0],
                  "attention.key_length": 256, "attention.value_length": 256, "ssm.conv_kernel": 4,
                  "ssm.inner_size": 4096, "ssm.state_size": 128, "ssm.group_count": 16, "full_attention_interval": 4}
        expected = {"architecture": "qwen35", "kvBytesPerToken": 32768, "recurrentBytes": 52690944}
        self.assertEqual(header_fields(prefix("qwen35", **fields)), expected)
        self.assertEqual(header_fields(prefix("qwen35", **(fields | {"block_count": 33, "nextn_predict_layers": 1}))), expected)
        for invalid in ({"attention.recurrent_layers": [True]}, {"nextn_predict_layers": 32}, {"ssm.inner_size": 0}):
            self.assertEqual(header_fields(prefix("qwen35", **(fields | invalid))), {"architecture": "qwen35"})

    def test_gemma_windows_and_shared_layers_use_separate_head_counts(self):
        fields = {"block_count": 5, "attention.head_count_kv": [4, 2, 8, 4, 2], "attention.key_length": 512,
                  "attention.value_length": 512, "attention.sliding_window": 512, "attention.shared_kv_layers": 2,
                  "attention.key_length_swa": 256, "attention.value_length_swa": 256,
                  "attention.sliding_window_pattern": [True, False, True, True, False]}
        self.assertEqual(header_fields(prefix("gemma4", **fields)), {
            "architecture": "gemma4", "kvBytesPerToken": 4096, "windowBytesPerToken": 12288, "windowTokens": 512})
        for invalid in ({"attention.shared_kv_layers": 5}, {"attention.head_count_kv": [1]},
                        {"attention.sliding_window_pattern": [True] * 5}, {"attention.sliding_window_pattern": [1] * 5}):
            self.assertEqual(header_fields(prefix("gemma4", **(fields | invalid))), {"architecture": "gemma4"})

    def test_array_lengths_and_types_are_bounded_before_skipping_metadata(self):
        raw = prefix("llama", extra=[1], context_length=8192)
        marker = struct.pack("<IIQ", 9, 4, 1)
        self.assertEqual(header_fields(raw)["maxContext"], 8192)
        for kind, count in [(8, 2**63), (9, 1), (0, 513), (99, 1)]:
            with self.subTest(kind=kind, count=count):
                self.assertNotIn("maxContext", header_fields(raw.replace(marker, struct.pack("<IIQ", 9, kind, count))))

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
        self.assertEqual(len(rows), len({row["url"] for row in rows}))
        self.assertLessEqual(expected, {(row["url"], row["sha256"], row["bytes"]) for row in rows})
        announcements = json.loads((DATA / "nostrface.json").read_bytes())["entries"]
        pins = swarm_pins(catalogue, announcements)
        by_revision = {}
        for repo, file in pairs:
            base = f"https://huggingface.co/{repo['name']}/resolve/{repo['revision']}"
            by_revision.setdefault(base, []).extend(pins[file["sha256"], file["bytes"], file["path"]]["swarms"])
        for row in rows:
            base, path = row["url"].rsplit("/", 1)
            key = (row["sha256"], row["bytes"], path)
            if key in pins:
                self.assertEqual(row["piecesRoot"], pins[key]["piecesRoot"])
                self.assertEqual(row["swarms"], pins[key]["swarms"])
            for pin in row["swarms"]:
                self.assertIn(pin, by_revision[base])
            self.assertRegex(row["sha256"], r"^[a-f0-9]{64}$")
            self.assertRegex(row["piecesRoot"], r"^[a-f0-9]{64}$")
            self.assertGreaterEqual(row["bytes"], LIMIT)
            self.assertTrue(row["swarms"])
            self.assertIs(type(row["available"]), bool)
            self.assertRegex(row["checkedAt"], r"^\d{4}-\d\d-\d\dT")

"""PACKING_SPEC examples and the boundary between hybrids and signed v0."""

import base64
from contextlib import redirect_stdout
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest

import libtorrent as lt

from modelswarm import packing
from modelswarm.cli import main
from modelswarm.engine import create_file_torrent
from modelswarm.manifest import encode_manifest, load_manifest, validate_manifest


PLEN = 262144
GOLDEN_V1 = "d43217e5af66216a8e48ce8c10d05fd9d2aa1909"
GOLDEN_V2 = "d32a8c1e6387e894af6f1edea849b007500cd690e549a847f52abc1355b2df98"
REVISION = "3ef64303abd0e81681d257437fc35d1ab0d49519"


class PackingTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.source = self.root / "data"
        self.source.mkdir()
        self.torrent = self.root / "data.torrent"

    def pack(self, *args, ok=True):
        with redirect_stdout(io.StringIO()) as out:
            status = main(["pack", str(self.source), "-o", str(self.torrent), *args])
        result = json.loads(out.getvalue())
        self.assertEqual((status, result["ok"]), (0 if ok else 1, ok), result)
        return result

    def write_vector_files(self):
        (self.source / "a.txt").write_bytes(b"hello")
        (self.source / "a").mkdir()
        (self.source / "a" / "b").write_bytes(b"x" * 16385)

    def test_v11_offline_vector(self):
        self.write_vector_files()
        (self.source / "a" / "id_ed25519").write_bytes(b"excluded")
        result = self.pack("--repo", "unsloth/Qwen4-35B-A3B-GGUF", "--revision", REVISION.upper(),
                           "--expect-v1", "74315edc8eadb7c1473b4d10134190175f932a36",
                           "--expect-v2", "d0ec013e7d72f63c5e181f81e1d0defffdb2a0343fb1d72621c678af412d0815")
        self.assertEqual(result["name"], "unsloth--Qwen4-35B-A3B-GGUF@3ef64303abd0")
        self.assertEqual(len(lt.torrent_info(self.torrent.read_bytes()).info_section()), 477)

    def test_repo_without_owner_and_local_folder_fallback(self):
        (self.source / "README.md").write_bytes(b"model")
        self.assertEqual(self.pack("--repo", "model", "--revision", REVISION)["name"], "model@3ef64303abd0")
        self.torrent = self.root / "local.torrent"
        self.assertEqual(self.pack()["name"], self.source.name)

    def test_invalid_or_ambiguous_roots_are_rejected_before_writing(self):
        (self.source / "README.md").write_bytes(b"model")
        for args in (("--repo", "org/model"), ("--revision", REVISION),
                     ("--name", "alt", "--repo", "org/model", "--revision", REVISION)):
            self.assertIn("--repo and --revision", self.pack(*args, ok=False)["error"])
        for repo in ("", "/model", "a/b/c", "a/", "a/..", ".hidden/model", "org/model name", "a@b"):
            with self.subTest(repo=repo):
                self.pack("--repo", repo, "--revision", REVISION, ok=False)
        for revision in ("main", REVISION[:12], "z" * 40, REVISION + "0"):
            with self.subTest(revision=revision):
                self.pack("--repo", "org/model", "--revision", revision, ok=False)
        for name in (".hidden", "model.", "model name", "model+", "owner/.hidden"):
            with self.subTest(name=name):
                self.pack("--name", name, ok=False)
        self.assertFalse(self.torrent.exists())

    def test_official_vector_and_bare_variant(self):
        self.write_vector_files()
        result = self.pack("--name", "owner/golden", "--expect-v1", GOLDEN_V1, "--expect-v2", GOLDEN_V2)
        self.assertEqual(result["magnet"], f"magnet:?xt=urn:btih:{GOLDEN_V1}&xt=urn:btmh:1220{GOLDEN_V2}")
        self.assertFalse(result["signed"])
        raw = self.torrent.read_bytes()
        data = lt.bdecode(raw)
        self.assertEqual(set(data), {b"info", b"piece layers"})
        self.assertEqual(len(lt.bencode(data[b"info"])), 442)
        self.assertEqual(str(lt.torrent_info(raw).info_hashes().v1), GOLDEN_V1)
        self.assertEqual(str(lt.torrent_info(raw).info_hashes().v2), GOLDEN_V2)
        self.pack("--padding", "bare", ok=False)
        self.assertEqual(self.torrent.read_bytes(), raw)

        self.torrent = self.root / "bare.torrent"
        for flag, digest in (("--expect-v1", GOLDEN_V1), ("--expect-v2", GOLDEN_V2)):
            self.assertIn("infohash mismatch", self.pack("--name", "golden", "--padding", "bare", flag, digest, ok=False)["error"])
            self.assertFalse(self.torrent.exists())
        bare = self.pack("--name", "golden", "--padding", "bare")
        self.assertEqual(bare["infohash_v1"], "fe042c0cd428e557d64a0854fe0b796e54fcffa6")
        self.assertEqual(bare["infohash_v2"], "7a566e6f64ac2924a4cfb63a4c41cbdd8420f3c663aa6962e70457abe3764f9d")
        for pad in data[b"info"][b"files"][1::2]:
            pad[b"path"][1] = str(pad[b"length"]).encode()
        self.assertEqual(self.torrent.read_bytes(), lt.bencode(data))

    def test_piece_length_boundaries(self):
        for exp in range(18, 28):
            size = 1 << exp
            threshold = (2000 if exp < 26 else 57000) * size
            self.assertEqual(packing.piece_length(threshold), size)
            self.assertEqual(packing.piece_length(threshold + 1), size * 2)
        self.assertEqual(packing.piece_length(1 << 50), 1 << 28)

    def test_single_file_uses_files_and_no_pad_with_native_merkle_root(self):
        path = self.source / "weights.txt"
        payload = b"a" * PLEN + b"b" * PLEN + b"c" * 16385
        path.write_bytes(payload)
        self.pack()
        torrent = lt.bdecode(self.torrent.read_bytes())
        info = torrent[b"info"]
        self.assertEqual(info[b"files"], [{b"length": len(payload), b"path": [b"weights.txt"]}])
        self.assertNotIn(b"length", info)
        self.assertEqual(info[b"pieces"], b"".join(
            hashlib.sha1(payload[i:i + PLEN]).digest() for i in range(0, len(payload), PLEN)))
        native = lt.bdecode(create_file_torrent(path, PLEN)[0])
        self.assertEqual(info[b"file tree"], native[b"info"][b"file tree"])
        self.assertEqual(torrent[b"piece layers"], native[b"piece layers"])

    def test_empty_and_aligned_files_do_not_add_pads_or_shift_pad_indices(self):
        self.pack(ok=False)
        (self.source / "empty.txt").touch()
        (self.source / "aligned.txt").write_bytes(bytes(PLEN))
        (self.source / "first.txt").write_bytes(b"1")
        (self.source / "last.txt").write_bytes(b"2")
        self.pack()
        info = lt.bdecode(self.torrent.read_bytes())[b"info"]
        self.assertEqual(info[b"file tree"][b"empty.txt"], {b"": {b"length": 0}})
        self.assertEqual([f[b"path"] for f in info[b"files"] if b"attr" in f],
                         [[b".pad", b"1-262143"], [b".pad", b"2-262143"]])
        self.assertEqual(len(info[b"pieces"]), 3 * 20)

    def test_all_empty_selection_never_writes_an_unusable_torrent(self):
        (self.source / "empty.txt").touch()
        (self.source / "other.txt").touch()
        self.assertIn("nonempty", self.pack(ok=False)["error"])
        (self.source / "other.txt").write_text("data")
        self.assertIn("nonempty", self.pack("--file", "empty.txt", ok=False)["error"])
        self.assertFalse(self.torrent.exists())

    def test_selection_modes(self):
        excluded = [".gitattributes", ".hidden/a", "sub/.secret", "sub/__PyCache__/tmp", "id_rsa.pub",
                    "sub/ID_DSA", "id_ecdsa-sk", "id_ed25519_SK.pub", "ID_ED25519/keyfile", "cert.PEM",
                    "test.key", "file.ppk", "sub/cert.P12", "other.pfx", "db.kdbX", "tmp.incomplete",
                    "test.lock", "model.PART"]
        for path in excluded + [".pad/1", "config.json"]:
            target = self.source / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.touch()
        self.assertEqual(set(packing.sources(self.source)), {"config.json"})
        self.assertEqual(set(packing.sources(self.source, "unstaged")), {*excluded, "config.json"})
        (self.source / "config.json").write_text("{}")
        self.pack("--file", "config.json", "--file", ".gitattributes")
        info = lt.bdecode(self.torrent.read_bytes())[b"info"]
        self.assertEqual(set(info[b"file tree"]), {b".gitattributes", b"config.json"})
        self.assertEqual(info[b"file tree"][b".gitattributes"], {b"": {b"length": 0}})
        self.assertEqual(len(info[b"pieces"]), 20)

    def test_file_links_must_stay_in_tree_and_respect_staging(self):
        target = self.source / "file.txt"
        target.write_text("test")
        link = self.source / "link.txt"
        link.symlink_to(target)
        self.assertEqual(packing.sources(self.source)["link.txt"], target)
        for path in [self.root / "outside.txt", self.source / ".secret", self.source / "secret.PpK"]:
            link.unlink()
            path.write_text("excluded")
            link.symlink_to(path)
            self.pack(ok=False)
        self.assertFalse(self.torrent.exists())

    def test_path_collisions_and_unsafe_selections(self):
        for paths in (("A/a", "a/b"), ("a", "A/b"), ("a/b", "A"), ("é", "e\u0301"), ("a", "a")):
            with self.subTest(paths=paths), self.assertRaises(ValueError):
                packing.validate_files([(name, 1) for name in paths])
        (self.source / "safe.txt").write_text("safe")
        for name in ("../other", "/absolute", ".pad/payload", ".git/config", "a\\b", "missing"):
            self.pack("--file", name, ok=False)
        self.pack("--file", "safe.txt", "--file", "safe.txt", ok=False)
        self.assertFalse(self.torrent.exists())

    def test_signed_demo_manifest_stays_byte_identical_and_rejects_hybrid_metadata(self):
        demo = Path(__file__).resolve().parents[2] / "public/demo"
        for filename, digest in (
            ("qwen-q4-k-m.json", "3f68e711527da88dd2fac91b32b5bb22218f69590c46d3dfef41b17bd3ee8ac1"),
            ("qwen-signed-manifest.json", "f3be8e3f6959ca66668a575c7bcd42ad56c66fa2a543fe2d2426a09ef0c99e1c"),
        ):
            path = demo / filename
            manifest, _ = load_manifest(path, digest)
            self.assertEqual(encode_manifest(manifest), path.read_bytes())
        (self.source / "LICENSE").write_bytes(b"test")
        result = self.pack()
        manifest["files"][0]["torrent"] = {
            "infohash_v2": result["infohash_v2"], "metadata": base64.b64encode(self.torrent.read_bytes()).decode()}
        with self.assertRaisesRegex(ValueError, "torrent info must contain exactly"):
            validate_manifest(manifest)


if __name__ == "__main__":
    unittest.main()

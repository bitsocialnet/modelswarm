from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from package_source import package_source


class PackageSourceTest(unittest.TestCase):
    def test_source_excludes_private_state_and_is_reproducible(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            include = ["desktop/worker.py", "src/data/qwen-thread.json", "src/lib/run-report.ts", "desktop/licenses/libtorrent.txt",
                       "public/hardware-results.svg", "src/data/benchmarks.json", "cli/src/modelswarm/bridge/.yarnrc.yml",
                       "cli/src/modelswarm/bridge/protocol.mjs", "cli/src/modelswarm/bridge/yarn.lock"]
            private = [".env.local", "desktop/build/runtime/key.py", "src/data/qwen-thread.local.json", "src/data/private.json",
                       "before-after.html", "desktop/.local-key.py", "cli/src/modelswarm/bridge/node_modules/extra.mjs", "src/lib/test.local.ts",
                       "src/data/community-local.json", "public/community-torrents/private.torrent",
                       "cli/.venv/bin/python", "desktop/build/ModelSwarm.app/Contents/Info.plist"]
            for name in include + private:
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_text("fixture")
            package_source(root, root / "one.zip")
            (root / include[0]).touch()
            package_source(root, root / "two.zip")
            self.assertEqual((root / "one.zip").read_bytes(), (root / "two.zip").read_bytes())
            with ZipFile(root / "one.zip") as archive:
                self.assertEqual(archive.namelist(), sorted(include))
            (root / "desktop/linked.py").symlink_to(root / ".env.local")
            with self.assertRaisesRegex(ValueError, "regular file"):
                package_source(root, root / "three.zip")


if __name__ == "__main__":
    unittest.main()

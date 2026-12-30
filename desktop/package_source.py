"""Include the buildable ModelSwarm source in each app, including local worktree changes."""

from pathlib import Path
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


# Keep generated builds, keys, user profiles, environment and local snapshots out.
SOURCES = (
    "LICENSE", "README.md", "package.json", "yarn.lock", ".yarnrc.yml",
    "index.html", "model.html", "catalogue.html", "release.html", "how.html", "profile.html",
    "tsconfig*.json", "vite.config.ts", "vercel.json", "scripts/site-archive.ts",
    "scripts/start-dev.ts", "scripts/local-server-utils.ts", "scripts/dev-server-utils.ts",
    "src/**/*.ts", "src/**/*.tsx", "src/**/*.css", "src/bones/*.bones.json",
    "src/data/benchmarks.json", "src/data/external-results.json", "src/data/demo-release.json",
    "src/data/nostrface.json", "src/data/openface.json", "src/data/pirateface-preview.json",
    "src/data/qwen-llama-run.json", "src/data/qwen-thread.json", "src/data/smollm2-runs.json",
    "src/data/curated-threads.json", "src/data/open-thread.json", "public/logo.svg", "public/og.png",
    "public/hardware-results.svg",
    "public/demo/qwen-q4-k-m.json", "public/demo/qwen-signed-manifest.json",
    "public/demo/qwen2.5-0.5b-instruct-q4_k_m.gguf.torrent",
    "catalogue/PIRATE-FACE-INDEX-LICENSE", "catalogue/openface.py", "catalogue/import_pirateface.py",
    "catalogue/check_delivery.py",
    "cli/README.md", "cli/RELEASES.md", "cli/pyproject.toml", "cli/src/modelswarm/*.py",
    "cli/src/modelswarm/test-prompts.json", "cli/src/modelswarm/delivery.json",
    "cli/src/modelswarm/bridge/.yarnrc.yml", "cli/src/modelswarm/bridge/yarn.lock",
    "cli/src/modelswarm/bridge/package.json", "cli/src/modelswarm/bridge/index.mjs",
    "cli/src/modelswarm/bridge/forge-hosting.mjs", "cli/src/modelswarm/bridge/protocol.mjs",
    "desktop/*.ts", "desktop/*.mts", "desktop/*.py",
    "desktop/tsconfig.json", "desktop/package.json", "desktop/yarn.lock", "desktop/licenses/*.txt",
    "desktop/icons/icon.ico", "desktop/icons/icon.png", "desktop/README.md", "desktop/PACKAGING.md",
    "desktop/tests/*.py", "desktop/tests/*.mjs", "desktop/tests/*.cjs",
)


def package_source(root, destination):
    root = root.resolve()
    files = {path for pattern in SOURCES for path in root.glob(pattern)}
    with ZipFile(destination, "x") as archive:
        for path in sorted(files):
            if path.is_symlink() or path.resolve() != path or not path.is_file():
                raise ValueError("Source must be a regular file inside the project")
            name = path.relative_to(root).as_posix()
            config = name in {".yarnrc.yml", "cli/src/modelswarm/bridge/.yarnrc.yml"}
            if ".local." in name or (not config and any(p.startswith(".") for p in Path(name).parts)):
                continue
            archive.writestr(ZipInfo(name), path.read_bytes(), compress_type=ZIP_DEFLATED)


if __name__ == "__main__":
    package_source(Path(__file__).resolve().parents[1], sys.argv[1])

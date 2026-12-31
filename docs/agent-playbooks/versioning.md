# Versioning and release readiness

Use this guide before recommending a version, changing the CLI version, or preparing a release. Choose the version from the published baseline and the compatibility impact of the whole change.

## When to release

The website goes live with every push to `master`. The CLI does not: people who installed a release only get later work when a new one is published. So whenever a change to `cli/` is merged, check what is waiting:

```sh
git fetch --tags origin
git log --oneline "$(git describe --tags --abbrev=0 origin/master)"..origin/master -- cli
```

Then tell the maintainer that a release is due, with a version number and one reason, when any of these is true:

- A fix is waiting for lost or corrupted data, failed downloads, wrong verification or a security problem. Release it on its own, right away.
- A documented command or flag is finished and the README already describes it.
- Other CLI changes have waited for two weeks.
- An announcement or a launch is coming, and the released version lacks what it will describe.

Say nothing when only the website, docs, tests or the unpublished desktop app changed. Publishing a tag or a release needs the maintainer’s explicit request.

## Choosing the version

ModelSwarm uses [Semantic Versioning](https://semver.org/). Keep documented usage compatible within a pre-1.0 minor line so people can upgrade between patches.

| Change                                                                 | Before 1.0                     | From 1.0 onward                |
| ---------------------------------------------------------------------- | ------------------------------ | ------------------------------ |
| Compatible bug fix, performance improvement, or dependency maintenance | Patch                          | Patch                          |
| New documented capability or deprecation                               | Minor                          | Minor                          |
| Intentional break to supported usage                                   | Minor, with migration guidance | Major, with migration guidance |
| Website, docs, tests, or internal tooling only                         | Usually no CLI release         | Usually no CLI release         |

Use the highest bump that any change in the release needs, and compare with the published tag, not with the version in the source.

The supported CLI surface includes documented commands, flags, environment variables, exit codes, and JSON output consumed by scripts. Check whether a change still reads supported manifests and signed releases and can resume existing transfers or explain how users migrate. Check changes to supported Python, Node, Kubo, and platform versions. Internal implementation details are free to change within those contracts.

The CLI package version is in [`cli/pyproject.toml`](../../cli/pyproject.toml) and the displayed `modelswarm --version` value is in [`cli/src/modelswarm/__init__.py`](../../cli/src/modelswarm/__init__.py). Update both for a CLI release. Use a matching `vX.Y.Z` Git tag and GitHub release. The website and Node bridge are private packages. Versioned manifest and signed-release schemas have their own compatibility rules, and a publisher’s model release version identifies the model files.

## Preparing a release

Before publishing:

1. Check GitHub tags and releases and any package registry used by the project. Read the complete CLI diff since the last published tag. List what someone upgrading must do, such as a renamed package or a newer Node version.
2. Install from a clean checkout of the candidate on each platform listed as supported. Check the package version, `modelswarm --version`, the [quickstart](../../README.md#getting-started), and the optional bridge on platforms where signed releases are supported.
3. Run the relevant [repository checks](verification.md), including interrupt/resume and a signed, peer-only WAN pull with default checkpoint settings. Run the signed integration suite with its pinned Kubo version when verifying signed publishing or reading.
4. Write release notes with installation commands, changes, supported platforms, and known limitations. Verify the published tag’s source and install path. Treat PyPI, standalone installers, and new platform support as separate distribution decisions.

After publishing, change the tag in the install command in [content.ts](../../src/data/content.ts), the [README](../../README.md) and the [CLI guide](../../cli/README.md). Commands on the site must work with that release. Then install from the new tag once more, check that GitHub shows it as the latest release, and add a row below.

| Release                                                                    | Date       | Why this number                                                | Checked on                                                                                                                                                                                                      |
| -------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`v0.1.0`](https://github.com/bitsocialnet/modelswarm/releases/tag/v0.1.0) | 2026-11-26 | First experimental CLI, installed from source                  | macOS arm64 and [Linux x86-64](https://github.com/bitsocialnet/modelswarm/actions/runs/45834809533/job/139960727104)                                                                                            |
| [`v0.2.0`](https://github.com/bitsocialnet/modelswarm/releases/tag/v0.2.0) | 2026-12-28 | New commands to find, run, sign and share models; none removed | [Linux x64 and arm64, Windows x64, macOS arm64](https://github.com/bitsocialnet/modelswarm/actions/runs/52316518502) and a local Mac                                                                            |
| [`v0.3.0`](https://github.com/bitsocialnet/modelswarm/releases/tag/v0.3.0) | 2026-12-28 | Runs split models and files with an MTP head; none removed     | [Linux x64 and arm64, Windows x64](https://github.com/bitsocialnet/modelswarm/actions/runs/52361574716) and a local Mac                                                                                         |
| [`v0.4.0`](https://github.com/bitsocialnet/modelswarm/releases/tag/v0.4.0) | 2026-12-31 | Offers to download llama.cpp and shares a run; none removed    | [Linux x64 and arm64, Windows x64](https://github.com/bitsocialnet/modelswarm/actions/runs/52990123017), [running a model](https://github.com/bitsocialnet/modelswarm/actions/runs/52990322344) and a local Mac |

## Readiness for 1.0

- Document the supported CLI commands, machine-readable output, configuration, platforms, and install and upgrade paths.
- Define compatibility and migration for persisted caches, manifests, signed releases, and the local SDK endpoint. Verify reader upgrades against earlier supported data and releases.
- Verify the supported publishing and download paths against real peers and under interruption. Document discovery, recovery, and network conditions that fall outside the supported cases.

Publish 1.0 when the project can maintain these guarantees for the 1.x line.

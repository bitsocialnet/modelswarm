# Packaging ModelSwarm for Apple Silicon

The Mac client is a local alpha. The installer is a drag-to-Applications disk image for macOS 15 or later. These commands do not publish a release, install a background service or replace a previously installed application.

## Build and check a local image

Follow [Build locally](README.md#build-locally) from a trusted checkout. Use the standard public catalogue and a fresh site build. From the `desktop` directory run the following checks.

```sh
corepack yarn test
"${CLI_PYTHON:-../cli/.venv/bin/python}" -IB tests/package_source_test.py
node build/app/installer.mjs
```

The last command creates a new `build/installer-*/` directory, verifies the image, and prints its absolute path and SHA-256. Keep the checksum file next to the image. The default `-local.dmg` does not use a signing identity or send anything to Apple. It is for local testing. Gatekeeper can block it on another Mac.

## Prepare a signing candidate

Use Xcode's command-line tools and the [pinned inputs](installer-policy.mts). A signing candidate requires the original archives, even if Python and libtorrent are installed. From `desktop`, get the binaries before rebuilding.

```sh
mkdir -p build
gh release download v44.10.1 --repo electron/electron --pattern electron-v44.10.1-darwin-arm64.zip --dir build --skip-existing
gh release download b13171 --repo ggml-org/llama.cpp --pattern llama-b13171-bin-macos-arm64.tar.gz --dir build --skip-existing
gh release download 20260510 --repo astral-sh/python-build-standalone \
  --pattern 'cpython-3.11.15+20260510-aarch64-apple-darwin-install_only.tar.gz' \
  --pattern 'cpython-3.11.15+20260510-aarch64-apple-darwin-pgo+lto-full.tar.zst' --dir build --skip-existing
curl -fsSLO --output-dir build 'https://files.pythonhosted.org/packages/c5/95/bd4df0d598e69ff4c3075a04cd04489ba787511b3921b37294a3848453ef/libtorrent-2.1.1-cp311-cp311-macosx_15_0_arm64.whl'
curl -fsSL 'https://codeload.github.com/pkcprotocol/pkc-js/tar.gz/ce7f6cae236e496c74e6f877318ee6487a649827' -o build/pkc-js-0.0.194-source.tar.gz
curl -fsSL 'https://codeload.github.com/pkcprotocol/pkc-logger/tar.gz/f73ffb36fab1cd106c89a8a21e3f924ab3ace3d5' -o build/pkc-logger-0.3.1-source.tar.gz
curl -fsSL 'https://codeload.github.com/elpheria/rpc-websockets/tar.gz/783ade0f4d80dad3fc3c4d959e24c18ef0a24f73' -o build/rpc-websockets-9.3.8-source.tar.gz
```

Verify the release digests against the publishers, including [libtorrent on PyPI](https://pypi.org/project/libtorrent/2.1.1/#files). The three source tarballs use each installed package's npm `gitHead`. If a dependency changes or the hosting service regenerates an archive, check the commit, version, source tree and licenses before updating the digest.

Set `ELECTRON_ZIP_DIR` to the directory containing the pinned Electron ZIP. A checked copy already in the Electron cache also works.

```sh
export ELECTRON_ZIP_DIR="$PWD/build"
corepack yarn build
```

The packager checks archive hashes, takes Python and libtorrent directly from the pinned archives, and bundles the additional licenses from the [full Python distribution](https://docs.astral.sh/python-build-standalone/distributions/). The build environment still runs the catalogue preparation script. The package contains a reduced Python standard library with relocatable build variables. Model weights, the developer's Python environment and user profiles are excluded.

## Sign, then verify

Select the intended **Developer ID Application** identity using `security find-identity -v -p codesigning` and set `MODELSWARM_SIGN_IDENTITY` to its 40-character certificate fingerprint. The installer checks a fresh copy against the pre-signing file inventory. It signs native libraries, helpers and frameworks before the enclosing app, enables hardened runtime and grants JIT only to Electron app processes. It signs the DMG after creating it. See [Apple's code signing guide](https://developer.apple.com/documentation/xcode/creating-distribution-signed-code-for-the-mac/).

- `node build/app/installer.mjs --sign-local` uses the identity locally without a timestamp. Use it to test the signed binaries on the build Mac.
- `node build/app/installer.mjs --sign` requests Apple's secure timestamps and leaves the DMG unnotarized.
- `node build/app/installer.mjs --sign --notarize` **uploads the signed DMG to Apple**. Use only for an authorized submission with `MODELSWARM_NOTARY_PROFILE` set to the name of a preconfigured `notarytool` keychain profile. The script waits for acceptance, staples the ticket to the DMG, validates it and runs Gatekeeper assessments for the image and app. It never includes credentials in the archive. See [Apple's notarization workflow](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow).

Check the printed image in its output directory with `shasum -a 256 -c *.dmg.sha256`. For a release candidate, also run `xcrun stapler validate *.dmg`. Stop on a failed signature, hash, notarization or Gatekeeper check. Never bypass a system warning.

## Install, test and roll back

1. Test the notarized image on a fresh Apple Silicon Mac without development tools. Preserve the previous trusted image and checksum, quit ModelSwarm and back up the existing profile privately. Use a fresh account for first-run testing.
2. Open the DMG, drag ModelSwarm into Applications, eject the volume and launch the installed copy. Check a signed build with `codesign --verify --deep --strict /Applications/ModelSwarm.app`.
3. Download and run Qwen. Pause and resume a second transfer. Relaunch offline and rerun both verified files. Confirm sharing stays off and prompts remain private. For an isolated automated check on the build Mac, point `MODELSWARM_APP` at the installed app and run the [smoke test](README.md#verify-the-package) with a local Qwen fixture.
4. To rehearse rollback, quit, verify the previous DMG and reinstall that version. Check its cache and private drafts. If a profile migration prevents reopening, preserve both profiles and restore the matching backup before retrying. Leave `~/Library/Application Support/ModelSwarm/` intact when replacing the application.

## Source and notices

Show Package Contents in Finder and open `Contents/Resources`. The `Notices` folder holds the ModelSwarm source ZIP, Electron and Chromium notices, native dependency licenses, catalogue attribution and `provenance.json`. A signed build also includes source tarballs for pkc-js, pkc-logger and rpc-websockets. The source ZIP captures the checkout, including uncommitted changes. Review its contents before distribution. The pre-signing digest describes the app before its signatures are replaced. It checks local consistency. Verify the signing identity separately.

The ModelSwarm license is in `native/LICENSE`. CPython and llama.cpp include their licenses under `native/python/lib/python3.11/` and `native/llama/`. The bundled website carries `app/site/third-party-licenses.md` and `app/site/wllama-license.txt`. Keep the matching source and dependency notices with any candidate. Before public distribution, confirm that the source archive rebuilds the candidate, review the third-party notices and source requirements for every redistributed component, and record installation and rollback results.

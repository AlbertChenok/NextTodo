#!/usr/bin/env bash
# Builds the Linux app, an AppImage and a deb, in Docker (docs/desktop.md#构建): Tauri builds for Linux
# only on Linux. For x86_64, which is released; ARCH=arm64 for trying it in an ARM virtual machine.
# The arguments go to `tauri build`, as deploy/build.sh's --config. The bundles and, with the updater
# key in the environment, their signatures land in src-tauri/target/linux-<arch>/.
set -euo pipefail

cd "$(dirname "$0")"
# The container has no pnpm: the web app is built here, and in there only the command line it carries.
(cd ../web && pnpm exec tsc && pnpm exec vite build)
arch=${ARCH:-amd64}
image=nexttodo-linux-build:$arch
cli=$(sed -n 's/.*"@tauri-apps\/cli": "\(.*\)".*/\1/p' package.json)
docker build --quiet --platform "linux/$arch" --build-arg RUST="$(rustc --version | cut -d' ' -f2)" --build-arg TAURI_CLI="$cli" -t "$image" linux > /dev/null
# The key file read-only; its password passed on from the environment, not on the command line.
key=()
if [[ -n ${TAURI_SIGNING_PRIVATE_KEY:-} ]]; then
  key=(-v "$TAURI_SIGNING_PRIVATE_KEY:/run/updater.key:ro" -e TAURI_SIGNING_PRIVATE_KEY=/run/updater.key -e TAURI_SIGNING_PRIVATE_KEY_PASSWORD)
fi
# Cargo's downloads and builds stay in volumes of their own, apart from the Mac's target/. Four jobs at
# most: Docker Desktop has 2 GB, and four took 1.4 GB at the peak.
docker run --rm --platform "linux/$arch" \
  -v "$PWD/../..:/src" -v "nexttodo-linux-cargo-$arch:/root/.cargo/registry" -v "nexttodo-linux-target-$arch:/target" \
  -e CARGO_TARGET_DIR=/target -e CARGO_BUILD_JOBS=4 -e NEXTTODO_VERSION "${key[@]}" -w /src/apps/desktop "$image" \
  bash -c 'set -euo pipefail
    # The volume keeps the bundles of earlier builds, of other versions.
    rm -rf /target/release/bundle
    tauri build --bundles appimage,deb "$@"
    out=src-tauri/target/linux-'"$arch"'
    rm -rf "$out" && mkdir -p "$out"
    cp /target/release/bundle/appimage/*.AppImage* /target/release/bundle/deb/*.deb* "$out/"' bash --config '{"build":{"beforeBuildCommand":"./cli.sh"}}' "$@"

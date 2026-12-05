#!/usr/bin/env bash
# Builds the Linux app, an AppImage, a deb and an rpm, in Docker (docs/desktop.md#构建): Tauri builds for Linux
# only on Linux. For x86_64, which is released; ARCH=arm64 for trying it in an ARM virtual machine.
# The arguments go to `tauri build`, as deploy/build.sh's --config. The bundles and, with the updater
# key in the environment, their signatures land in src-tauri/target/linux-<arch>/.
set -euo pipefail

cd "$(dirname "$0")"
# The container has no pnpm: the web app is built here, and in there only the command line it carries.
# NEXTTODO_WEB_BUILT=1 when the caller built it already (deploy/build.sh, building other apps on it meanwhile).
if [[ -z ${NEXTTODO_WEB_BUILT:-} ]]; then (cd ../web && pnpm exec tsc && pnpm exec vite build); fi
arch=${ARCH:-amd64}
cli=$(sed -n 's/.*"@tauri-apps\/cli": "\(.*\)".*/\1/p' package.json)
rust=$(rustc --version | cut -d' ' -f2)
# The key file read-only; its password passed on from the environment, not on the command line.
key=()
if [[ -n ${TAURI_SIGNING_PRIVATE_KEY:-} ]]; then
  key=(-v "$TAURI_SIGNING_PRIVATE_KEY:/run/updater.key:ro" -e TAURI_SIGNING_PRIVATE_KEY=/run/updater.key -e TAURI_SIGNING_PRIVATE_KEY_PASSWORD)
fi
out=src-tauri/target/linux-$arch
rm -rf "$out" && mkdir -p "$out"

# Runs `tauri $2` (build or bundle) on Ubuntu $1 for the bundles $3 (comma separated), the arguments after
# them going to Tauri, and copies the bundles and their signatures to $out. Cargo's downloads and builds stay
# in volumes of their own, apart from the Mac's target/: one build, 22.04's. Four jobs at most: Docker
# Desktop has 2 GB, and four took 1.4 GB at the peak. Tauri's generated schemas get a volume too: it writes
# and reads its access control there while building, and the Mac's builds may be doing the same meanwhile.
# `--init` stops the build in there when this script is stopped: bash as the container's first process would
# ignore the signal.
tauri() {
  local ubuntu=$1 command=$2 bundles=$3
  local image=nexttodo-linux-build:$arch-$ubuntu
  shift 3
  docker build --quiet --platform "linux/$arch" --build-arg UBUNTU="$ubuntu" --build-arg RUST="$rust" --build-arg TAURI_CLI="$cli" -t "$image" linux > /dev/null
  docker run --rm --init --platform "linux/$arch" \
    -v "$PWD/../..:/src" -v "nexttodo-linux-cargo-$arch:/root/.cargo/registry" -v "nexttodo-linux-target-$arch-22.04:/target" \
    -v "nexttodo-linux-schemas-$arch:/src/apps/desktop/src-tauri/gen/schemas" \
    -e CARGO_TARGET_DIR=/target -e CARGO_BUILD_JOBS=4 -e NEXTTODO_VERSION "${key[@]}" -w /src/apps/desktop "$image" \
    bash -c 'set -euo pipefail
      command=$1 bundles=$2 out=$3
      shift 3
      # The volume keeps the bundles of earlier runs.
      rm -rf /target/release/bundle
      tauri "$command" --bundles "$bundles" "$@"
      for bundle in ${bundles//,/ }; do
        ext=${bundle/appimage/AppImage}
        cp /target/release/bundle/"$bundle"/*."$ext"* "$out/"
      done' bash "$command" "$bundles" "$out" --config '{"build":{"beforeBuildCommand":"./cli.sh"}}' "$@"
}

# The deb and the rpm use the system's libraries: built on 22.04, they install on 22.04, Debian 12 and
# Fedora 38 on. The AppImage carries its own, taken from where it is bundled: among them WebKitGTK's network
# library, libsoup, whose 3.0 on 22.04 crashes as the sync connects through a proxy, and 24.04's doesn't. So
# the program built on 22.04 is bundled on 24.04, and the AppImage needs glibc 2.39.
tauri 22.04 build deb,rpm "$@"
tauri 24.04 bundle appimage "$@"

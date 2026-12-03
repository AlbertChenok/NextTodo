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
cli=$(sed -n 's/.*"@tauri-apps\/cli": "\(.*\)".*/\1/p' package.json)
rust=$(rustc --version | cut -d' ' -f2)
# The key file read-only; its password passed on from the environment, not on the command line.
key=()
if [[ -n ${TAURI_SIGNING_PRIVATE_KEY:-} ]]; then
  key=(-v "$TAURI_SIGNING_PRIVATE_KEY:/run/updater.key:ro" -e TAURI_SIGNING_PRIVATE_KEY=/run/updater.key -e TAURI_SIGNING_PRIVATE_KEY_PASSWORD)
fi
out=src-tauri/target/linux-$arch
rm -rf "$out" && mkdir -p "$out"

# Builds bundle $1 on Ubuntu $2, the arguments after them going to `tauri build`, and copies its files,
# which end in .$3 and .$3.sig, to $out. Cargo's downloads and builds stay in volumes of their own, apart
# from the Mac's target/. Four jobs at most: Docker Desktop has 2 GB, and four took 1.4 GB at the peak.
build() {
  local bundle=$1 ubuntu=$2 ext=$3
  local image=nexttodo-linux-build:$arch-$ubuntu
  shift 3
  docker build --quiet --platform "linux/$arch" --build-arg UBUNTU="$ubuntu" --build-arg RUST="$rust" --build-arg TAURI_CLI="$cli" -t "$image" linux > /dev/null
  docker run --rm --platform "linux/$arch" \
    -v "$PWD/../..:/src" -v "nexttodo-linux-cargo-$arch:/root/.cargo/registry" -v "nexttodo-linux-target-$arch-$ubuntu:/target" \
    -e CARGO_TARGET_DIR=/target -e CARGO_BUILD_JOBS=4 -e NEXTTODO_VERSION "${key[@]}" -w /src/apps/desktop "$image" \
    bash -c 'set -euo pipefail
      bundle=$1 ext=$2 out=$3
      shift 3
      # The volume keeps the bundles of earlier builds, of other versions.
      rm -rf /target/release/bundle
      tauri build --bundles "$bundle" "$@"
      cp /target/release/bundle/"$bundle"/*."$ext"* "$out/"' bash "$bundle" "$ext" "$out" --config '{"build":{"beforeBuildCommand":"./cli.sh"}}' "$@"
}

# The deb uses the system's libraries: built on 22.04, it installs on 22.04 and Debian 12 on. The
# AppImage carries its own, among them WebKitGTK's network library, libsoup: 22.04's 3.0 crashes as the
# sync connects through a proxy, 24.04's doesn't. It needs glibc 2.39 then.
build deb 22.04 deb "$@"
build appimage 24.04 AppImage "$@"

#!/usr/bin/env bash
# Builds the Linux app, an AppImage, a deb and an rpm, in Docker (docs/desktop.md#构建): Tauri builds for Linux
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

# Builds on Ubuntu $1 the bundles $2 (comma separated), the arguments after them going to `tauri build`,
# and copies them and their signatures to $out. Cargo's downloads and builds stay in volumes of their own,
# apart from the Mac's target/. Four jobs at most: Docker Desktop has 2 GB, and four took 1.4 GB at the peak.
build() {
  local ubuntu=$1 bundles=$2
  local image=nexttodo-linux-build:$arch-$ubuntu
  shift 2
  docker build --quiet --platform "linux/$arch" --build-arg UBUNTU="$ubuntu" --build-arg RUST="$rust" --build-arg TAURI_CLI="$cli" -t "$image" linux > /dev/null
  docker run --rm --platform "linux/$arch" \
    -v "$PWD/../..:/src" -v "nexttodo-linux-cargo-$arch:/root/.cargo/registry" -v "nexttodo-linux-target-$arch-$ubuntu:/target" \
    -e CARGO_TARGET_DIR=/target -e CARGO_BUILD_JOBS=4 -e NEXTTODO_VERSION "${key[@]}" -w /src/apps/desktop "$image" \
    bash -c 'set -euo pipefail
      bundles=$1 out=$2
      shift 2
      # The volume keeps the bundles of earlier builds, of other versions.
      rm -rf /target/release/bundle
      tauri build --bundles "$bundles" "$@"
      for bundle in ${bundles//,/ }; do
        ext=${bundle/appimage/AppImage}
        cp /target/release/bundle/"$bundle"/*."$ext"* "$out/"
      done' bash "$bundles" "$out" --config '{"build":{"beforeBuildCommand":"./cli.sh"}}' "$@"
}

# The deb and the rpm use the system's libraries: built on 22.04, they install on 22.04, Debian 12 and
# Fedora 38 on. The AppImage carries its own, among them WebKitGTK's network library, libsoup: 22.04's 3.0
# crashes as the sync connects through a proxy, 24.04's doesn't. It needs glibc 2.39 then.
build 22.04 deb,rpm "$@"
build 24.04 appimage "$@"

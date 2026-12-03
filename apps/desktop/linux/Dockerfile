# Where linux.sh builds the Linux app (docs/desktop.md#构建). Ubuntu 22.04: an app built against its
# glibc 2.35 runs on that and every newer distribution.
FROM ubuntu:22.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential curl wget file ca-certificates pkg-config git xz-utils \
      libwebkit2gtk-4.1-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev \
    && rm -rf /var/lib/apt/lists/*
ARG TARGETARCH
# The Rust and Tauri CLI the Mac builds the other apps with, from linux.sh.
ARG RUST
ARG TAURI_CLI
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain "$RUST"
# Node only runs the Tauri CLI.
RUN node=$([ "$TARGETARCH" = arm64 ] && echo arm64 || echo x64) \
    && curl -fsSL "https://nodejs.org/dist/v24.11.1/node-v24.11.1-linux-$node.tar.xz" | tar -xJ -C /usr/local --strip-components=1 \
    && npm install -g "@tauri-apps/cli@$TAURI_CLI"
# Tauri downloads the AppImage tools to this cache, unless there already. They are AppImages themselves,
# marked as such in bytes 8 to 10 of their ELF header, which keeps the x86_64 emulation on an Apple
# chip from taking them for x86_64 programs: Tauri zeroes them in linuxdeploy, and here in the plugin
# that makes the AppImage. Nor can they mount themselves without FUSE: they extract instead.
RUN arch=$([ "$TARGETARCH" = arm64 ] && echo aarch64 || echo x86_64) \
    && plugin=/root/.cache/tauri/linuxdeploy-plugin-appimage.AppImage && mkdir -p /root/.cache/tauri \
    && curl -fsSL -o "$plugin" "https://github.com/linuxdeploy/linuxdeploy-plugin-appimage/releases/download/continuous/linuxdeploy-plugin-appimage-$arch.AppImage" \
    && chmod +x "$plugin" && dd if=/dev/zero of="$plugin" bs=1 seek=8 count=3 conv=notrunc
ENV PATH=/root/.cargo/bin:$PATH APPIMAGE_EXTRACT_AND_RUN=1

#!/usr/bin/env bash
# Runs every check, as before each commit (AGENTS.md#开发效率): the Rust workspace, the TypeScript
# types made from it, the web app, the desktop app's shell, a Cargo workspace of its own, the Android
# app's native part, the links into the docs and between the site's pages, and that the changelogs in
# both languages have the same versions. They don't depend on one another and run at once; the output of
# those that fail is shown.
set -euo pipefail

cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

rust() {
  cargo fmt --check
  # With the server's features too, which only the desktop app turns on.
  cargo clippy --locked --all-features --all-targets -- -D warnings
  # And each crate that ships as it is built on its own (deploy/build.sh, apps/desktop/cli.sh, the
  # phones' builds), where code that only a feature uses is left out with it.
  for crate in server cli android ios; do
    cargo clippy --locked -p nexttodo-$crate -- -D warnings
  done
  # The server built for the browser, with LLVM's clang for SQLite, as apps/web/scripts/wasm.sh builds it.
  local llvm
  llvm=$(brew --prefix llvm)
  CC_wasm32_unknown_unknown=$llvm/bin/clang AR_wasm32_unknown_unknown=$llvm/bin/llvm-ar \
    cargo clippy --locked --target wasm32-unknown-unknown -p nexttodo-web -- -D warnings
  # The types go to a directory of their own, to be compared with the repository's: stale ones and
  # ones left behind by a type removed both show.
  TS_RS_EXPORT_DIR=$tmp/types cargo test --locked --all-features
  if ! diff -r "$tmp/types" apps/web/src/api/types; then
    echo "apps/web/src/api/types 和 Rust 的类型不一致，删掉它后在 apps/web 运行 pnpm gen，再提交" >&2
    return 1
  fi
}

web() {
  cd apps/web
  pnpm check
}

desktop() {
  # The installer's template is Tauri CLI's own, changed (docs/desktop.md#windows-上的安装): taken anew with each CLI.
  local cli
  cli=$(sed -n 's/.*"@tauri-apps\/cli": "\(.*\)".*/\1/p' apps/desktop/package.json)
  if ! grep -qF "the template of Tauri CLI $cli," apps/desktop/src-tauri/windows/installer.nsi; then
    echo "apps/desktop/src-tauri/windows/installer.nsi 不是 Tauri CLI $cli 的模板，按 docs/desktop.md#windows-上的安装 重新取一份" >&2
    return 1
  fi
  # The shell builds only with the web app, built below, and the command line it carries in place.
  [[ -e apps/desktop/src-tauri/binaries/nexttodo-$(rustc --print host-tuple) ]] || apps/desktop/cli.sh
  cd apps/desktop/src-tauri
  cargo fmt --check
  cargo clippy --locked --all-targets -- -D warnings
  cargo test --locked
}

android() {
  # Gradle needs what Capacitor makes from the web app (built below), which the repository leaves out.
  [[ -d apps/android/capacitor-cordova-android-plugins ]] || (cd apps/web && pnpm exec cap sync android)
  # Lint, without the native library it doesn't read (task `rust`): the Rust check has that code. No
  # Gradle daemon is kept, as in deploy/build.sh.
  cd apps/android
  ./gradlew --no-daemon --quiet :app:lintDebug -x rust
}

links() {
  # Not the Android app's native part: a change there raises its native version (docs/android.md#更新),
  # so its links are put right with the next change it has anyway, which .githooks/pre-commit checks.
  node docs/links.mjs -- . ':!apps/android' ':!apps/web/capacitor.config.ts'
  node apps/site/links.mjs
}

changelogs() {
  # The same versions on the same days in both (docs/design/languages.md#官网readme-和更新日志).
  diff <(grep '^## ' CHANGELOG.md) <(grep '^## ' CHANGELOG.en.md)
}

# For the desktop app's shell and the Android app, which carry it: once, before they run at once.
[[ -d apps/web/dist ]] || (cd apps/web && pnpm exec vite build)

# Each check in a process group of its own: interrupted, all stop with what they started.
set -m
checks=(rust web desktop android links changelogs)
pids=()
stop() {
  kill -TERM -- "${pids[@]/#/-}" 2>/dev/null || true
  wait
  exit 130
}
trap stop INT TERM
for check in "${checks[@]}"; do
  "$check" > "$tmp/$check.log" 2>&1 &
  pids+=($!)
done
failed=0
for i in "${!checks[@]}"; do
  if ! wait "${pids[$i]}"; then
    echo "==== ${checks[$i]} 没通过 ====" >&2
    cat "$tmp/${checks[$i]}.log" >&2
    failed=1
  fi
done
exit $failed

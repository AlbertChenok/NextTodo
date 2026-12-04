#!/usr/bin/env bash
# Builds the server for the browser (docs/local/web.md#做法) into src/browser/wasm, which the app page's
# worker loads. SQLite is C: it needs a clang that targets wasm32, which Apple's doesn't, LLVM's does.
set -euo pipefail
cd "$(dirname "$0")/../../.."
llvm=${LLVM:-$(brew --prefix llvm 2>/dev/null || true)}
if [[ ! -x $llvm/bin/clang ]]; then
  echo "要用 LLVM 的 clang 编译 SQLite：brew install llvm，或用 LLVM 指向它的目录" >&2
  exit 1
fi
export CC_wasm32_unknown_unknown=$llvm/bin/clang AR_wasm32_unknown_unknown=$llvm/bin/llvm-ar
cargo build --profile web --target wasm32-unknown-unknown -p nexttodo-web
wasm-bindgen --target web --remove-name-section --remove-producers-section --out-dir apps/web/src/browser/wasm "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/web/nexttodo_web.wasm"

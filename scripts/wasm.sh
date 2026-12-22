#!/bin/sh
set -eu
profile=${1:-release}
cargo build --locked --profile "$profile" --target wasm32-unknown-unknown --lib
mkdir -p target
cp "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/$profile/multilogic.wasm" target/game.wasm

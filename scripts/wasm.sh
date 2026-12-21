#!/bin/sh
set -eu
cargo build --locked --release --target wasm32-unknown-unknown --lib
mkdir -p target
cp "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/multilogic.wasm" target/game.wasm

#!/usr/bin/env bash
set -euo pipefail

export PATH="${HOME}/.blood/bin:${PATH}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

mkdir -p dist

echo "[sim-blood] Checking & linting..."
blood check --all-errors
blood lint

echo "[sim-blood] Building native release binary (x86_64, --release --lto full)..."
blood build --release --lto full -o dist/sim-blood-native

echo "[sim-blood] Building WebAssembly cdylib (wasm32-unknown-unknown, --release --lto full)..."
blood build sim_blood.wasm_root --release --lto full --emit cdylib --target wasm32-unknown-unknown -o dist/sim_blood.wasm

rm -f dist/sim_blood_lto.wasm dist/sim-blood-native-lto
ls -lh dist/sim-blood-native dist/sim_blood.wasm

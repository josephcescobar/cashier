#!/usr/bin/env bash
# Build the interface on a host (see ../vercel.json). A host starts from a bare
# checkout with only Node, so unlike `just build` on a developer's machine this
# fetches the Aiken compiler the contracts name, then builds the three
# components in their order: contracts, off-chain library, interface.
set -euo pipefail

frontend="$(cd "$(dirname "$0")/.." && pwd)"
root="$(dirname "$frontend")"
compiler="$(sed -n 's/^compiler *= *"v\(.*\)"/\1/p' "$root/on-chain/aiken.toml")"

echo "== contracts (Aiken $compiler)"
cd "$root/on-chain"
if command -v aiken >/dev/null 2>&1; then
  aiken build
else
  npx --yes "@aiken-lang/aiken@$compiler" build
fi
mkdir -p "$root/blueprint"
cp -f plutus.json "$root/blueprint/plutus.json"

echo "== off-chain library"
cd "$root/off-chain"
npm ci --no-fund --no-audit --loglevel=error
npm run --silent build

echo "== interface"
cd "$frontend"
npm run --silent build

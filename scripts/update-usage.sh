#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

bun run scripts/capy-usage.ts
bun run og

echo "done. review with: git diff src/data/usage.ts"

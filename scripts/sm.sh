#!/usr/bin/env bash
set -euo pipefail

if [[ $# == 1 && $1 == --preview ]]; then
  exec bun run scripts/capy-usage.ts --preview
fi
if [[ $# != 0 ]]; then
  echo "Use bun sm --preview to preview locally, or bun sm to publish." >&2
  exit 1
fi

if ! git diff --quiet HEAD -- src/data/usage.ts public/og.png; then
  echo "Review existing usage or OG changes before publishing." >&2
  exit 1
fi
./scripts/update-usage.sh
git add src/data/usage.ts public/og.png
git commit --only -m 'chore: 🤖 update slopmeter accolades' -- src/data/usage.ts public/og.png
git push

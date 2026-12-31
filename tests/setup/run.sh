#!/usr/bin/env bash
# First-run setup wizard tests (jsdom + in-memory Firebase fake). Mirrors the bootstrap rules in firestore.rules.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$HERE/../.."; T="$(mktemp -d)"
cp -r "$ROOT/public" "$T/public"; cp "$HERE/stubs/"*.js "$T/public/js/"; cp "$HERE/"*.test.mjs "$T/"
cd "$T" && npm init -y >/dev/null && npm i jsdom >/dev/null 2>&1
for t in setup setup2 setup-config; do node $t.test.mjs 2>&1 | grep -E "^(ok|FAIL|all|[0-9]+ FAILED)|Error" | grep -v "^ok" || true; done

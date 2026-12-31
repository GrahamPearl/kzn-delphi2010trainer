#!/usr/bin/env bash
# Browser-simulation tests for the IDE page (jsdom). Copies public/ to a temp dir, swaps Firebase for stubs, runs both suites.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$HERE/../.."; T="$(mktemp -d)"
cp -r "$ROOT/public" "$T/public"; cp "$HERE/stubs/"*.js "$T/public/js/"; cp "$HERE/"*.test.mjs "$T/"
cd "$T" && npm init -y >/dev/null && npm i jsdom >/dev/null 2>&1
node ui.test.mjs | tail -3; node ui2.test.mjs | tail -3; node ui3.test.mjs | tail -6; node ui4.test.mjs | tail -6; node ui5.test.mjs | tail -8

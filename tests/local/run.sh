#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$HERE/../.."; T="$(mktemp -d)"
cp -r "$ROOT/public" "$T/public"; cp "$HERE/"*.test.mjs "$T/"
cd "$T" && npm init -y >/dev/null && npm i fake-indexeddb >/dev/null 2>&1
node local-store.test.mjs 2>&1 | grep -v "Warning\|Reparsing\|trace-warn\|type\": \"module"

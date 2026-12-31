#!/usr/bin/env bash
# Teacher class/learner management + password-reset request page (jsdom + in-memory Firestore).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$HERE/../.."; T="$(mktemp -d)"
cp -r "$ROOT/public" "$T/public"; cp "$HERE/stubs/"*.js "$T/public/js/"; cp "$HERE/"*.test.mjs "$T/"
cd "$T" && npm init -y >/dev/null && npm i jsdom >/dev/null 2>&1
node teacher.test.mjs 2>&1 | grep -E "^(ok|FAIL|all|[0-9]+ FAILED)|Error|at " | grep -v "^ok" || true

#!/usr/bin/env bash
set -uo pipefail
SCRIPT_DIR="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)" || exit 1
cd "$SCRIPT_DIR" || exit 1
exec node bug-hunter/web-server.mjs

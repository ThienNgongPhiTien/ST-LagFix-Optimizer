#!/usr/bin/env bash
set -uo pipefail
SCRIPT_DIR="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)" || exit 1
cd "$SCRIPT_DIR" || exit 1
if [ "$#" -eq 0 ] || [ "$1" = "--ui" ] || [ "$1" = "--web" ]; then
    exec node bug-hunter/web-server.mjs
fi
exec node bug-hunter/run.mjs "$@"

#!/usr/bin/env bash
# ST-LagFix Optimizer — Trình khởi chạy 1-click cho macOS (Finder double-click)
# Tác giả: Thiên Ngỗng Phi Tiên
set -uo pipefail
SCRIPT_DIR="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)" || exit 1
cd "$SCRIPT_DIR" || exit 1

# Nap PATH cho Apple Silicon Homebrew (/opt/homebrew/bin), Intel Homebrew (/usr/local/bin), Bun & version managers
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.bun/bin:$HOME/.volta/bin:$HOME/.fnm/current/bin:$HOME/.asdf/shims:$HOME/.local/share/mise/shims:$PATH"
if ! command -v node >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then
    export NVM_DIR="$HOME/.nvm"
    # shellcheck disable=SC1091
    . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 || true
fi

if ! command -v node >/dev/null 2>&1; then
    echo "=============================================================="
    echo "[LOI] Khong tim thay Node.js tren MacBook!"
    echo "Hay cai Node.js v26.14.0+ (hoac LTS) bang 1 trong 2 cach:"
    echo "  1. Tai file cai .pkg tai: https://nodejs.org/"
    echo "  2. Hoac chay Homebrew trong Terminal: brew install node"
    echo "=============================================================="
    read -n 1 -s -r -p "Nhan phim bat ky de dong..."
    echo ""
    exit 1
fi

NODE_VER="$(node -v 2>/dev/null || echo unknown)"
echo "=============================================================="
echo "  ST-LagFix Optimizer (macOS — Apple Silicon & Intel | Node $NODE_VER)"
echo "  Tac gia: Thiên Ngỗng Phi Tiên"
echo "  Trinh duyet se tu mo tai: http://127.0.0.1:8787"
echo "  [MEO] Node v26.14.0+ (Start-Fast-Node.command) & Bun (Start-Bun.command) deu rat nhanh!"
echo "  (Giu cua so Terminal nay mo khi dung, bam Ctrl+C de tat)"
echo "=============================================================="
echo ""
node app.mjs ${1+"$@"}
EXIT_CODE=$?
if [ "$EXIT_CODE" -ne 0 ]; then
    echo ""
    echo "[THONG BAO] ST-LagFix Optimizer da dung voi ma loi $EXIT_CODE."
    read -n 1 -s -r -p "Nhan phim bat ky de dong..."
    echo ""
fi
exit $EXIT_CODE

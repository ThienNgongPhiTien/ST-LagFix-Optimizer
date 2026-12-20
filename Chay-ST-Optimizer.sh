#!/usr/bin/env bash
# ST-LagFix Optimizer — Launcher cho macOS / Android (Termux) / Linux
# Tác giả: Thiên Ngỗng Phi Tiên
set -uo pipefail
SCRIPT_DIR="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)" || exit 1
cd "$SCRIPT_DIR" || exit 1

OS_NAME="$(uname -s 2>/dev/null || echo Unix)"
IS_ANDROID=0
if [ -n "${TERMUX_VERSION:-}" ] || [ -n "${ANDROID_ROOT:-}" ] || [ -d "/data/data/com.termux/files/home" ]; then
    IS_ANDROID=1
fi

# Bo sung PATH cho macOS Homebrew (Apple Silicon & Intel), Bun va NVM/Volta/FNM
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.bun/bin:$HOME/.volta/bin:$HOME/.fnm/current/bin:$HOME/.asdf/shims:$HOME/.local/share/mise/shims:$PATH"
if ! command -v node >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then
    export NVM_DIR="$HOME/.nvm"
    # shellcheck disable=SC1091
    . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 || true
fi

if ! command -v node >/dev/null 2>&1; then
    echo "=============================================================="
    echo "[LOI] Khong tim thay Node.js!"
    if [ "$IS_ANDROID" -eq 1 ]; then
        echo "Tren Android Termux, hay chay 2 lenh sau roi mo lai:"
        echo "  pkg update && pkg install nodejs-lts -y"
    elif [ "$OS_NAME" = "Darwin" ]; then
        echo "Tren macOS, hay cai Node.js v26.14.0+ bang 1 trong 2 cach:"
        echo "  1. Tai file cai .pkg tai: https://nodejs.org/"
        echo "  2. Hoac dung Homebrew: brew install node"
    else
        echo "Hay cai dat Node.js v22+ (khuyen dung v26.14.0+) tai https://nodejs.org/"
    fi
    echo "=============================================================="
    exit 1
fi

NODE_VER="$(node -v 2>/dev/null || echo unknown)"
echo "=============================================================="
if [ "$IS_ANDROID" -eq 1 ]; then
    echo "  ST-LagFix Optimizer (Android Termux | Node $NODE_VER)"
    echo "  Tac gia: Thiên Ngỗng Phi Tiên"
    echo "  Mo trinh duyet Chrome/Edge tren dien thoai vao:"
    echo "  --> http://127.0.0.1:8787"
elif [ "$OS_NAME" = "Darwin" ]; then
    echo "  ST-LagFix Optimizer (macOS — Apple Silicon & Intel | Node $NODE_VER)"
    echo "  Tac gia: Thiên Ngỗng Phi Tiên"
    echo "  Trinh duyet se tu mo tai: http://127.0.0.1:8787"
    echo "  [MEO] Dung Start-Fast-Node.command (Node v26.14.0+) hoac Start-Bun.command deu rat nhanh!"
else
    echo "  ST-LagFix Optimizer (Linux / Unix | Node $NODE_VER)"
    echo "  Tac gia: Thiên Ngỗng Phi Tiên"
    echo "  Mo trinh duyet vao: http://127.0.0.1:8787"
fi
echo "  (Bam Ctrl+C de tat khi dung xong)"
echo "=============================================================="
echo ""
node app.mjs ${1+"$@"}

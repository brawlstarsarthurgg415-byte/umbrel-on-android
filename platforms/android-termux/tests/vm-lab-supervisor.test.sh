#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
SCRIPT="$ROOT/platforms/android-termux/vm-lab/vm-lab.mjs"
node --check "$SCRIPT"
HELP="$(node "$SCRIPT" --help)"
grep -q "VM Lab" <<<"$HELP"
grep -q "Docker Engine configurado" <<<"$HELP"
echo "[ok] VM Lab CLI syntax and help"

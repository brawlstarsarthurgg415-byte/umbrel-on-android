#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
SCRIPT="$ROOT/platforms/android-termux/vm-lab/vm-lab.mjs"
[[ -s "$SCRIPT" ]]
node --check "$SCRIPT"
HELP="$(node "$SCRIPT" help)"
grep -Fq "VM Lab" <<<"$HELP"
grep -Fq "doctor|start|status|stop" <<<"$HELP"
grep -Fq "/vm-lab/start" "$SCRIPT"
grep -Fq "/vm-lab/status" "$SCRIPT"\ngrep -Fq "/vm-lab/stop" "$SCRIPT"
echo "[ok] VM Lab client syntax and supervisor API contract"

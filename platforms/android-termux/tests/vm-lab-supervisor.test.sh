#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
SCRIPT="$ROOT/platforms/android-termux/vm-lab/vm-lab.mjs"
[[ -s "$SCRIPT" ]] || { echo "[fail] VM Lab script missing: $SCRIPT" >&2; exit 1; }
node --check "$SCRIPT"
HELP="$(node "$SCRIPT" help)"
grep -Fq "VM Lab" <<<"$HELP" || { echo "[fail] Help output missing VM Lab heading: $HELP" >&2; exit 1; }
grep -Fq "Docker Engine configurado" <<<"$HELP" || { echo "[fail] Help output missing guest requirement: $HELP" >&2; exit 1; }
grep -Fq "hostfwd=tcp:127.0.0.1:" "$SCRIPT" || { echo "[fail] Docker API forward is not loopback-only." >&2; exit 1; }
grep -Fq "system_powerdown" "$SCRIPT" || { echo "[fail] Graceful QMP shutdown command missing." >&2; exit 1; }
echo "[ok] VM Lab CLI syntax, help, loopback binding and graceful-shutdown guards"

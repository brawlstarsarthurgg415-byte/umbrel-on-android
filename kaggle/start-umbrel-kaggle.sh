#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="${UMBREL_ROOT:-/kaggle/working/umbrel-on-android}"
DATA="${UMBREL_DATA_DIR:-/kaggle/working/umbrel-data}"
STATE="${UMBREL_KAGGLE_STATE_DIR:-/kaggle/working/.umbrel-kaggle}"
NODE_PREFIX="${UMBREL_NODE_PREFIX:-}"
if [[ -z "$NODE_PREFIX" ]]; then
  if [[ -x /opt/node22/bin/node ]]; then NODE_PREFIX=/opt/node22
  elif [[ -x /opt/umbrel-node22/bin/node ]]; then NODE_PREFIX=/opt/umbrel-node22
  else NODE_PREFIX=/opt/umbrel-node22
  fi
fi
mkdir -p "$STATE" "$DATA"
if [[ ! -x "$NODE_PREFIX/bin/node" ]]; then
  V="$(curl -fsSL https://nodejs.org/dist/index.json | python3 -c 'import json,sys; print(next(x["version"] for x in json.load(sys.stdin) if x["version"].startswith("v22.")))')"
  mkdir -p "$NODE_PREFIX"
  curl -fsSL "https://nodejs.org/dist/${V}/node-${V}-linux-x64.tar.xz" -o "$STATE/node.tar.xz"
  tar -xJf "$STATE/node.tar.xz" -C "$NODE_PREFIX" --strip-components=1
  rm -f "$STATE/node.tar.xz"
fi
export PATH="$NODE_PREFIX/bin:$PATH"
cd "$ROOT"
if [[ ! -x packages/ui/node_modules/.bin/vite ]]; then npm --prefix packages/ui ci --no-audit --no-fund; fi
if [[ ! -d packages/umbreld/node_modules ]]; then npm --prefix packages/umbreld ci --no-audit --no-fund; fi
if ! curl -fsS http://127.0.0.1:3001/trpc/system.online >/dev/null 2>&1; then
  UMBREL_KAGGLE_NATIVE=1 UMBREL_DATA_DIR="$DATA" UMBREL_UI_PROXY=http://127.0.0.1:3000 \
    nohup "$NODE_PREFIX/bin/node" "$ROOT/packages/umbreld/source/cli.ts" --data-directory "$DATA" --port 3001 --log-level normal \
    >"$STATE/backend.log" 2>&1 < /dev/null &
  echo $! > "$STATE/backend.pid"
fi
if ! pgrep -af '[p]ackages/ui/node_modules/\.bin/vite --host 0.0.0.0 --port 3000' >/dev/null; then
  (cd "$ROOT/packages/ui" && UMBREL_TERMUX_UI=1 UMBREL_API_ORIGIN=http://127.0.0.1:3001 \
    nohup "$NODE_PREFIX/bin/node" "$ROOT/packages/ui/node_modules/vite/bin/vite.js" --host 0.0.0.0 --port 3000 --strictPort \
    >"$STATE/ui.log" 2>&1 < /dev/null &)
  echo $! > "$STATE/ui.pid"
fi
for i in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:3000/ >/dev/null 2>&1 && curl -fsS http://127.0.0.1:3000/trpc/system.online 2>/dev/null | grep -q '"data":true'; then break; fi
  sleep 2
done
if ! curl -fsS http://127.0.0.1:3000/ >/dev/null 2>&1; then echo "UI failed; see $STATE/ui.log" >&2; tail -80 "$STATE/ui.log"; exit 1; fi
if ! curl -fsS http://127.0.0.1:3000/trpc/system.online 2>/dev/null | grep -q '"data":true'; then echo "Backend API health check failed through the UI proxy; see $STATE/backend.log" >&2; tail -100 "$STATE/backend.log"; exit 1; fi
echo "Umbrel Kaggle native services are running."
echo "UI: http://127.0.0.1:3000/"
echo "API: http://127.0.0.1:3001/"
echo "Data: $DATA"
echo "Logs: $STATE/ui.log and $STATE/backend.log"
echo "Open port 3000 through Kaggle's notebook port proxy."
echo "Docker/Compose app workloads are unavailable without a real Docker daemon."

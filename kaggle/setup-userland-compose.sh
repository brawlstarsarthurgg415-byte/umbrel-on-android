#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="${UMBREL_ROOT:-/kaggle/working/umbrel-on-android}"
STATE="${UMBREL_KAGGLE_STATE_DIR:-/kaggle/working/.umbrel-kaggle}"
BIN="$STATE/bin"
PYTHON_SITE="$STATE/udocker-python"
UDOCKER_DIR="$STATE/udocker"
UCOMPOSE_COMMIT="3c496b75603a5a55809f167c87b4c423c59b7d73"
UCOMPOSE_BLOB="b10ee2dc064f7d5ec051115f327d19630ba88f22"

mkdir -p "$BIN" "$PYTHON_SITE" "$UDOCKER_DIR" "$STATE/home"
export PATH="$BIN:$PYTHON_SITE/bin:$PATH"
export PYTHONPATH="$PYTHON_SITE${PYTHONPATH:+:$PYTHONPATH}"
export UDOCKER_DIR
export UCOMPOSE_ALLOW_ROOT=1
export UCOMPOSE_UDOCKER="$PYTHON_SITE/bin/udocker"

# Reuse the verified installation, but re-apply source patches after a repo update.
if [[ -x "$BIN/ucompose" && -x "$PYTHON_SITE/bin/udocker" && -f "$STATE/userland-compose.ok" ]]; then
  python3 "$ROOT/kaggle/patch-userland-compose.py"
  exit $?
fi

command -v pip3 >/dev/null 2>&1 || { echo "pip3 is required for the userland runtime." >&2; exit 1; }
command -v curl >/dev/null 2>&1 || { echo "curl is required." >&2; exit 1; }
command -v git >/dev/null 2>&1 || { echo "git is required." >&2; exit 1; }

# Umbrel's existing app-script needs these host tools. yq must be Mike Farah's v4.
if ! command -v jq >/dev/null 2>&1 || ! command -v openssl >/dev/null 2>&1 || ! command -v envsubst >/dev/null 2>&1; then
  command -v apt-get >/dev/null 2>&1 || { echo "Missing jq/openssl/envsubst and apt-get is unavailable." >&2; exit 1; }
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq jq openssl gettext-base
fi
if ! command -v yq >/dev/null 2>&1 || ! yq --version 2>&1 | grep -q 'version v4'; then
  curl -fsSL https://github.com/mikefarah/yq/releases/latest/download/yq_linux_amd64 -o "$BIN/yq"
  chmod 755 "$BIN/yq"
fi

# Install into a local target instead of creating a venv (Kaggle Python may omit ensurepip).
if [[ ! -x "$PYTHON_SITE/bin/udocker" ]]; then
  rm -rf "$PYTHON_SITE"
  mkdir -p "$PYTHON_SITE"
  pip3 install --disable-pip-version-check --no-input --no-warn-script-location \
    --target "$PYTHON_SITE" "udocker==1.3.17"
fi
[[ -x "$PYTHON_SITE/bin/udocker" ]] || { echo "udocker console script was not installed." >&2; exit 1; }

# Pin ucompose to an immutable upstream commit and verify the exact Git blob before patching it.
curl -fsSL \
  "https://raw.githubusercontent.com/jimkardy/ucompose-for-udocker/$UCOMPOSE_COMMIT/ucompose.txt" \
  -o "$STATE/ucompose-upstream.txt"
actual_blob="$(git hash-object "$STATE/ucompose-upstream.txt")"
if [[ "$actual_blob" != "$UCOMPOSE_BLOB" ]]; then
  echo "ucompose source checksum mismatch; refusing to run it." >&2
  exit 1
fi

python3 - "$STATE/ucompose-upstream.txt" "$BIN/ucompose" <<'PY'
from pathlib import Path
import sys

source = Path(sys.argv[1]).read_text()
patches = [
    (
        'argv = ([self.bin, "-q"] if quiet else [self.bin]) + list(args)',
        'argv = ([self.bin, "--allow-root", "-q"] if quiet else [self.bin, "--allow-root"]) + list(args)',
    ),
    (
        '[self.bin, "-q", "run"] + list(args)',
        '[self.bin, "--allow-root", "-q", "run"] + list(args)',
    ),
]
for old, new in patches:
    count = source.count(old)
    if count != 1:
        raise SystemExit(f"ucompose compatibility patch expected one occurrence, found {count}")
    source = source.replace(old, new)
target = Path(sys.argv[2])
target.write_text(source)
target.chmod(0o755)
PY

# Install udocker's PRoot/Fakechroot helper binaries in the persistent Kaggle work directory.
"$PYTHON_SITE/bin/udocker" --allow-root install
"$PYTHON_SITE/bin/udocker" --allow-root pull alpine:3.20
"$PYTHON_SITE/bin/udocker" --allow-root create --name=umbrel-kaggle-smoke alpine:3.20 >/dev/null
"$PYTHON_SITE/bin/udocker" --allow-root setup --execmode=P2 umbrel-kaggle-smoke
"$PYTHON_SITE/bin/udocker" --allow-root run umbrel-kaggle-smoke sh -lc \
  'test -f /etc/alpine-release && echo UDOCKER_CONTAINER_OK'

# Exercise Compose translation, detached lifecycle, process listing, and teardown.
SMOKE="$STATE/ucompose-smoke"
mkdir -p "$SMOKE"
cat > "$SMOKE/compose.yaml" <<'YAML'
services:
  smoke:
    image: alpine:3.20
    command: ["sh", "-c", "sleep 30"]
    restart: on-failure
YAML
cleanup_smoke() {
  "$BIN/ucompose" --project-name umbrel-kaggle-smoke --file "$SMOKE/compose.yaml" down >/dev/null 2>&1 || true
  "$PYTHON_SITE/bin/udocker" --allow-root rm -f umbrel-kaggle-smoke >/dev/null 2>&1 || true
}
trap cleanup_smoke EXIT
"$BIN/ucompose" --project-name umbrel-kaggle-smoke --file "$SMOKE/compose.yaml" config --format json \
  | jq -e '.services.smoke.image == "alpine:3.20"' >/dev/null
"$BIN/ucompose" --project-name umbrel-kaggle-smoke --file "$SMOKE/compose.yaml" up --detach
"$BIN/ucompose" --project-name umbrel-kaggle-smoke --file "$SMOKE/compose.yaml" ps \
  | grep -q 'smoke'
cleanup_smoke
trap - EXIT

# Only enable app-store routing after both udocker and Compose passed live checks.
python3 "$ROOT/kaggle/patch-userland-compose.py"
printf 'verified\n' > "$STATE/userland-compose.ok"
echo "Kaggle userland Compose is available for compatible prebuilt-image apps."
echo "Limitations: no isolated Compose networks, port publishing, image builds, or restart policies."

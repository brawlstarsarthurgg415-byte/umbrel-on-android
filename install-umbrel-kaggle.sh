#!/usr/bin/env bash
set -Eeuo pipefail
REPO="https://github.com/brawlstarsarthurgg415-byte/umbrel-on-android.git"
BRANCH="feature/kaggle-udocker-compose"
DEST="${UMBREL_HOME:-/kaggle/working/umbrel-on-android}"
if [[ ! -d /kaggle/working ]]; then
  echo "Execute este instalador dentro de um Kaggle Notebook." >&2
  exit 1
fi
if [[ -e "$DEST" ]]; then
  if [[ ! -d "$DEST/.git" ]]; then
    echo "A pasta $DEST existe, mas não é um clone Git do Umbrel." >&2
    exit 2
  fi
  git -C "$DEST" fetch --depth 1 origin "$BRANCH"
  git -C "$DEST" checkout "$BRANCH"
  git -C "$DEST" pull --ff-only origin "$BRANCH"
else
  git clone --depth 1 --branch "$BRANCH" "$REPO" "$DEST"
fi
python3 "$DEST/kaggle/umbrel_kaggle.py"
bash "$DEST/kaggle/start-umbrel-kaggle.sh"
echo
echo "Para abrir a interface, execute em uma célula Python:"
echo "%run $DEST/kaggle/open_umbrel.py"

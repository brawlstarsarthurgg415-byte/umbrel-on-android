#!/usr/bin/env bash
set -Eeuo pipefail
REPO="https://github.com/brawlstarsarthurgg415-byte/umbrel-on-android.git"
BRANCH="feature/umbrel-kaggle"
DEST="${UMBREL_HOME:-/kaggle/working/umbrel-on-android}"
if [[ ! -d /kaggle/working ]]; then echo "Execute este instalador dentro de um Kaggle Notebook." >&2; exit 1; fi
if [[ -e "$DEST" ]]; then echo "A pasta $DEST já existe; não vou sobrescrever seus dados."; echo "Para atualizar, entre nela e execute git pull."; exit 2; fi
git clone --depth 1 --branch "$BRANCH" "$REPO" "$DEST"
python3 "$DEST/kaggle/umbrel_kaggle.py"
bash "$DEST/kaggle/start-umbrel-kaggle.sh"

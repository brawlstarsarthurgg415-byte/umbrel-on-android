#!/usr/bin/env bash
set -Eeuo pipefail
REPO="https://github.com/brawlstarsarthurgg415-byte/umbrel-on-android.git"
BRANCH="feature/kaggle-udocker-compose"
DEST="${UMBREL_HOME:-$HOME/umbrel-mobile}"
if [[ "${PREFIX:-}" != "/data/data/com.termux/files/usr" && "${PREFIX:-}" != "/data/user/0/com.termux/files/usr" ]]; then
  echo "Este instalador é para o Termux nativo do Android." >&2
  exit 1
fi
command -v pkg >/dev/null 2>&1 || { echo "Termux pkg não encontrado." >&2; exit 1; }
if ! command -v git >/dev/null 2>&1; then pkg install -y git; fi
if [[ -e "$DEST" ]]; then
  echo "A pasta $DEST já existe. Não vou sobrescrever seus arquivos."
  echo "Defina UMBREL_HOME para escolher outra pasta e execute novamente."
  exit 2
fi
git clone --depth 1 --branch "$BRANCH" "$REPO" "$DEST"
bash "$DEST/platforms/android-termux/install.sh"
echo
echo "Umbrel Mobile: dependências do host instaladas em $DEST"
echo "Próximo passo: bash $DEST/platforms/android-termux/doctor.sh"

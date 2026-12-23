#!/usr/bin/env bash
set -Eeuo pipefail
REPO="https://github.com/brawlstarsarthurgg415-byte/umbrel-on-android.git"
BRANCH="feature/umbrel-kaggle"
DEST="${UMBREL_HOME:-/kaggle/working/umbrel-on-android}"
if [[ ! -d /kaggle/working ]]; then
  echo "Este instalador deve ser executado em uma sessão Kaggle Notebook." >&2
  exit 1
fi
if [[ -e "$DEST" ]]; then
  echo "A pasta $DEST já existe. Não vou apagar nem sobrescrever seus dados."
  echo "Defina UMBREL_HOME para outra pasta e execute novamente."
  exit 2
fi
if [[ "$(id -u)" -eq 0 ]]; then SUDO=""; elif command -v sudo >/dev/null 2>&1; then SUDO="sudo"; else
  echo "É necessário apt-get com privilégios administrativos neste runtime." >&2; exit 1
fi
$SUDO apt-get update
$SUDO apt-get install -y --no-install-recommends git curl ca-certificates qemu-system-x86 qemu-utils ovmf xz-utils p7zip-full
git clone --depth 1 --branch "$BRANCH" "$REPO" "$DEST"
python3 "$DEST/kaggle/umbrel_kaggle.py"
echo
echo "Umbrel Kaggle: ferramentas QEMU e arquivos do projeto preparados em $DEST"
echo "Este passo prepara o ambiente; não afirma que o UmbrelOS já iniciou."
echo "Próximo passo: siga $DEST/kaggle/README.md para iniciar e validar a VM."

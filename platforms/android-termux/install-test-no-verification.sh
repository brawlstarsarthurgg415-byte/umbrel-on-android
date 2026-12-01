#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail

# Instalador EXCLUSIVO de testes. Não usar em instalações reais.
OWNER="brawlstarsarthurgg415-byte"
REPO="umbrel-on-android"
TEST_BRANCH="test/temporary-skip-update-signature"
BASE_URL="https://raw.githubusercontent.com/${OWNER}/${REPO}/${TEST_BRANCH}/platforms/android-termux"

case "${PREFIX:-}" in
  *com.termux*) ;;
  *) printf '[ERRO] Execute no Termux nativo.\n' >&2; exit 1 ;;
esac
[[ "$(uname -m)" == "aarch64" ]] || { printf '[ERRO] Este teste exige ARM64/aarch64.\n' >&2; exit 1; }
command -v curl >/dev/null 2>&1 || { printf '[ERRO] curl não encontrado.\n' >&2; exit 1; }

# Isola os diretórios por padrão e permite sobrescrever via ambiente.
export UMBREL_ROOT="${UMBREL_ROOT:-$HOME/umbrel-on-android-test}"
export MOBY_ROOT="${MOBY_ROOT:-$HOME/moby-for-umbrel-on-android-test}"
export UMBREL_ENGINE_DATA_DIR="${UMBREL_ENGINE_DATA_DIR:-$HOME/.local/share/termux-engine-test}"
export UMBREL_BRANCH="$TEST_BRANCH"
export MOBY_BRANCH="android-termux"
export UMBREL_TEST_SKIP_SIGNATURE=1

TMP="$(mktemp -d)"
cleanup(){ rm -rf "$TMP"; }
trap cleanup EXIT INT TERM

printf '\n[Umbrel TESTE] Instalador experimental: SEM verificação de assinatura.\n'
printf '[Umbrel TESTE] Branch Umbrel: %s\n' "$UMBREL_BRANCH"
printf '[Umbrel TESTE] Branch Moby: %s\n' "$MOBY_BRANCH"
printf '[Umbrel TESTE] Diretório Umbrel: %s\n' "$UMBREL_ROOT"
printf '[Umbrel TESTE] Diretório Moby: %s\n' "$MOBY_ROOT"
printf '[Umbrel TESTE] Este modo não é seguro para uso real.\n\n'

curl -fsSL --retry 2 "$BASE_URL/install-and-start.sh" -o "$TMP/install-and-start.sh"
bash -n "$TMP/install-and-start.sh"
bash "$TMP/install-and-start.sh"

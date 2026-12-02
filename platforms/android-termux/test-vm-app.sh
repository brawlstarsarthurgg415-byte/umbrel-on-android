#!/data/data/com.termux/files/usr/bin/bash
# Start the Umbrel VM/Machines app from an isolated development checkout.
# Existing Umbrel source, data, engine and supervisor state are never modified.
set -Eeuo pipefail

REPOSITORY="https://github.com/brawlstarsarthurgg415-byte/umbrel-on-android.git"
SOURCE_COMMIT="5dadf7199ec2530482e2892a1f2d0fb453297f17"
TEST_ROOT="$HOME/umbrel-on-android-vm-pr6-test"
TEST_STATE="$HOME/.local/state/umbrel-vm-pr6-test"
TEST_DATA="$HOME/umbrel-data-vm-pr6-test"
TEST_MOBY="$HOME/moby-for-umbrel-on-android-vm-pr6-test"
TEST_ENGINE="$HOME/.local/share/termux-engine-vm-pr6-test"

say() { printf '\n[Umbrel VM test] %s\n' "$*"; }
fail() { printf '\n[ERRO] %s\n' "$*" >&2; exit 1; }

case "${PREFIX:-}" in
  /data/data/com.termux/files/usr|/data/user/0/com.termux/files/usr) ;;
  *) fail "Execute no Termux nativo, fora do Ubuntu/PRoot." ;;
esac

[[ "$(uname -m 2>/dev/null || true)" == "aarch64" ]] || fail "Este teste exige Termux ARM64 (aarch64)."
for command_name in node npm git curl; do
  command -v "$command_name" >/dev/null 2>&1 || fail "Comando ausente: $command_name. Instale-o pelo pkg antes do teste."
done
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22 || (a===22 && b>=13) ? 0 : 1)' || fail "É necessário Node.js 22.13 ou mais recente."

find_firmware() {
  local kind="$1"
  local candidate
  if [[ "$kind" == "code" ]]; then
    for candidate in \
      "$PREFIX/share/qemu/edk2-aarch64-code.fd" \
      "$PREFIX/share/AAVMF/AAVMF_CODE.fd" \
      "$PREFIX/share/edk2/aarch64/QEMU_EFI.fd"; do
      [[ -r "$candidate" ]] && { printf '%s' "$candidate"; return 0; }
    done
  else
    for candidate in \
      "$PREFIX/share/qemu/edk2-aarch64-vars.fd" \
      "$PREFIX/share/AAVMF/AAVMF_VARS.fd" \
      "$PREFIX/share/edk2/aarch64/QEMU_VARS.fd"; do
      [[ -r "$candidate" ]] && { printf '%s' "$candidate"; return 0; }
    done
  fi
  return 1
}

if ! command -v qemu-system-aarch64 >/dev/null 2>&1 || \
   ! command -v qemu-img >/dev/null 2>&1 || \
   ! find_firmware code >/dev/null 2>&1 || \
   ! find_firmware vars >/dev/null 2>&1; then
  say "Instalando apenas os pacotes QEMU/UEFI que faltam..."
  pkg install -y qemu-system-aarch64-headless qemu-utils ovmf || \
    fail "O mirror Termux não conseguiu instalar QEMU/OVMF. Não vou iniciar o painel de VMs sem esses requisitos."
fi

command -v qemu-system-aarch64 >/dev/null 2>&1 || fail "qemu-system-aarch64 continua ausente."
command -v qemu-img >/dev/null 2>&1 || fail "qemu-img continua ausente."
CODE_FIRMWARE="$(find_firmware code)" || fail "Firmware UEFI ARM64 (CODE) não encontrado."
VARS_FIRMWARE="$(find_firmware vars)" || fail "Firmware UEFI ARM64 (VARS) não encontrado."
say "QEMU: $(qemu-system-aarch64 --version | head -n 1)"
say "UEFI: $CODE_FIRMWARE"

# Termux toybox df does not support GNU -P/-m flags. -k is portable and
# reports 1 KiB blocks; divide available blocks by 1024 to get MiB.
AVAILABLE_MB="$(df -k "$HOME" | awk 'END {if (NF >= 4 && $4 ~ /^[0-9]+$/) print int($4 / 1024)}')"
[[ "${AVAILABLE_MB:-}" =~ ^[0-9]+$ ]] || fail "Não foi possível ler o espaço livre com df -k no Termux."
if (( AVAILABLE_MB < 4500 )); then
  fail "Há apenas ${AVAILABLE_MB} MB livres. Libere pelo menos 4.5 GB antes de instalar as dependências da interface."
fi

if [[ -e "$TEST_ROOT" ]]; then
  [[ -d "$TEST_ROOT/.git" ]] || fail "$TEST_ROOT já existe e não é um checkout Git; não vou sobrescrevê-lo."
  EXISTING_COMMIT="$(git -C "$TEST_ROOT" rev-parse HEAD 2>/dev/null || true)"
  [[ "$EXISTING_COMMIT" == "$SOURCE_COMMIT" ]] || fail "$TEST_ROOT contém outro commit ($EXISTING_COMMIT); não vou substituir seus arquivos."
else
  say "Baixando a versão de teste isolada do Umbrel..."
  mkdir -p "$(dirname "$TEST_ROOT")"
  git init "$TEST_ROOT" >/dev/null
  git -C "$TEST_ROOT" remote add origin "$REPOSITORY"
  git -C "$TEST_ROOT" fetch --depth=1 origin "$SOURCE_COMMIT"
  git -C "$TEST_ROOT" checkout --detach FETCH_HEAD
fi

ACTUAL_COMMIT="$(git -C "$TEST_ROOT" rev-parse HEAD)"
[[ "$ACTUAL_COMMIT" == "$SOURCE_COMMIT" ]] || fail "O checkout não corresponde ao commit de teste esperado."

mkdir -p "$TEST_STATE" "$TEST_DATA" "$TEST_ENGINE" "$TEST_MOBY"
export MOBY_ROOT="$TEST_MOBY"
export UMBREL_ENGINE_DATA_DIR="$TEST_ENGINE"
export UMBREL_STATE_DIR="$TEST_STATE"
export UMBREL_DATA_DIR="$TEST_DATA"
export UMBREL_UI_PORT=3110
export UMBREL_API_PORT=3111
export UMBREL_CONTROL_PORT=3041
export UMBREL_ANDROID_TERMUX=1
export UMBREL_DISABLE_COMPOSE_RUNTIME=1

say "Diretório de código: $TEST_ROOT"
say "Dados separados: $TEST_DATA"
say "Interface: http://127.0.0.1:$UMBREL_UI_PORT"
say "API: http://127.0.0.1:$UMBREL_API_PORT"
say "A VM Lab/Compose não faz parte deste teste; o foco aqui é o aplicativo original Machines/QEMU."
say "Feche o console com 'sair'. O Umbrel que já estava instalado permanece separado."

cd "$TEST_ROOT"
exec node "$TEST_ROOT/platforms/android-termux/console.mjs"

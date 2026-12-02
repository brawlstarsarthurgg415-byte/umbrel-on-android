#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail

say() { printf '\n[UmbrelTermux] %s\n' "$*"; }
fail() { printf '\n[ERRO] %s\n' "$*" >&2; exit 1; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
MOBY_ROOT="${MOBY_ROOT:-$HOME/moby-for-umbrel-on-android}"
COMPOSE_BIN="$MOBY_ROOT/dist/termux-compose"
APP_BIN_DIR="$HOME/.local/share/umbrel-termux/bin"

case "${PREFIX:-}" in
  /data/data/com.termux/files/usr|/data/user/0/com.termux/files/usr) ;;
  *) fail "Execute este script no Termux nativo. Não use Ubuntu/proot." ;;
esac

ARCH="$(uname -m)"
[[ "$ARCH" == "aarch64" ]] || fail "Arquitetura detectada: $ARCH. Esta versão inicial exige ARM64 (aarch64)."

command -v pkg >/dev/null 2>&1 || fail "Gerenciador 'pkg' não encontrado. Reinstale/atualize o Termux."

say "Atualizando os índices de pacotes..."
pkg update -y

say "Instalando ferramentas necessárias para iniciar a interface..."
pkg install -y nodejs-lts git curl jq openssl-tool rsync coreutils tar gawk proot yq gettext x11-repo openssh

# QEMU é opcional para abrir o painel. A arquitetura ARM64 é preferida;
# QEMU user-mode serve apenas para processos linux/amd64, não para outro kernel.
if [[ "${UMBREL_SKIP_QEMU_INSTALL:-0}" != "1" ]]; then
  say "Tentando instalar suporte QEMU ARM64 opcional..."
  if pkg install -y qemu-system-aarch64-headless qemu-utils ovmf; then
    say "Pacotes QEMU ARM64, qemu-img e firmware UEFI instalados."
  else
    say "AVISO: QEMU/OVMF não foram instalados neste mirror. Máquinas pode ficar indisponível."
  fi
  if pkg install -y qemu-user-x86-64; then
    say "QEMU user-mode x86-64 instalado (emulação de processos, não de outro kernel)."
  else
    say "AVISO: qemu-user-x86-64 indisponível; imagens linux/amd64 serão recusadas."
  fi
else
  say "QEMU ignorado por UMBREL_SKIP_QEMU_INSTALL=1."
fi

# Só habilita o adaptador Compose quando o pacote Moby assinado contém o binário.
if [[ -x "$COMPOSE_BIN" ]]; then
  mkdir -p "$PREFIX/bin" "$APP_BIN_DIR"
  install -m 0755 "$COMPOSE_BIN" "$PREFIX/bin/termux-compose"
  install -m 0755 "$ROOT/platforms/android-termux/docker" "$APP_BIN_DIR/docker"
  say "Termux Compose instalado; aplicativos só serão iniciados quando passarem no planejador."
else
  say "Termux Compose não encontrado; apps Compose continuarão bloqueados."
fi

mkdir -p "$HOME/.local/share/umbrel-termux"
mkdir -p "$HOME/.config/umbrel-termux"

say "Dependências básicas instaladas."
say "Node: $(node --version)"
say "npm:  $(npm --version)"
say "Agora execute: bash platforms/android-termux/doctor.sh"

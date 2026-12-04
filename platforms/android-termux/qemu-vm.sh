#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail

ROOT="${UMBREL_QEMU_HOME:-$HOME/umbrel-data/qemu}"
VM="${2:-umbrel-arm64}"
QEMU="${QEMU_SYSTEM_AARCH64:-$(command -v qemu-system-aarch64 || true)}"
QEMU_IMG="${QEMU_IMG:-$(command -v qemu-img || true)}"
mkdir -p "$ROOT/vms" "$ROOT/logs" "$ROOT/run"
DIR="$ROOT/vms/$VM"
PIDFILE="$ROOT/run/$VM.pid"
LOG="$ROOT/logs/$VM.log"

die(){ printf '[QEMU] ERRO: %s\n' "$*" >&2; exit 1; }
usage(){
 cat <<'EOF'
UmbrelTermux QEMU TCG — protótipo de VM ARM64 sem KVM
Uso:
  qemu-vm.sh create [nome] [tamanho-GiB]
  qemu-vm.sh start [nome] [kernel] [disco] [porta-SSH]
  qemu-vm.sh status [nome]
  qemu-vm.sh stop [nome]
  qemu-vm.sh logs [nome]

O comando create prepara um disco vazio. Para iniciar, forneça um kernel
Linux ARM64 e o caminho de um disco que contenha um sistema instalado.
A porta SSH do convidado (padrão 2222) fica encaminhada apenas para
127.0.0.1 no Android. O QEMU usa TCG por software, não KVM.
EOF
}
case "${1:-help}" in
 help) usage; exit 0 ;;
esac
[[ "${PREFIX:-}" == *com.termux/files/usr ]] || die "Execute no Termux nativo, não no Ubuntu/proot."
[[ "$(uname -m)" == aarch64 ]] || die "Este protótipo requer Android ARM64."
case "${1:-help}" in
 create)
   name="${2:-umbrel-arm64}"; size="${3:-16}"
   [[ "$size" =~ ^[1-9][0-9]{0,2}$ ]] || die "Tamanho inválido (GiB)."
   [[ -n "$QEMU_IMG" ]] || die "qemu-img não encontrado. Instale qemu-utils."
   mkdir -p "$ROOT/vms/$name"
   disk="$ROOT/vms/$name/disk.qcow2"
   [[ ! -e "$disk" ]] || die "Disco já existe: $disk (não será sobrescrito)."
   "$QEMU_IMG" create -f qcow2 "$disk" "${size}G"
   printf 'Disco criado: %s\n' "$disk"
   ;;
 start)
   name="${2:-umbrel-arm64}"; kernel="${3:-}"; disk="${4:-$ROOT/vms/$name/disk.qcow2}"; sshport="${5:-2222}"
   [[ -n "$QEMU" ]] || die "qemu-system-aarch64 não encontrado. Instale qemu-system-aarch64-headless."
   [[ -n "$kernel" && -f "$kernel" ]] || die "Informe um kernel ARM64 existente."
   [[ -f "$disk" ]] || die "Disco não encontrado: $disk"
   [[ "$sshport" =~ ^[0-9]{1,5}$ ]] && ((sshport>0 && sshport<65536)) || die "Porta inválida."
   mkdir -p "$ROOT/run" "$ROOT/logs"
   pidfile="$ROOT/run/$name.pid"; logfile="$ROOT/logs/$name.log"
   if [[ -f "$pidfile" ]] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
     die "VM já está em execução (PID $(cat "$pidfile"))."
   fi
   rm -f "$pidfile"
   printf '[QEMU] Iniciando %s com TCG; desempenho será inferior ao KVM.\n' "$name"
   "$QEMU" \
     -name "$name" \
     -machine virt,accel=tcg \
     -cpu max -smp 2 -m 1536 \
     -kernel "$kernel" \
     -drive "if=none,file=$disk,format=qcow2,id=vd0" \
     -device virtio-blk-device,drive=vd0 \
     -netdev "user,id=net0,hostfwd=tcp:127.0.0.1:$sshport-:22" \
     -device virtio-net-device,netdev=net0 \
     -nographic -serial "file:$logfile" \
     -daemonize -pidfile "$pidfile" >>"$logfile" 2>&1
   sleep 1
   [[ -f "$pidfile" ]] && kill -0 "$(cat "$pidfile")" 2>/dev/null || die "QEMU encerrou ao iniciar. Consulte: $logfile"
   printf 'VM iniciada. PID=%s; console serial: %s; SSH local: 127.0.0.1:%s\n' "$(cat "$pidfile")" "$logfile" "$sshport"
   ;;
 status)
   if [[ -f "$PIDFILE" ]] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
     printf '%s: RUNNING (PID %s)\n' "$VM" "$(cat "$PIDFILE")"
   else
     printf '%s: STOPPED\n' "$VM"
     exit 1
   fi
   ;;
 stop)
   if [[ -f "$PIDFILE" ]] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
     kill -TERM "$(cat "$PIDFILE")"
     for _ in $(seq 1 20); do
       kill -0 "$(cat "$PIDFILE")" 2>/dev/null || break
       sleep 0.5
     done
     if kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
       kill -KILL "$(cat "$PIDFILE")" 2>/dev/null || true
     fi
     rm -f "$PIDFILE"
     printf '%s: parada\n' "$VM"
   else
     rm -f "$PIDFILE"
     printf '%s: já estava parada\n' "$VM"
   fi
   ;;
 logs)
   [[ -f "$LOG" ]] || die "Log não encontrado: $LOG"
   tail -n 100 -f "$LOG"
   ;;
 *) usage; exit 2 ;;
esac

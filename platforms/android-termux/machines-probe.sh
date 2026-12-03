#!/data/data/com.termux/files/usr/bin/bash
# Diagnóstico das Máquinas Virtuais. Rode:  bash platforms/android-termux/machines-probe.sh
# Faz um boot de verdade (20 s) e diz exatamente o que funciona neste aparelho.
set -u
ok()   { printf '[OK]    %s\n' "$1"; }
warn() { printf '[AVISO] %s\n' "$1"; }
bad()  { printf '[FALHA] %s\n' "$1"; }
echo "== Aparelho"; uname -m; getprop ro.product.model 2>/dev/null; getprop ro.build.version.release 2>/dev/null
echo "== Memória"; grep -E "MemTotal|MemAvailable" /proc/meminfo
echo "== QEMU"
for b in qemu-img qemu-system-aarch64 qemu-system-x86_64 swtpm; do
  if command -v "$b" >/dev/null; then ok "$b: $("$b" --version 2>&1 | head -1)"; else warn "$b não instalado"; fi
done
echo "== Aceleração"
if command -v qemu-system-aarch64 >/dev/null; then qemu-system-aarch64 -accel help 2>&1 | tr '\n' ' '; echo; fi
if [ -c /dev/kvm ] && [ -r /dev/kvm ] && [ -w /dev/kvm ]; then ok "/dev/kvm acessível (aceleração por hardware possível)"
elif [ -e /dev/kvm ]; then warn "/dev/kvm existe mas o Termux não tem permissão: só emulação por software (lenta)"
else warn "sem /dev/kvm: só emulação por software (TCG), que é lenta"; fi
echo "== Firmware UEFI (aarch64)"
FW=""
for d in "${UMBREL_MACHINES_FIRMWARE_DIR:-}" "$PREFIX/share/qemu" "$PREFIX/share/edk2" /usr/share/qemu-efi-aarch64 /usr/share/AAVMF; do
  [ -n "$d" ] || continue
  for n in edk2-aarch64-code.fd AAVMF_CODE.fd QEMU_EFI.fd; do [ -f "$d/$n" ] && FW="$d/$n" && break 2; done
done
if [ -n "$FW" ]; then ok "firmware: $FW"; else bad "firmware UEFI não encontrado. Pacotes sugeridos:"; pkg search edk2 2>/dev/null | head -5; fi
echo "== Boot de teste (20 s, aarch64, emulação por software)"
if [ -n "$FW" ] && command -v qemu-system-aarch64 >/dev/null; then
  LOG="$(mktemp)"; PAD="$(mktemp)"; cp "$FW" "$PAD"; truncate -s 64M "$PAD"
  timeout 20 qemu-system-aarch64 -machine virt -accel tcg -cpu max -m 256 -nodefaults -display none \
    -drive if=pflash,format=raw,readonly=on,file="$PAD" -serial file:"$LOG" >/dev/null 2>&1
  if grep -aqE "UEFI|BdsDxe|Shell>" "$LOG"; then ok "o firmware UEFI iniciou dentro do QEMU: VMs aarch64 são possíveis aqui"
  else bad "o QEMU não mostrou o UEFI em 20 s. Saída:"; head -c 400 "$LOG"; fi
  rm -f "$LOG" "$PAD"
else warn "boot de teste ignorado (falta QEMU ou firmware)"; fi

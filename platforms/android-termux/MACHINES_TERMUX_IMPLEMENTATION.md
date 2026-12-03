# Máquinas virtuais no Android/Termux: backend QEMU direto

> Estado: **implementado e testado em Linux com QEMU de verdade; ainda NÃO testado no seu aparelho.**
> Rode `bash platforms/android-termux/machines-probe.sh` no Termux para saber o que o seu S23+ realmente suporta.

## Por que não libvirt
O módulo de máquinas do Umbrel usa `virsh`/libvirtd, `mount --bind`, `chown`, pontes de rede e nftables.
Nada disso existe sem root no Android (`spawn virsh ENOENT`). O backend `TermuxQemu`
(`packages/umbreld/source/modules/machines/termux-qemu.ts`) herda a classe `Libvirt` (que mantém os métodos de disco
via `qemu-img`) e troca tudo o que dependia de root por **QEMU direto + controle por QMP**.
Ele só é usado quando `isAndroidTermux`; o caminho Linux original não muda. O repositório de fork do libvirt não é necessário.

## O que foi provado (CI/Linux, QEMU real)
- Boot de UEFI aarch64 (saída no console serial), tela VNC (banner RFB), pausar, retomar, reiniciar, CPU/memória reais do processo QEMU,
  redimensionar disco **com a VM ligada**, ejetar mídia, parada forçada com limpeza, timeout claro quando o convidado ignora o botão de desligar.
- x86_64 com OVMF e fallback automático do tipo de máquina quando a versão fixa não existe no QEMU instalado; TPM via swtpm.
- **Kernel Linux real** dentro do QEMU: a máquina recebe o IP que o Umbrel atribuiu (`10.203.0.x`), o gateway é `10.203.0.1`, alcança
  um serviço no loopback do host por esse endereço (caminho da API de primeira inicialização) e o host alcança a máquina por redirecionamento de porta.

## Como a rede funciona (sem root)
Rede de usuário do QEMU (SLIRP): a máquina acessa a internet; o celular acessa a máquina por **redirecionamento de porta** (portas >= 1024).
A API de primeira inicialização escuta em `127.0.0.1:3011` (variável `UMBREL_MACHINE_GUEST_API_PORT`). Atenção: pelo gateway `10.203.0.1`
a máquina consegue alcançar **qualquer serviço no loopback do celular**, não só o Umbrel.

## O que cada sistema consegue (honesto)
| Sistema | Situação | Observação |
|---|---|---|
| Alpine, Ubuntu Server, Fedora Server (ARM64) | Suportado, **lento** | Sem KVM, roda em emulação por software (TCG). Serve para servidores e testes. |
| Ubuntu/Fedora com área de trabalho (ARM64) | Possível, **muito lento** | A interface gráfica sob TCG é sofrível. |
| Windows 11 ARM | Possível no papel, **na prática inutilizável** | Exige TPM (`swtpm`, precisa estar instalado) e a instalação sob TCG pode levar muitas horas. |
| Android como convidado | **Não suportado** | Precisa de aceleração por hardware; não há imagem de catálogo. |
| x86_64 (Windows 7/98, etc.) | Funciona em teoria, **extremamente lento** | O catálogo só lista imagens da arquitetura do aparelho (arm64). |

KVM: o Termux **não** tem acesso a `/dev/kvm` na maioria dos aparelhos. O Android Virtualization Framework (AVF) não é acessível a um app comum.
O sistema detecta e informa; não promete aceleração que não existe.

## Não disponível sem root (responde com erro claro)
Passagem de USB (`machine-usb-unavailable`), rede em ponte/LAN (`machine-bridged-unavailable`), backup de máquina **ligada**
(`machine-live-backup-unavailable`: desligue a máquina antes), captura de áudio do host, portas abaixo de 1024.

## Dependências no Termux
`pkg install qemu-utils qemu-system-aarch64-headless` (e `qemu-system-x86-64-headless` se quiser x86). Firmware UEFI: o diagnóstico procura em
`$PREFIX/share/qemu`, `$PREFIX/share/edk2` e `UMBREL_MACHINES_FIRMWARE_DIR`. Se não achar, ele lista pacotes candidatos. TPM: pacote `swtpm`, se existir.

---

# Termux Machines backend: implementation gate

## Current state

The original Machines module is not a standalone QEMU command wrapper. It calls libvirt/virsh for domain lifecycle, guest IP leases, managed NAT networks, firewall rules, LAN bridging, storage mounts, TPM state, USB host devices, snapshots and resource statistics. The existing Termux runtime does not provide that host stack.

The current built-in Android image is **Android 13 via Waydroid**. Its catalog record downloads an Ubuntu ARM64 cloud image and runs a cloud-init command to install Waydroid. It is not a bootable Android guest image.

## Android guest image requirement

A standalone Android ARM64 guest needs a matched image set (kernel/boot artifacts, ramdisk, system and vendor partitions) plus a QEMU machine configuration and display/input/network integration. Do not point the Android catalog record at an Ubuntu image and describe it as a standalone Android VM.

AOSP documents Cuttlefish ARM64 artifacts as an ARM64-only phone image ZIP paired with a host package from the same build. Its normal ARM64 host setup checks for KVM at /dev/kvm. Termux on a phone must not assume that interface exists. If it does not, a TCG-capable QEMU launch path and a compatible guest build must be validated separately.

## Required implementation sequence

1. Add a Termux QEMU backend behind an explicit capability probe. Do not set Machines available merely because qemu-system-aarch64 exists.
2. Implement the lifecycle and state operations consumed by the existing Machines API: create/import, start, stop, pause/resume, delete, state, disk sizing/usage, console display and persistent process recovery.
3. Replace libvirt-only network assumptions with an explicitly documented SLIRP/NAT mode. Do not claim bridged LAN, host USB passthrough, TPM, snapshots or guest DHCP leases until implemented.
4. Wire the backend into the existing Machines service and UI data contract; keep the same panel rather than creating a disconnected prototype.
5. Add an Android ARM64 image only after its complete artifact set, hashes, boot arguments and QEMU machine profile are pinned. A CI smoke boot must reach Android's completed-boot signal before the catalog entry is advertised as supported.
6. Add automated tests for backend lifecycle, crash recovery, image validation and console connection. Real-device performance and boot validation remain separate.

## Do not mark ready

Until all six steps pass, Machines must continue reporting virtualization unavailable on Termux. This is preferable to showing a VM catalog that cannot start or risks damaging Umbrel's main service.

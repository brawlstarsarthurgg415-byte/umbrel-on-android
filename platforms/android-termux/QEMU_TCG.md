# QEMU TCG no Termux (protótipo de virtualização)

Esta camada adiciona um caminho experimental para iniciar convidados Linux ARM64
no Android/Termux usando QEMU System Emulation com **TCG (emulação por software)**.
Ela não depende de `/dev/kvm`, mas é consideravelmente mais lenta que virtualização
acelerada. Não promete compatibilidade com qualquer imagem de máquina do Umbrel.

## Instalação

No Termux nativo:

```sh
pkg update
pkg install qemu-system-aarch64-headless qemu-utils
```

O pacote QEMU ARM64 é distribuído pelo ecossistema Termux; confirme disponibilidade
no repositório habilitado no aparelho antes de instalar.

## Uso

```sh
bash platforms/android-termux/qemu-vm.sh create umbrel-arm64 16
bash platforms/android-termux/qemu-vm.sh start umbrel-arm64 /caminho/kernel-arm64 /caminho/disco.qcow2 2222
bash platforms/android-termux/qemu-vm.sh status umbrel-arm64
bash platforms/android-termux/qemu-vm.sh logs umbrel-arm64
bash platforms/android-termux/qemu-vm.sh stop umbrel-arm64
```

O disco criado é vazio. Para iniciar um sistema, é necessário fornecer um kernel
ARM64 e um disco com Linux instalado. O script não baixa imagens automaticamente,
não apaga discos existentes e não altera o diretório de dados anterior do Umbrel.
A memória inicial é limitada a 1536 MiB e a VM usa dois vCPUs emulados para reduzir
a pressão no aparelho.

A rede usa SLIRP/user networking. A porta SSH do convidado é encaminhada somente
para `127.0.0.1` no Android; não é publicada diretamente na LAN. O acesso externo
exige configuração explícita adicional, que não faz parte deste protótipo.

## Limitações importantes

- Isto é um **backend QEMU independente**, ainda não substitui o módulo libvirt
  do Umbrel nem conecta os botões da interface Machines.
- Sem KVM, a CPU convidada é emulada por software; workloads podem ficar muito lentos.
- USB passthrough, bridge LAN, DHCP integrado do libvirt, snapshots e gerenciamento
  de ciclo de vida pelo Umbrel ainda não estão implementados.
- Android pode encerrar processos em segundo plano por gestão de bateria.
- A VM não fornece isolamento equivalente a um host Linux dedicado.

## Diagnóstico

```sh
command -v qemu-system-aarch64
qemu-system-aarch64 --version
test -c /dev/kvm && echo KVM-disponivel || echo TCG-apenas
```

O script é um primeiro passo verificável para provar o boot de um convidado ARM64
no aparelho. A integração ao backend original do Umbrel é uma etapa separada.

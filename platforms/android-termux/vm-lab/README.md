# VM Lab — shared ARM64 guest supervisor

VM Lab is the shared QEMU guest intended for applications that cannot run as
native Termux processes. It is separate from the original **Machines** feature:
Machines manages user-created VMs; VM Lab is one managed Linux guest intended
to host compatible app workloads.

## Current implementation boundary

This supervisor starts, stops, and checks one persistent ARM64 QEMU guest. It
does **not** provision the guest operating system or install Docker inside it.
Before enabling it, prepare a Linux ARM64 guest disk with:

- a bootable UEFI installation;
- Docker Engine installed and enabled at boot;
- the Docker API listening on the guest's TCP port 2375;
- no public/LAN listener for the unauthenticated Docker API.

The unauthenticated Docker API is forwarded only to host loopback
(`127.0.0.1`), never to the phone's LAN interface. Do not change the QEMU
forward to `0.0.0.0`. Host-local apps that can access loopback can control the
guest Docker daemon, so this is not a security boundary between Termux apps.

## Requirements

- Native Termux on ARM64 (not Ubuntu/PRoot).
- `qemu-system-aarch64` and UEFI ARM64 firmware.
- A persistent QCOW2 disk image containing the prepared Linux ARM64 guest.
- Enough free storage and memory for the guest.

## Configure

Copy `vm-lab.example.json` to:

```sh
mkdir -p "$HOME/.config/umbrel"
cp platforms/android-termux/vm-lab/vm-lab.example.json "$HOME/.config/umbrel/vm-lab.json"
nano "$HOME/.config/umbrel/vm-lab.json"
```

Edit `disk` to the absolute path of your prepared guest disk and `firmware`
to the UEFI CODE firmware path installed by Termux. Keep the default limits
conservative: at most 4 vCPUs and 2048 MiB RAM.

## Operate

From the repository checkout:

```sh
node platforms/android-termux/vm-lab/vm-lab.mjs doctor
node platforms/android-termux/vm-lab/vm-lab.mjs start
node platforms/android-termux/vm-lab/vm-lab.mjs status
node platforms/android-termux/vm-lab/vm-lab.mjs stop
```

The guest disk is persistent. Stop sends SIGTERM, waits for the actual QEMU
process to exit, and only then reports success. If it cannot confirm exit, it
preserves state and disk files.

`status` distinguishes a running QEMU process from a responsive Docker API.
QEMU starting does not mean Linux has booted or Docker is ready.

## App integration status

This supervisor is the VM Lab execution foundation only. The existing
Termux Compose adapter is a limited compatibility layer, not the Docker
Engine API or full Docker Compose. Automatic routing of arbitrary upstream
catalog apps into this guest is deliberately not enabled until image
architecture, Compose features, storage mounts, ports, health checks, and
install/update/backup/uninstall behavior are validated end-to-end. Apps must
remain marked unsupported rather than falsely appearing to run.

## Performance and isolation

Unrooted Android normally cannot provide KVM to Termux, so QEMU uses TCG
software emulation. Expect slower performance and thermal/battery impact.
PRoot shares the Android kernel and is not a VM. The guest VM provides its
own Linux kernel, but QEMU still runs under the Termux UID and is not equivalent
to a privileged host container sandbox.

import nodePath from 'node:path'

import {machineDiskBus, machineNetworkModel, type MachineDefinition} from './domain.ts'
import {MACHINE_GUEST_HOST_ADDRESS, MACHINE_NETWORK_PREFIX} from './machine-network.ts'

// Pure translation of a MachineDefinition into a qemu-system-* command line,
// mirroring the device choices buildDomainXml makes for libvirt, minus
// everything that needs root (bridges, mounts, USB passthrough, audio loopback).
export type TermuxQemuInput = {
	definition: MachineDefinition
	machineDirectory: string
	runtimeDirectory: string
	diskPath?: string // external disk, when the definition keeps its disk outside the machine directory
	acceleration: 'kvm' | 'tcg'
	firmwareCode?: string
	tpmSocket?: string
	// Machine types this QEMU build actually knows. Unknown pinned versions fall back to the alias.
	knownMachineTypes?: string[]
}

export type TermuxQemuCommand = {binary: string; args: string[]; notes: string[]}

export const PRIVILEGED_PORT_LIMIT = 1024

export function qemuBinary(arch: MachineDefinition['arch']) {
	return arch === 'arm64' ? 'qemu-system-aarch64' : 'qemu-system-x86_64'
}

function isMachineNetworkAddress(ip: string | undefined): ip is string {
	const prefix = MACHINE_NETWORK_PREFIX.replaceAll('.', '\\.')
	return !!ip && new RegExp(`^${prefix}\\.(?:[4-9]|[1-9]\\d|1\\d\\d|2[0-4]\\d|25[0-4])$`).test(ip)
}

export function buildNetdev(definition: MachineDefinition) {
	const parts = ['user', 'id=net0']
	// Give the guest exactly the address Umbrel assigned it: SLIRP's DHCP hands out dhcpstart first.
	// SLIRP maps its gateway address (host=) to the phone's 127.0.0.1, so making the gateway
	// MACHINE_GUEST_HOST_ADDRESS (10.203.0.1) lets the guest reach Umbrel's guest API at the
	// address Umbrel already hands out, with any number of connections and no extra forwarding.
	if (isMachineNetworkAddress(definition.ipAddress)) {
		parts.push(
			`net=${MACHINE_NETWORK_PREFIX}.0/24`,
			`host=${MACHINE_GUEST_HOST_ADDRESS}`,
			`dns=${MACHINE_NETWORK_PREFIX}.3`,
			`dhcpstart=${definition.ipAddress}`,
		)
	}
	for (const forward of definition.portForwards ?? []) {
		if (forward.hostPort < PRIVILEGED_PORT_LIMIT) {
			throw new Error(
				`[machine-port-forward-privileged] Android does not let apps listen on port ${forward.hostPort}; use ${PRIVILEGED_PORT_LIMIT} or higher`,
			)
		}
		parts.push(`hostfwd=${forward.protocol}::${forward.hostPort}-:${forward.guestPort}`)
	}
	return parts.join(',')
}

type Chipset = 'virt' | 'q35' | 'pc'

// Where IDE/SATA devices attach. q35 has six single-unit AHCI ports; i440fx has two channels with two units.
function ideSlot(chipset: Chipset, index: number) {
	return chipset === 'q35' ? `bus=ide.${index}` : `bus=ide.${index >> 1},unit=${index & 1}`
}

export function buildTermuxQemuCommand(input: TermuxQemuInput): TermuxQemuCommand {
	const {definition, machineDirectory, runtimeDirectory, acceleration} = input
	const notes: string[] = []
	const arm = definition.arch === 'arm64'
	const windowsArm = arm && definition.osId === 'windows-11'
	const legacy = definition.platformProfile === 'legacy-x86' || definition.platformProfile === 'windows-98-x86'
	const windows98 = definition.platformProfile === 'windows-98-x86'
	const diskBus = machineDiskBus(definition)
	const diskPath = input.diskPath ?? nodePath.join(machineDirectory, 'disk.qcow2')
	const media = (name: string) => nodePath.join(machineDirectory, name)

	// Pinned machine versions (pc-q35-9.2) must exist in this QEMU. Fall back to the alias if not.
	let machine = definition.machineType
	if (input.knownMachineTypes && !input.knownMachineTypes.includes(machine)) {
		const alias = arm ? 'virt' : legacy ? 'pc' : 'q35'
		notes.push(`machine type ${machine} is unknown to this QEMU; using ${alias}`)
		machine = alias
	}
	const chipset: Chipset = arm ? 'virt' : /q35/.test(machine) ? 'q35' : 'pc'
	const machineOptions = [machine]
	if (arm) machineOptions.push(acceleration === 'kvm' ? 'gic-version=host' : 'gic-version=3')
	if (!arm && definition.secureBoot) machineOptions.push('smm=on')

	const args: string[] = [
		'-name',
		`umbrel-machine-${definition.id}`,
		'-uuid',
		definition.uuid,
		'-machine',
		machineOptions.join(','),
		'-accel',
		acceleration === 'kvm' ? 'kvm' : 'tcg,thread=multi',
		'-cpu',
		acceleration === 'kvm' ? 'host' : 'max',
		'-smp',
		`cores=${definition.cores},threads=1,sockets=1`,
		'-m',
		`${definition.memoryMb}M`,
		'-nodefaults',
		'-no-user-config',
		'-display',
		'none',
		'-vnc',
		`unix:${nodePath.join(runtimeDirectory, 'display.sock')}`,
		'-qmp',
		`unix:${nodePath.join(runtimeDirectory, 'qmp.sock')},server=on,wait=off`,
		'-serial',
		`file:${nodePath.join(runtimeDirectory, 'serial.log')}`,
		'-pidfile',
		nodePath.join(runtimeDirectory, 'qemu.pid'),
		'-daemonize',
	]

	if (definition.firmware === 'uefi') {
		if (!input.firmwareCode) throw new Error('[machine-firmware-missing] UEFI firmware was not found')
		args.push(
			'-drive',
			`if=pflash,unit=0,format=raw,readonly=on,file=${input.firmwareCode}`,
			'-drive',
			`if=pflash,unit=1,format=raw,file=${nodePath.join(machineDirectory, 'nvram.fd')}`,
		)
	}

	// Disk. node-name lets QMP resize it while running.
	const drive = `file=${diskPath},format=qcow2,if=none,id=disk0,node-name=disk0node,discard=unmap`
	const bootindex = definition.bootMedia ? 2 : 1
	if (diskBus === 'virtio') {
		args.push('-drive', drive, '-device', `virtio-blk-pci,id=disk0dev,drive=disk0,bootindex=${bootindex}`)
	} else {
		if (arm) args.push('-device', 'ich9-ahci,id=ahci') // virt has no built-in SATA controller
		const slot = arm ? 'bus=ahci.0' : ideSlot(chipset, 0)
		args.push('-drive', drive, '-device', `ide-hd,id=disk0dev,drive=disk0,${slot},bootindex=${bootindex}`)
	}

	// Install media. Windows ARM setup only has inbox xHCI/USB-storage drivers; other ARM guests use virtio-scsi.
	const cdrom = (id: string, drive: string, file: string, slotIndex: number, scsiBus?: string) => {
		args.push('-drive', `file=${file},format=raw,if=none,id=${drive},media=cdrom,readonly=on`)
		if (arm && windowsArm) args.push('-device', `usb-storage,id=${id},drive=${drive}${id === 'cdrom0' ? ',bootindex=0' : ''}`)
		else if (arm) args.push('-device', `scsi-cd,id=${id},drive=${drive},bus=${scsiBus}.0${id === 'cdrom0' ? ',bootindex=0' : ''}`)
		else args.push('-device', `ide-cd,id=${id},drive=${drive},${ideSlot(chipset, slotIndex)}${id === 'cdrom0' ? ',bootindex=0' : ''}`)
	}
	if (definition.installMedia) {
		if (arm && !windowsArm) args.push('-device', 'virtio-scsi-pci,id=scsi0')
		cdrom('cdrom0', 'cd0', media(definition.installMedia), 1, 'scsi0')
	}
	if (definition.seedMedia) {
		if (arm && !windowsArm) args.push('-device', 'virtio-scsi-pci,id=scsi1')
		cdrom('seedcd0', 'seed0', media(definition.seedMedia), 2, 'scsi1')
	}
	if (definition.bootMedia && !arm) {
		args.push('-drive', `file=${media(definition.bootMedia)},format=raw,if=none,id=fd0,readonly=on`, '-device', 'floppy,id=floppy0,drive=fd0')
	}

	// Network: user-mode (SLIRP). No root, no bridge. Reach the guest through port forwards.
	const nic = machineNetworkModel(definition)
	const nicDevice = nic === 'virtio' ? 'virtio-net-pci' : nic === 'ne2k_isa' ? 'ne2k_isa,iobase=0x300,irq=9' : nic
	args.push('-netdev', buildNetdev(definition), '-device', `${nicDevice},netdev=net0,mac=${definition.macAddress}`)

	// Display and input
	if (windowsArm) args.push('-device', 'ramfb')
	else if (arm) args.push('-device', 'virtio-gpu-pci')
	else args.push('-device', legacy ? (windows98 ? 'VGA' : 'cirrus-vga') : 'virtio-vga')
	if (legacy) args.push('-device', 'usb-mouse')
	else args.push('-device', 'qemu-xhci', '-device', 'usb-tablet', '-device', 'usb-kbd')
	if (!legacy) args.push('-device', 'virtio-rng-pci')

	// TPM (Windows 11 needs one). Only when a swtpm socket is ready.
	if (definition.tpm) {
		if (!input.tpmSocket) throw new Error('[machine-tpm-unavailable] swtpm is not installed, so this machine cannot get a TPM')
		args.push(
			'-chardev',
			`socket,id=chrtpm,path=${input.tpmSocket}`,
			'-tpmdev',
			'emulator,id=tpm0,chardev=chrtpm',
			'-device',
			arm ? 'tpm-tis-device,tpmdev=tpm0' : 'tpm-crb,tpmdev=tpm0',
		)
	}

	return {binary: qemuBinary(definition.arch), args, notes}
}

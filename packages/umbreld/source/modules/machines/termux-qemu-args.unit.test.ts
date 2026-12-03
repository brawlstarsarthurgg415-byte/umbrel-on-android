import {describe, expect, test} from 'vitest'

import type {MachineDefinition} from './domain.ts'
import {mapQmpStatus} from './qmp.ts'
import {buildNetdev, buildTermuxQemuCommand} from './termux-qemu-args.ts'

function definition(overrides: Partial<MachineDefinition> = {}): MachineDefinition {
	return {
		version: 1,
		id: 'ubuntu-1',
		name: 'Ubuntu',
		osId: 'ubuntu-server',
		osName: 'Ubuntu',
		osVersion: '24.04',
		arch: 'arm64',
		platformProfile: 'modern-arm64',
		machineType: 'virt-9.2',
		firmware: 'uefi',
		uuid: '11111111-2222-3333-4444-555555555555',
		macAddress: '52:54:00:aa:bb:cc',
		ipAddress: '10.203.0.20',
		diskSizeGb: 16,
		cores: 2,
		memoryMb: 2048,
		autostart: false,
		pinned: false,
		createdAt: 0,
		portForwards: [],
		...overrides,
	} as MachineDefinition
}

const base = {machineDirectory: '/m/ubuntu-1', runtimeDirectory: '/r/ubuntu-1', firmwareCode: '/fw/code.fd'}
const args = (d: MachineDefinition, extra: object = {}) =>
	buildTermuxQemuCommand({definition: d, acceleration: 'tcg', ...base, ...extra}).args
const has = (list: string[], ...sequence: string[]) => list.join('\u0000').includes(sequence.join('\u0000'))

describe('arm64 Linux guest (software emulation)', () => {
	const a = args(definition())
	test('uses the right binary, machine and TCG with multi-threading', () => {
		expect(buildTermuxQemuCommand({definition: definition(), acceleration: 'tcg', ...base}).binary).toBe('qemu-system-aarch64')
		expect(has(a, '-machine', 'virt-9.2,gic-version=3')).toBe(true)
		expect(has(a, '-accel', 'tcg,thread=multi')).toBe(true)
		expect(has(a, '-cpu', 'max')).toBe(true)
	})
	test('modern virtio devices, input and display without root-only parts', () => {
		expect(a).toContain('virtio-gpu-pci')
		expect(a).toContain('qemu-xhci')
		expect(a).toContain('usb-tablet')
		expect(a.some((x) => x.startsWith('virtio-blk-pci,'))).toBe(true)
		expect(a.some((x) => x.includes('virtio-net-pci,netdev=net0,mac=52:54:00:aa:bb:cc'))).toBe(true)
	})
	test('control and display sockets live in the runtime directory', () => {
		expect(a).toContain('unix:/r/ubuntu-1/display.sock')
		expect(a.some((x) => x.startsWith('unix:/r/ubuntu-1/qmp.sock'))).toBe(true)
		expect(a).toContain('-daemonize')
		expect(a).toContain('-nodefaults')
	})
	test('UEFI firmware and per-machine variables are attached as flash', () => {
		expect(a).toContain('if=pflash,unit=0,format=raw,readonly=on,file=/fw/code.fd')
		expect(a).toContain('if=pflash,unit=1,format=raw,file=/m/ubuntu-1/nvram.fd')
	})
	test('KVM, when really available, uses the host CPU and GIC', () => {
		const k = args(definition(), {acceleration: 'kvm'})
		expect(has(k, '-accel', 'kvm')).toBe(true)
		expect(has(k, '-cpu', 'host')).toBe(true)
		expect(k.some((x) => x.includes('gic-version=host'))).toBe(true)
	})
})

describe('network', () => {
	test('guest gets exactly the IP Umbrel assigned, and the gateway is the Umbrel host address', () => {
		const n = buildNetdev(definition({ipAddress: '10.203.0.42'}))
		expect(n).toContain('net=10.203.0.0/24')
		expect(n).toContain('host=10.203.0.1')
		expect(n).toContain('dhcpstart=10.203.0.42')
	})
	test('an address outside the machine network is ignored instead of breaking QEMU', () => {
		expect(buildNetdev(definition({ipAddress: '192.168.1.5'}))).toBe('user,id=net0')
		expect(buildNetdev(definition({ipAddress: '10.203.0.1'}))).toBe('user,id=net0')
	})
	test('port forwards become hostfwd rules', () => {
		const n = buildNetdev(definition({portForwards: [{protocol: 'tcp', hostPort: 2222, guestPort: 22}] as any}))
		expect(n).toContain('hostfwd=tcp::2222-:22')
	})
	test('Android cannot bind ports below 1024: refused with a clear message, not a QEMU crash', () => {
		expect(() => buildNetdev(definition({portForwards: [{protocol: 'tcp', hostPort: 80, guestPort: 80}] as any}))).toThrow(
			/machine-port-forward-privileged/,
		)
	})
})

describe('machine type fallback', () => {
	test('a pinned machine version unknown to this QEMU falls back to the alias and says so', () => {
		const cmd = buildTermuxQemuCommand({
			definition: definition({arch: 'amd64', platformProfile: 'modern-x86', machineType: 'pc-q35-9.2', firmware: 'bios'}),
			acceleration: 'tcg',
			knownMachineTypes: ['q35', 'pc-q35-8.2'],
			...base,
		})
		expect(has(cmd.args, '-machine', 'q35')).toBe(true)
		expect(cmd.notes.join(' ')).toMatch(/pc-q35-9.2/)
		expect(cmd.binary).toBe('qemu-system-x86_64')
	})
})

describe('install media and ejecting', () => {
	test('arm64: virtio-scsi CD-ROM with a stable id so QMP can eject it', () => {
		const a = args(definition({installMedia: 'install.iso'}))
		expect(a).toContain('virtio-scsi-pci,id=scsi0')
		expect(a.some((x) => x.startsWith('scsi-cd,id=cdrom0,drive=cd0,bus=scsi0.0'))).toBe(true)
		expect(a.some((x) => x.startsWith('file=/m/ubuntu-1/install.iso,') && x.includes('media=cdrom'))).toBe(true)
	})
	test('x86 q35: CD-ROM on its own AHCI port', () => {
		const a = args(definition({arch: 'amd64', platformProfile: 'modern-x86', machineType: 'q35', firmware: 'bios', installMedia: 'i.iso'}))
		expect(a.some((x) => x.startsWith('ide-cd,id=cdrom0,drive=cd0,bus=ide.1'))).toBe(true)
	})
})

describe('Windows 11 on ARM', () => {
	const win = definition({osId: 'windows-11', installMedia: 'win.iso', tpm: true, secureBoot: true})
	test('uses ramfb and USB storage (inbox drivers only) and a TPM when one is available', () => {
		const a = args(win, {tpmSocket: '/r/ubuntu-1/swtpm.sock'})
		expect(a).toContain('ramfb')
		expect(a.some((x) => x.startsWith('usb-storage,id=cdrom0,drive=cd0'))).toBe(true)
		expect(a).toContain('tpm-tis-device,tpmdev=tpm0')
		expect(a).not.toContain('virtio-gpu-pci')
	})
	test('without swtpm it refuses instead of silently starting without the TPM Windows 11 requires', () => {
		expect(() => args(win)).toThrow(/machine-tpm-unavailable/)
	})
})

describe('legacy x86 guests', () => {
	test('Windows 98: plain VGA, ISA NE2000 NIC, IDE disk, no virtio', () => {
		const a = args(
			definition({arch: 'amd64', platformProfile: 'windows-98-x86', machineType: 'pc-i440fx-9.2', firmware: 'bios', diskBus: undefined}),
			{knownMachineTypes: ['pc-i440fx-9.2']},
		)
		expect(a).toContain('VGA')
		expect(a.some((x) => x.startsWith('ne2k_isa,'))).toBe(true)
		expect(a.some((x) => x.startsWith('ide-hd,'))).toBe(true)
		expect(a.some((x) => x.includes('virtio'))).toBe(false)
	})
})

test('missing UEFI firmware is a clear error', () => {
	expect(() => buildTermuxQemuCommand({definition: definition(), acceleration: 'tcg', ...base, firmwareCode: undefined})).toThrow(
		/machine-firmware-missing/,
	)
})

describe('QMP state mapping', () => {
	test.each([
		['running', 'running'],
		['paused', 'paused'],
		['prelaunch', 'paused'],
		['suspended', 'suspended'],
		['shutdown', 'stopped'],
		['guest-panicked', 'stopped'],
	])('%s -> %s', (qmp, ui) => expect(mapQmpStatus(qmp)).toBe(ui))
})

import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import nodePath from 'node:path'
import {afterAll, beforeAll, describe, expect, test} from 'vitest'

import type {MachineDefinition} from './domain.ts'
import TermuxQemu from './termux-qemu.ts'

// Drives REAL QEMU processes. Skipped when QEMU is not installed.
// This proves the control logic on the CI/Linux host; it says nothing about speed or limits on a phone.
const has = (command: string) => {
	try {
		execFileSync(command, ['--version'], {stdio: 'ignore'})
		return true
	} catch {
		return false
	}
}
const haveImg = has('qemu-img')
const haveArm = has('qemu-system-aarch64')
const haveX86 = has('qemu-system-x86_64')

const logger: any = {log() {}, error() {}, verbose() {}, warn() {}, createChildLogger: () => logger}
const root = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'utq-'))
process.env.UMBREL_MACHINES_RUNTIME_DIR = nodePath.join(root, 'rt')
const backend = new TermuxQemu({logger, port: 3001, dataDirectory: root} as any)

function definition(id: string, overrides: Partial<MachineDefinition> = {}): MachineDefinition {
	return {
		version: 1,
		id,
		name: id,
		osId: 'test',
		osName: 'Test',
		osVersion: '1',
		arch: 'arm64',
		platformProfile: 'modern-arm64',
		machineType: 'virt-9.2',
		firmware: 'uefi',
		uuid: crypto.randomUUID(),
		macAddress: '52:54:00:12:34:56',
		ipAddress: '10.203.0.30',
		diskSizeGb: 1,
		cores: 2,
		memoryMb: 512,
		autostart: false,
		pinned: false,
		createdAt: 0,
		portForwards: [],
		...overrides,
	} as MachineDefinition
}

function machineDirectory(id: string) {
	const directory = nodePath.join(root, 'machines', id)
	fs.mkdirSync(directory, {recursive: true})
	execFileSync('qemu-img', ['create', '-f', 'qcow2', nodePath.join(directory, 'disk.qcow2'), '1G'], {stdio: 'ignore'})
	return directory
}

async function until(condition: () => boolean | Promise<boolean>, ms: number, what: string) {
	const end = Date.now() + ms
	while (Date.now() < end) {
		if (await condition()) return
		await new Promise((resolve) => setTimeout(resolve, 250))
	}
	throw new Error(`timed out waiting for ${what}`)
}

async function rfbBanner(socketPath: string) {
	return await new Promise<string>((resolve, reject) => {
		const socket = net.createConnection(socketPath)
		socket.once('data', (data) => {
			socket.destroy()
			resolve(data.toString('latin1'))
		})
		socket.once('error', reject)
		setTimeout(() => reject(new Error('no RFB banner')), 5_000)
	})
}

const started: string[] = []
beforeAll(async () => {
	if (haveImg && (haveArm || haveX86)) await backend.probe()
})
afterAll(async () => {
	for (const id of started) await backend.cleanupRuntime(id).catch(() => {})
	fs.rmSync(root, {recursive: true, force: true})
})

describe.skipIf(!haveImg || !haveArm)('arm64 guest under software emulation', () => {
	const id = 'arm-uefi'
	let directory = ''
	const def = definition(id)

	test('probe reports what is really available, without claiming KVM', () => {
		expect(backend.available).toBe(true)
		expect(backend.capabilities.guestArchitectures.arm64.found).toBe(true)
		expect(backend.capabilities.guestArchitectures.arm64.uefiFirmware).toBe(true)
		expect(backend.capabilities.tcg).toBe(true)
		expect(backend.kvmAvailable).toBe(fs.existsSync('/dev/kvm') && (() => { try { fs.closeSync(fs.openSync('/dev/kvm', 'r+')); return true } catch { return false } })())
	})

	test('starts, shows the UEFI firmware on the serial console and serves the screen over VNC', async () => {
		directory = machineDirectory(id)
		await backend.initializeNvram(def, directory)
		expect(fs.statSync(nodePath.join(directory, 'nvram.fd')).size).toBe(64 * 1024 * 1024)
		started.push(id)
		const {acceleration} = await backend.start(def, directory, '')
		expect(acceleration).toBe(backend.kvmAvailable ? 'kvm' : 'tcg')
		expect(await backend.state(id)).toBe('running')
		expect(await rfbBanner(backend.displaySocket(id))).toMatch(/^RFB 003\.\d{3}/)
		const serial = nodePath.join(backend.runtimeDirectory(id), 'serial.log')
		await until(() => fs.existsSync(serial) && /UEFI|BdsDxe|Shell>/.test(fs.readFileSync(serial, 'latin1')), 120_000, 'UEFI output')
	})

	test('refuses to start a machine that is already running', async () => {
		await expect(backend.start(def, directory, '')).rejects.toThrow(/machine-not-stopped/)
	})

	test('pause, resume and reset', async () => {
		await backend.pause(id)
		expect(await backend.state(id)).toBe('paused')
		await backend.resume(id)
		expect(await backend.state(id)).toBe('running')
		await backend.restart(id)
		expect(await backend.state(id)).toBe('running')
	})

	test('reports real CPU time and memory of the QEMU process', async () => {
		const stats = (await backend.resourceStats()).find((entry) => entry.id === id)
		expect(stats).toBeDefined()
		expect(stats!.memoryBytes).toBeGreaterThan(10 * 1024 * 1024)
		expect(stats!.cpuTimeNs).toBeGreaterThan(0)
	})

	test('grows the disk while the machine is running', async () => {
		await backend.resizeDisk(def, nodePath.join(directory, 'disk.qcow2'), 2)
		const info = JSON.parse(execFileSync('qemu-img', ['info', '-U', '--output=json', nodePath.join(directory, 'disk.qcow2')]).toString())
		expect(info['virtual-size']).toBe(2 * 1024 ** 3)
	})

	test('a guest that ignores the power button times out clearly, then force stop works and cleans up', async () => {
		let outcome = 'stopped'
		try {
			await backend.stop(id, {timeout: 2_000})
		} catch (error) {
			outcome = (error as Error).message
		}
		expect(outcome === 'stopped' || /machine-shutdown-timeout/.test(outcome)).toBe(true)
		await backend.stop(id, {force: true})
		expect(await backend.state(id)).toBe('stopped')
		expect(fs.existsSync(backend.runtimeDirectory(id))).toBe(false)
		expect((await backend.resourceStats()).some((entry) => entry.id === id)).toBe(false)
	})

	test('install media can be ejected from a running machine', async () => {
		const mid = 'arm-media'
		const dir = machineDirectory(mid)
		fs.writeFileSync(nodePath.join(dir, 'install.iso'), Buffer.alloc(1024 * 1024))
		const d = definition(mid, {installMedia: 'install.iso'})
		await backend.initializeNvram(d, dir)
		started.push(mid)
		await backend.start(d, dir, '')
		await backend.ejectInstallMedia(d)
		expect(await backend.state(mid)).toBe('running')
		await backend.stop(mid, {force: true})
	})

	test('a port below 1024 is refused before QEMU is launched', async () => {
		const pid = 'arm-priv'
		const dir = machineDirectory(pid)
		const d = definition(pid, {portForwards: [{protocol: 'tcp', hostPort: 80, guestPort: 80}] as any})
		await backend.initializeNvram(d, dir)
		await expect(backend.start(d, dir, '')).rejects.toThrow(/machine-port-forward-privileged/)
		expect(await backend.state(pid)).toBe('stopped')
	})

	test('a QEMU start failure becomes a clear error and leaves nothing behind', async () => {
		const bid = 'arm-broken'
		const dir = machineDirectory(bid)
		fs.writeFileSync(nodePath.join(dir, 'disk.qcow2'), 'not a disk image')
		const d = definition(bid)
		await backend.initializeNvram(d, dir)
		await expect(backend.start(d, dir, '')).rejects.toThrow(/machine-start-failed/)
		expect(await backend.state(bid)).toBe('stopped')
		expect(fs.existsSync(backend.runtimeDirectory(bid))).toBe(false)
	})

	test('a long machine id still gets a socket path that fits the unix limit', () => {
		const longId = 'a-very-long-machine-name-with-many-characters-1234567890-abcdef'
		expect(backend.displaySocket(longId).length).toBeLessThan(100)
	})
})

describe.skipIf(!haveImg || !haveX86)('x86_64 guest', () => {
	const id = 'x86-ovmf'
	const def = definition(id, {arch: 'amd64', platformProfile: 'modern-x86', machineType: 'pc-q35-99.9', firmware: 'uefi'})

	test('falls back to the q35 alias when the pinned machine version is unknown, then boots with OVMF', async () => {
		const dir = machineDirectory(id)
		await backend.initializeNvram(def, dir)
		started.push(id)
		await backend.start(def, dir, '')
		expect(await backend.state(id)).toBe('running')
		expect(await rfbBanner(backend.displaySocket(id))).toMatch(/^RFB 003/)
		await backend.stop(id, {force: true})
	})

	test.skipIf(!has('swtpm'))('starts with a TPM (needed by Windows 11) when swtpm is installed', async () => {
		const tid = 'x86-tpm'
		const d = definition(tid, {arch: 'amd64', platformProfile: 'modern-x86', machineType: 'q35', firmware: 'uefi', tpm: true})
		const dir = machineDirectory(tid)
		await backend.initializeNvram(d, dir)
		started.push(tid)
		await backend.start(d, dir, '')
		expect(await backend.state(tid)).toBe('running')
		await backend.stop(tid, {force: true})
	})
})

describe('what cannot work without root says so', () => {
	test.each(['attachUsbDevice', 'detachUsbDevice', 'joinLan', 'pivotToBackupOverlay', 'commitBackupOverlay'] as const)('%s', async (method) => {
		await expect((backend as any)[method]()).rejects.toThrow(/machine-(usb|bridged|live-backup)-unavailable/)
	})
})

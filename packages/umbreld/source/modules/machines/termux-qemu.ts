import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import nodeOs from 'node:os'
import nodePath from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {execa} from 'execa'
import fse from 'fs-extra'
import PQueue from 'p-queue'

import type Umbreld from '../../index.ts'
import {resolveAcceleration, type MachineArchitecture, type MachineDefinition} from './domain.ts'
import Libvirt, {type DomainResourceStats, type DomainState} from './libvirt.ts'
import {mapQmpStatus, qmp} from './qmp.ts'
import {buildTermuxQemuCommand, qemuBinary} from './termux-qemu-args.ts'
import type {UsbAddress} from './usb-devices.ts'

// Machines on Android/Termux: QEMU is started directly (no libvirtd, no root).
// Disk helpers (qemu-img) are inherited from Libvirt. What this class replaces is everything
// that needed virsh, mount, chown, bridges or nftables.
//
// Honest limits, all reported to the UI/logs instead of faked:
//  - No KVM for apps: guests run under software emulation (TCG). That is slow.
//  - User-mode networking: guest reaches the internet; the phone reaches the guest through port forwards.
//  - No USB passthrough, no bridged LAN, no live backups, no host audio.

const SOCKET_PATH_LIMIT = 100 // sun_path is 108 bytes; stay clear of it
const FIRMWARE_PFLASH_BYTES = 64 * 1024 * 1024
const CLOCK_TICKS_PER_SECOND = 100

const unavailable = (code: string, message: string) => new Error(`[${code}] ${message}`)

export type TermuxQemuCapabilities = {
	available: boolean
	kvm: boolean
	tcg: boolean
	swtpm: boolean
	guestArchitectures: Record<string, {binary: string; found: boolean; uefiFirmware: boolean; machineTypes: number}>
	problems: string[]
}

function processAlive(pid: number) {
	try {
		process.kill(pid, 0)
		return true
	} catch {
		return false
	}
}

async function commandExists(command: string) {
	try {
		await execa(command, ['--version'], {timeout: 10_000})
		return true
	} catch (error: any) {
		return error?.code !== 'ENOENT' && !!error?.exitCode // exists but dislikes --version
	}
}

export default class TermuxQemu extends Libvirt {
	#root: string
	#queues = new Map<string, PQueue>()
	#machineTypes = new Map<string, string[]>()
	capabilities: TermuxQemuCapabilities = {
		available: false,
		kvm: false,
		tcg: false,
		swtpm: false,
		guestArchitectures: {},
		problems: [],
	}

	constructor(umbreld: Umbreld) {
		super(umbreld)
		this.logger = umbreld.logger.createChildLogger('termux-qemu')
		this.#root = process.env.UMBREL_MACHINES_RUNTIME_DIR || nodePath.join(nodeOs.tmpdir(), 'umbrel-machines')
	}

	// ---------------------------------------------------------------- paths
	// Unix socket paths are capped near 108 bytes and Termux paths are long, so long ids are shortened.
	#short(id: string) {
		return id.length <= 24 ? id : `${id.slice(0, 15)}-${crypto.createHash('sha1').update(id).digest('hex').slice(0, 8)}`
	}

	runtimeDirectory(id: string) {
		const directory = nodePath.join(this.#root, this.#short(id))
		if (nodePath.join(directory, 'display.sock').length > SOCKET_PATH_LIMIT) {
			throw unavailable('machine-runtime-path-too-long', `runtime path is too long for a unix socket: ${directory}`)
		}
		return directory
	}

	storageDirectory(id: string) {
		return this.runtimeDirectory(id)
	}

	displaySocket(id: string) {
		return nodePath.join(this.runtimeDirectory(id), 'display.sock')
	}

	#qmpSocket(id: string) {
		return nodePath.join(this.runtimeDirectory(id), 'qmp.sock')
	}

	#firmwareCache() {
		return nodePath.join(this.#root, '.firmware')
	}

	// ---------------------------------------------------------------- probe
	async probe() {
		const problems: string[] = []
		const kvm = await fsp
			.open('/dev/kvm', 'r+')
			.then(async (handle) => {
				await handle.close()
				return true
			})
			.catch(() => false)
		const imgOk = await commandExists('qemu-img')
		if (!imgOk) problems.push('qemu-img not found (pkg install qemu-utils)')

		const guestArchitectures: TermuxQemuCapabilities['guestArchitectures'] = {}
		let tcg = false
		for (const arch of ['arm64', 'amd64'] as MachineArchitecture[]) {
			const binary = qemuBinary(arch)
			const found = await commandExists(binary)
			let machineTypes: string[] = []
			if (found) {
				const [machines, accels] = await Promise.all([
					execa(binary, ['-machine', 'help'], {timeout: 15_000, reject: false}),
					execa(binary, ['-accel', 'help'], {timeout: 15_000, reject: false}),
				])
				machineTypes = machines.stdout
					.split('\n')
					.map((line) => line.trim().split(/\s+/)[0]!)
					.filter((name) => name && name !== 'Supported')
				if (/\btcg\b/.test(accels.stdout)) tcg = true
			} else {
				problems.push(`${binary} not found (pkg install ${arch === 'arm64' ? 'qemu-system-aarch64-headless' : 'qemu-system-x86-64-headless'})`)
			}
			this.#machineTypes.set(arch, machineTypes)
			const uefiFirmware = found ? await this.firmware(arch, false).then(() => true, () => false) : false
			if (found && !uefiFirmware) problems.push(`no UEFI firmware found for ${arch} guests (set UMBREL_MACHINES_FIRMWARE_DIR)`)
			guestArchitectures[arch] = {binary, found, uefiFirmware, machineTypes: machineTypes.length}
		}
		const swtpm = await commandExists('swtpm')
		const anyGuest = Object.values(guestArchitectures).some((entry) => entry.found)

		this.kvmAvailable = kvm
		this.available = imgOk && anyGuest && (tcg || kvm)
		this.capabilities = {available: this.available, kvm, tcg, swtpm, guestArchitectures, problems}
		for (const problem of problems) this.logger.log(`Machines (termux-qemu): ${problem}`)
		this.logger.log(
			`Machines (termux-qemu): ${this.available ? 'available' : 'UNAVAILABLE'}, ${kvm ? 'KVM' : 'software emulation (TCG)'}, TPM ${swtpm ? 'yes' : 'no'}`,
		)
		return {available: this.available, kvmAvailable: this.kvmAvailable}
	}

	// ------------------------------------------------------------- firmware
	async firmware(arch: MachineArchitecture, secureBoot = false) {
		const dirs = [
			process.env.UMBREL_MACHINES_FIRMWARE_DIR,
			process.env.PREFIX && nodePath.join(process.env.PREFIX, 'share/qemu'),
			process.env.PREFIX && nodePath.join(process.env.PREFIX, 'share/edk2'),
			'/usr/share/qemu',
			'/usr/share/qemu-efi-aarch64',
			'/usr/share/AAVMF',
			'/usr/share/OVMF',
			'/usr/share/edk2/ovmf',
			'/usr/share/edk2/aarch64',
		].filter(Boolean) as string[]
		const names =
			arch === 'arm64'
				? {code: ['edk2-aarch64-code.fd', 'AAVMF_CODE.fd', 'QEMU_EFI.fd'], vars: ['edk2-arm-vars.fd', 'AAVMF_VARS.fd']}
				: secureBoot
					? {code: ['OVMF_CODE.secboot.fd', 'OVMF_CODE_4M.secboot.fd', 'edk2-x86_64-secure-code.fd'], vars: ['OVMF_VARS.ms.fd', 'OVMF_VARS_4M.ms.fd']}
					: {code: ['OVMF_CODE.fd', 'OVMF_CODE_4M.fd', 'edk2-x86_64-code.fd'], vars: ['OVMF_VARS.fd', 'OVMF_VARS_4M.fd', 'edk2-i386-vars.fd']}
		const find = async (candidates: string[]) => {
			for (const dir of dirs)
				for (const name of candidates) {
					const path = nodePath.join(dir, name)
					if (await fse.pathExists(path)) return path
				}
			return ''
		}
		const code = await find(names.code)
		if (!code) {
			throw unavailable(
				'machine-firmware-missing',
				`UEFI firmware for ${arch}${secureBoot ? ' with Secure Boot' : ''} not found. Looked for ${names.code.join(', ')} in ${dirs.join(', ')}. Set UMBREL_MACHINES_FIRMWARE_DIR.`,
			)
		}
		return {code, vars: await find(names.vars)} // vars is '' when the distribution ships no template
	}

	// ARM pflash needs both flash images to be exactly 64 MiB. Distribution builds are often smaller.
	async #pflashCode(arch: MachineArchitecture, secureBoot: boolean) {
		const {code} = await this.firmware(arch, secureBoot)
		if (arch !== 'arm64') return code
		const size = (await fsp.stat(code)).size
		if (size >= FIRMWARE_PFLASH_BYTES) return code
		const padded = nodePath.join(this.#firmwareCache(), `${nodePath.basename(code)}.64m`)
		if (!(await fse.pathExists(padded)) || (await fsp.stat(padded)).mtimeMs < (await fsp.stat(code)).mtimeMs) {
			await fse.ensureDir(this.#firmwareCache())
			await fsp.copyFile(code, padded)
			await fsp.truncate(padded, FIRMWARE_PFLASH_BYTES)
		}
		return padded
	}

	async initializeNvram(definition: MachineDefinition, machineDirectory: string, signal?: AbortSignal) {
		if (signal?.aborted) throw signal.reason
		if (definition.firmware !== 'uefi') return
		const target = nodePath.join(machineDirectory, 'nvram.fd')
		if (await fse.pathExists(target)) return
		const {vars} = await this.firmware(definition.arch, definition.secureBoot)
		if (vars && definition.arch !== 'arm64') {
			await fsp.copyFile(vars, target)
		} else if (vars) {
			await fsp.copyFile(vars, target)
			await fsp.truncate(target, FIRMWARE_PFLASH_BYTES)
		} else {
			// No vars template shipped: an all-zero 64 MiB flash is a valid empty variable store for ARM.
			const handle = await fsp.open(target, 'w')
			await handle.truncate(FIRMWARE_PFLASH_BYTES)
			await handle.close()
		}
		await fsp.chmod(target, 0o600)
	}

	// ------------------------------------------------------------ lifecycle
	#queue(id: string) {
		let queue = this.#queues.get(id)
		if (!queue) {
			queue = new PQueue({concurrency: 1})
			this.#queues.set(id, queue)
		}
		return queue
	}

	async #command<T = unknown>(id: string, command: string, args?: Record<string, unknown>, timeoutMs = 5_000) {
		return await this.#queue(id).add(() => qmp<T>(this.#qmpSocket(id), command, args, timeoutMs)) as T
	}

	async #readPid(id: string, file = 'qemu.pid') {
		const text = await fsp.readFile(nodePath.join(this.runtimeDirectory(id), file), 'utf8').catch(() => '')
		const pid = Number.parseInt(text.trim(), 10)
		return Number.isInteger(pid) && pid > 0 ? pid : undefined
	}

	// Guards against PID reuse: the process must really be this machine's QEMU.
	async #livePid(id: string) {
		const pid = await this.#readPid(id)
		if (!pid || !processAlive(pid)) return undefined
		const cmdline = await fsp.readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => undefined)
		if (cmdline !== undefined && !cmdline.includes(`umbrel-machine-${id}`)) return undefined
		return pid
	}

	async state(id: string): Promise<DomainState> {
		if (!(await this.#livePid(id))) return 'stopped'
		try {
			const {status} = await this.#command<{status: string}>(id, 'query-status')
			return mapQmpStatus(status)
		} catch (error) {
			throw unavailable('machine-state-unavailable', `QEMU for ${id} is running but not answering: ${(error as Error).message}`)
		}
	}

	async start(
		definition: MachineDefinition,
		machineDirectory: string,
		diskPath: string,
		_usbDevices: UsbAddress[] = [],
		{joinLan = false}: {joinLan?: boolean} = {},
	) {
		if (!this.available) throw unavailable('virtualization-unavailable', this.capabilities.problems.join('; ') || 'QEMU is not available')
		if (joinLan) throw unavailable('machine-bridged-unavailable', 'Bridged LAN needs root. Use NAT with port forwards on Android.')
		if (_usbDevices.length) throw unavailable('machine-usb-unavailable', 'USB passthrough is not available without root on Android.')
		if ((await this.state(definition.id)) !== 'stopped') throw unavailable('machine-not-stopped', `${definition.id} is already running`)

		const acceleration = resolveAcceleration(definition.arch, this.kvmAvailable)
		await this.cleanupRuntime(definition.id)
		const runtimeDirectory = this.runtimeDirectory(definition.id)
		await fse.ensureDir(runtimeDirectory, {mode: 0o700})

		let tpmSocket: string | undefined
		if (definition.tpm) tpmSocket = await this.#startSwtpm(definition, machineDirectory, runtimeDirectory)
		if (definition.firmware === 'uefi' && !(await fse.pathExists(nodePath.join(machineDirectory, 'nvram.fd')))) {
			await this.initializeNvram(definition, machineDirectory)
		}

		const {binary, args, notes} = buildTermuxQemuCommand({
			definition,
			machineDirectory,
			runtimeDirectory,
			diskPath: definition.diskPath ? diskPath : undefined,
			acceleration,
			firmwareCode: definition.firmware === 'uefi' ? await this.#pflashCode(definition.arch, !!definition.secureBoot) : undefined,
			tpmSocket,
			knownMachineTypes: this.#machineTypes.get(definition.arch),
		})
		for (const note of notes) this.logger.log(`Machine ${definition.id}: ${note}`)
		await fsp.writeFile(nodePath.join(runtimeDirectory, 'machine-id'), definition.id, {mode: 0o600})

		try {
			await execa(binary, args, {timeout: 60_000})
		} catch (error: any) {
			await this.cleanupRuntime(definition.id)
			throw unavailable('machine-start-failed', String(error?.stderr || error?.shortMessage || error?.message).trim().split('\n').slice(-3).join(' | '))
		}
		try {
			await this.#waitForQmp(definition.id)
		} catch (error) {
			await this.cleanupRuntime(definition.id)
			throw error
		}
		this.logger.log(`Machine ${definition.id} started (${acceleration === 'kvm' ? 'KVM' : 'software emulation, slow'})`)
		return {acceleration}
	}

	async #waitForQmp(id: string) {
		const deadline = Date.now() + 20_000
		let last: unknown
		while (Date.now() < deadline) {
			try {
				await this.#command(id, 'query-status', undefined, 2_000)
				return
			} catch (error) {
				last = error
				await sleep(150)
			}
		}
		throw unavailable('machine-start-failed', `QEMU did not become controllable: ${(last as Error)?.message}`)
	}

	async #startSwtpm(definition: MachineDefinition, machineDirectory: string, runtimeDirectory: string) {
		if (!this.capabilities.swtpm) throw unavailable('machine-tpm-unavailable', 'swtpm is not installed, so this machine cannot get a TPM (needed by Windows 11)')
		const state = nodePath.join(machineDirectory, 'tpm')
		await fse.ensureDir(state, {mode: 0o700})
		const socket = nodePath.join(runtimeDirectory, 'swtpm.sock')
		await execa(
			'swtpm',
			['socket', '--tpm2', '--tpmstate', `dir=${state}`, '--ctrl', `type=unixio,path=${socket}`, '--pid', `file=${nodePath.join(runtimeDirectory, 'swtpm.pid')}`, '--daemon'],
			{timeout: 20_000},
		)
		return socket
	}

	async stop(id: string, {force = false, timeout = 30_000}: {force?: boolean; timeout?: number} = {}) {
		const pid = await this.#livePid(id)
		if (!pid) {
			await this.cleanupRuntime(id)
			return
		}
		if (force) {
			await this.#command(id, 'quit').catch(() => undefined)
		} else {
			await this.#command(id, 'system_powerdown')
		}
		const deadline = Date.now() + (force ? 10_000 : timeout)
		while (Date.now() < deadline) {
			if (!processAlive(pid)) break
			await sleep(200)
		}
		if (processAlive(pid)) {
			if (!force) throw unavailable('machine-shutdown-timeout', `${id} did not shut down within ${Math.round(timeout / 1000)}s`)
			process.kill(pid, 'SIGKILL')
			await sleep(200)
		}
		await this.cleanupRuntime(id)
	}

	async cleanupRuntime(id: string) {
		const directory = this.runtimeDirectory(id)
		const pid = await this.#readPid(id)
		if (pid && processAlive(pid)) {
			const cmdline = await fsp.readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')
			if (cmdline.includes(`umbrel-machine-${id}`)) process.kill(pid, 'SIGKILL')
		}
		const tpmPid = await this.#readPid(id, 'swtpm.pid')
		if (tpmPid && processAlive(tpmPid)) process.kill(tpmPid, 'SIGTERM')
		await fse.remove(directory)
		this.#queues.delete(id)
	}

	async pause(id: string) {
		await this.#command(id, 'stop')
	}

	async resume(id: string) {
		await this.#command(id, 'cont')
	}

	async restart(id: string) {
		await this.#command(id, 'system_reset')
	}

	async ejectInstallMedia(definition: MachineDefinition) {
		if ((await this.state(definition.id)) === 'stopped') return
		for (const device of ['cdrom0', 'seedcd0']) {
			await this.#command(definition.id, 'eject', {id: device, force: true}).catch((error: Error) => {
				if (!/not found|no device|does not have a removable/i.test(error.message)) throw error
			})
		}
	}

	async resizeDisk(definition: MachineDefinition, disk: string, sizeGb: number) {
		const bytes = sizeGb * 1024 ** 3
		if ((await this.state(definition.id)) === 'stopped') {
			await execa('qemu-img', ['resize', '-f', 'qcow2', disk, String(bytes)], {timeout: 120_000})
			return
		}
		await this.#command(definition.id, 'block_resize', {'node-name': 'disk0node', size: bytes})
	}

	// ----------------------------------------------------------- statistics
	async resourceStats(): Promise<DomainResourceStats[]> {
		const entries = await fsp.readdir(this.#root).catch(() => [] as string[])
		const stats: DomainResourceStats[] = []
		for (const entry of entries) {
			if (entry.startsWith('.')) continue
			const id = await fsp.readFile(nodePath.join(this.#root, entry, 'machine-id'), 'utf8').catch(() => '')
			if (!id) continue
			const pid = await this.#livePid(id)
			if (!pid) continue
			const [stat, status] = await Promise.all([
				fsp.readFile(`/proc/${pid}/stat`, 'utf8').catch(() => ''),
				fsp.readFile(`/proc/${pid}/status`, 'utf8').catch(() => ''),
			])
			const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
			const ticks = Number(fields[11]) + Number(fields[12]) // utime + stime
			const rssKb = Number(/^VmRSS:\s+(\d+)/m.exec(status)?.[1])
			if (!Number.isFinite(ticks) || !Number.isFinite(rssKb)) continue
			stats.push({id, cpuTimeNs: Math.round((ticks / CLOCK_TICKS_PER_SECOND) * 1e9), memoryBytes: rssKb * 1024})
		}
		return stats
	}

	// ----------------------------------------------- not possible without root
	async reconcileNetwork() {}
	async reconcileFirewall() {}
	async ensureFirewall() {}
	async cleanupNetwork() {}
	async leasedIpAddresses() {
		return new Map<string, string>() as any
	}
	async attachedUsbDevices() {
		return [] as any
	}
	async clipboardAgentConnected() {
		return false
	}
	async audioCaptureSource() {
		return undefined as any
	}
	async attachUsbDevice(): Promise<never> {
		throw unavailable('machine-usb-unavailable', 'USB passthrough is not available without root on Android.')
	}
	async detachUsbDevice(): Promise<never> {
		throw unavailable('machine-usb-unavailable', 'USB passthrough is not available without root on Android.')
	}
	async joinLan(): Promise<never> {
		throw unavailable('machine-bridged-unavailable', 'Bridged LAN needs root. Use NAT with port forwards on Android.')
	}
	async pivotToBackupOverlay(): Promise<never> {
		throw unavailable('machine-live-backup-unavailable', 'Backing up a running machine needs root on Android. Stop the machine first.')
	}
	async commitBackupOverlay(): Promise<never> {
		throw unavailable('machine-live-backup-unavailable', 'Backing up a running machine needs root on Android. Stop the machine first.')
	}
}

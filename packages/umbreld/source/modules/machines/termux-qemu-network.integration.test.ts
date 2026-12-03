import {spawn} from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import nodePath from 'node:path'
import {describe, expect, test} from 'vitest'

import type {MachineDefinition} from './domain.ts'
import {buildNetdev} from './termux-qemu-args.ts'

// Boots a REAL Linux kernel inside QEMU using the exact network arguments TermuxQemu generates, to prove:
//  1. the guest receives the IP Umbrel assigned (DHCP from QEMU's user network),
//  2. its default gateway is MACHINE_GUEST_HOST_ADDRESS (10.203.0.1),
//  3. the guest can reach a service on the HOST's loopback through that address (Umbrel's guest API path),
//  4. the host can reach a service inside the guest through a port forward.
// Needs a kernel + initramfs: set UMBREL_TEST_KERNEL and UMBREL_TEST_INITRD (see scripts/make-test-initramfs.sh).
const kernel = process.env.UMBREL_TEST_KERNEL
const initrd = process.env.UMBREL_TEST_INITRD
const ready = !!kernel && !!initrd && fs.existsSync(kernel) && fs.existsSync(initrd)

async function until(condition: () => boolean, ms: number, what: string) {
	const end = Date.now() + ms
	while (Date.now() < end) {
		if (condition()) return
		await new Promise((resolve) => setTimeout(resolve, 300))
	}
	throw new Error(`timed out waiting for ${what}`)
}

const get = (url: string) =>
	new Promise<string>((resolve, reject) => {
		http.get(url, (response) => {
			let body = ''
			response.on('data', (chunk) => (body += chunk))
			response.on('end', () => resolve(body.trim()))
		}).on('error', reject)
	})

describe.skipIf(!ready)('guest networking with a real Linux kernel', () => {
	test('IP assignment, host reachability through 10.203.0.1 and port forwarding', async () => {
		const hostApiPort = 3411
		const hostPort = 18080
		const server = http.createServer((_request, response) => response.end('hello-from-host'))
		await new Promise<void>((resolve) => server.listen(hostApiPort, '127.0.0.1', resolve))

		const serial = nodePath.join(fs.mkdtempSync(nodePath.join(os.tmpdir(), 'utn-')), 'serial.log')
		const definition = {
			ipAddress: '10.203.0.30',
			portForwards: [{protocol: 'tcp', hostPort, guestPort: 8080}],
		} as MachineDefinition
		const qemu = spawn(
			'qemu-system-x86_64',
			[
				'-machine', 'q35', '-accel', 'tcg', '-cpu', 'max', '-m', '256', '-nodefaults', '-display', 'none',
				'-serial', `file:${serial}`,
				'-kernel', kernel!, '-initrd', initrd!,
				'-append', `console=ttyS0 quiet hostport=${hostApiPort}`,
				'-netdev', buildNetdev(definition),
				'-device', 'e1000,netdev=net0,mac=52:54:00:12:34:56',
			],
			{stdio: 'ignore'},
		)
		try {
			await until(() => fs.existsSync(serial) && fs.readFileSync(serial, 'latin1').includes('GUEST-READY'), 90_000, 'guest to finish booting')
			const log = fs.readFileSync(serial, 'latin1')
			expect(log).toContain('GUEST-IP: 10.203.0.30/24')
			expect(log).toContain('GUEST-GW: 10.203.0.1')
			expect(log).toContain('GUEST-FETCHED: hello-from-host')
			expect(await get(`http://127.0.0.1:${hostPort}/`)).toBe('guest-http-ok')
		} finally {
			qemu.kill('SIGKILL')
			server.close()
		}
	})
})

import net from 'node:net'

// Minimal one-shot QMP client (QEMU Machine Protocol over a unix socket).
// Each call connects, negotiates capabilities, runs ONE command and closes, so
// no connection lingers and QEMU's single-client QMP socket is free again.
// Callers must serialize calls per socket (TermuxQemu does).
export async function qmp<T = unknown>(
	socketPath: string,
	command: string,
	args?: Record<string, unknown>,
	timeoutMs = 5_000,
): Promise<T> {
	return await new Promise<T>((resolve, reject) => {
		const socket = net.createConnection(socketPath)
		let buffer = ''
		let stage: 'greeting' | 'capabilities' | 'command' = 'greeting'
		let finished = false

		const finish = (error?: Error, value?: T) => {
			if (finished) return
			finished = true
			clearTimeout(timer)
			socket.destroy()
			if (error) reject(error)
			else resolve(value as T)
		}
		const timer = setTimeout(() => finish(new Error(`[qmp-timeout] ${command}`)), timeoutMs)
		const send = (message: object) => socket.write(JSON.stringify(message) + '\r\n')

		socket.on('error', (error) => finish(new Error(`[qmp-unavailable] ${error.message}`)))
		socket.on('close', () => finish(new Error(`[qmp-closed] ${command}`)))
		socket.on('data', (chunk) => {
			buffer += chunk.toString('utf8')
			let newline: number
			while ((newline = buffer.indexOf('\n')) >= 0) {
				const line = buffer.slice(0, newline).trim()
				buffer = buffer.slice(newline + 1)
				if (!line) continue
				let message: any
				try {
					message = JSON.parse(line)
				} catch {
					return finish(new Error('[qmp-protocol] invalid JSON from QEMU'))
				}
				if ('event' in message) continue // asynchronous notifications are not replies
				if (stage === 'greeting' && 'QMP' in message) {
					stage = 'capabilities'
					send({execute: 'qmp_capabilities'})
				} else if (stage === 'capabilities' && 'return' in message) {
					stage = 'command'
					send({execute: command, ...(args ? {arguments: args} : {})})
				} else if (stage === 'command' && 'return' in message) {
					return finish(undefined, message.return as T)
				} else if ('error' in message) {
					return finish(new Error(`[qmp-error] ${message.error?.desc ?? 'unknown error'}`))
				}
			}
		})
	})
}

export type QmpRunStatus =
	| 'running'
	| 'paused'
	| 'prelaunch'
	| 'shutdown'
	| 'suspended'
	| 'guest-panicked'
	| 'io-error'
	| 'internal-error'
	| 'watchdog'
	| 'postmigrate'
	| 'inmigrate'
	| 'restore-vm'
	| 'save-vm'
	| 'debug'
	| 'finish-migrate'
	| 'colo'

// Maps QEMU's run states onto the four states the Machines UI knows about.
export function mapQmpStatus(status: string): 'running' | 'paused' | 'suspended' | 'stopped' {
	switch (status) {
		case 'running':
			return 'running'
		case 'suspended':
			return 'suspended'
		case 'shutdown':
		case 'guest-panicked':
			return 'stopped'
		default:
			return 'paused' // paused, prelaunch, io-error, postmigrate, ...
	}
}

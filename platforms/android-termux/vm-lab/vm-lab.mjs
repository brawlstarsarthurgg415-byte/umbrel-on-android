#!/usr/bin/env node
/**
 * Shared VM Lab supervisor for Android/Termux.
 *
 * Runs one persistent ARM64 Linux guest for workloads that need a Linux
 * kernel/container runtime. The guest disk must already contain a configured
 * Docker Engine listening on guest TCP 2375. The host forward is loopback-only.
 * This is QEMU TCG on unrooted Android; it is not hardware virtualization.
 */
import {spawn} from 'node:child_process'
import {constants} from 'node:fs'
import {access, mkdir, open, readFile, realpath, rename, unlink, writeFile} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import net from 'node:net'
import {setTimeout as delay} from 'node:timers/promises'

const HOME = os.homedir()
const ROOT = path.resolve(process.env.UMBREL_VM_LAB_HOME || path.join(HOME, '.local/share/umbrel-vm-lab'))
const CONFIG = path.resolve(process.env.UMBREL_VM_LAB_CONFIG || path.join(HOME, '.config/umbrel/vm-lab.json'))
const STATE = path.join(ROOT, 'state.json')
const LOG = path.join(ROOT, 'qemu.log')
const QMP = path.join(ROOT, 'qmp.sock')
const MAX_MEMORY_MIB = 2048
const MAX_CPUS = 4

function say(message) { console.log('[VM Lab] ' + message) }
function fail(message) { throw new Error(message) }
function validPort(value) { return Number.isInteger(value) && value >= 1024 && value <= 65535 }

async function readConfig() {
  let raw
  try { raw = JSON.parse(await readFile(CONFIG, 'utf8')) }
  catch (error) { fail('Configuração ausente/inválida em ' + CONFIG + ': ' + error.message) }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('A configuração VM Lab deve ser um objeto JSON.')
  if (typeof raw.disk !== 'string' || !path.isAbsolute(raw.disk)) fail('disk precisa ser o caminho absoluto de uma imagem Linux ARM64 já instalada.')
  if (typeof raw.firmware !== 'string' || !path.isAbsolute(raw.firmware)) fail('firmware precisa ser o caminho absoluto do firmware UEFI ARM64.')
  const cpus = raw.cpus ?? 2
  const memoryMiB = raw.memoryMiB ?? 1536
  const hostPort = raw.hostDockerPort ?? 2375
  const guestPort = raw.guestDockerPort ?? 2375
  if (!Number.isInteger(cpus) || cpus < 1 || cpus > MAX_CPUS) fail('VM Lab aceita de 1 a ' + MAX_CPUS + ' vCPUs.')
  if (!Number.isInteger(memoryMiB) || memoryMiB < 512 || memoryMiB > MAX_MEMORY_MIB) fail('VM Lab aceita de 512 a ' + MAX_MEMORY_MIB + ' MiB de RAM.')
  if (!validPort(hostPort) || !validPort(guestPort)) fail('As portas Docker devem estar entre 1024 e 65535.')
  const disk = await realpath(raw.disk).catch(() => fail('Imagem de disco não encontrada: ' + raw.disk))
  const firmware = await realpath(raw.firmware).catch(() => fail('Firmware UEFI não encontrado: ' + raw.firmware))
  const diskStat = await (await import('node:fs/promises')).stat(disk)
  if (!diskStat.isFile() || diskStat.size < 16 * 1024 * 1024) fail('Imagem de disco inválida ou pequena demais.')
  const firmwareStat = await (await import('node:fs/promises')).stat(firmware)
  if (!firmwareStat.isFile() || firmwareStat.size < 1024 * 1024) fail('Arquivo de firmware UEFI inválido.')
  return {disk, firmware, cpus, memoryMiB, hostPort, guestPort}
}

async function findExecutable(name) {
  for (const directory of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(directory, name)
    try { await access(candidate, constants.X_OK); return candidate } catch {}
  }
  fail('Comando ausente: ' + name + '. Instale qemu-system-aarch64 no Termux.')
}

async function readCmdline(pid) {
  return readFile('/proc/' + pid + '/cmdline', 'utf8').catch(() => '')
}
async function processMatches(state) {
  if (!state || !Number.isInteger(state.pid) || state.pid <= 1) return false
  const cmd = await readCmdline(state.pid)
  return cmd.includes('qemu-system-aarch64') && cmd.includes(state.disk)
}
async function readState() {
  try { return JSON.parse(await readFile(STATE, 'utf8')) } catch { return null }
}
async function writeState(value) {
  await mkdir(ROOT, {recursive: true, mode: 0o700})
  const temp = STATE + '.tmp'
  await writeFile(temp, JSON.stringify(value, null, 2) + '\n', {mode: 0o600})
  await rename(temp, STATE)
}
async function dockerPing(port) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 1200)
  try {
    const response = await fetch('http://127.0.0.1:' + port + '/_ping', {signal: controller.signal})
    return response.ok && (await response.text()).trim() === 'OK'
  } catch { return false }
  finally { clearTimeout(timer) }
}
async function portAvailable(port) {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
  })
}
async function status() {
  const state = await readState()
  const running = await processMatches(state)
  if (!running) {
    if (state) say('Estado salvo está obsoleto; nenhum processo QEMU correspondente está ativo.')
    else say('Parada. Configure ' + CONFIG + ' e execute start.')
    return
  }
  const healthy = await dockerPing(state.hostPort)
  say('QEMU ativo (PID ' + state.pid + '); Docker API ' + (healthy ? 'RESPONDENDO' : 'ainda não respondeu') + ' em 127.0.0.1:' + state.hostPort + '.')
  say('Log: ' + LOG)
}
async function start() {
  const config = await readConfig()
  const old = await readState()
  if (await processMatches(old)) {
    say('A VM compartilhada já está em execução (PID ' + old.pid + ').')
    return status()
  }
  if (!(await portAvailable(config.hostPort))) fail('A porta local ' + config.hostPort + ' já está ocupada; não vou iniciar uma VM concorrente.')
  const binary = await findExecutable('qemu-system-aarch64')
  await mkdir(ROOT, {recursive: true, mode: 0o700})
  await unlink(QMP).catch(() => {}) // Remove only a stale socket after confirming no matching QEMU process.
  const log = await open(LOG, 'a', 0o600)
  const args = [
    '-machine', 'virt', '-cpu', 'max', '-accel', 'tcg,thread=multi',
    '-smp', String(config.cpus), '-m', String(config.memoryMiB),
    '-bios', config.firmware,
    '-drive', 'file=' + config.disk + ',if=virtio,format=qcow2',
    '-netdev', 'user,id=net0,hostfwd=tcp:127.0.0.1:' + config.hostPort + '-:' + config.guestPort,
    '-device', 'virtio-net-device,netdev=net0',
    '-nographic', '-monitor', 'none',
    '-qmp', 'unix:' + QMP + ',server=on,wait=off',
    '-serial', 'file:' + LOG
  ]
  const child = spawn(binary, args, {stdio: ['ignore', log.fd, log.fd], detached: true, shell: false, env: process.env})
  await log.close()
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve)
    child.once('error', reject)
  })
  child.unref()
  const state = {pid: child.pid, disk: config.disk, firmware: config.firmware, qmp: QMP, hostPort: config.hostPort, guestPort: config.guestPort, cpus: config.cpus, memoryMiB: config.memoryMiB, startedAt: new Date().toISOString()}
  await writeState(state)
  await delay(900)
  if (!(await processMatches(state))) fail('QEMU encerrou durante a inicialização. Consulte ' + LOG)
  say('VM Lab iniciada (PID ' + child.pid + '). O guest ainda precisa concluir o boot.')
  say('Docker API será acessível somente em 127.0.0.1:' + config.hostPort + ' quando o daemon do guest responder.')
  say('Use status para confirmar a prontidão. Log serial: ' + LOG)
}
async function requestGuestShutdown(socketPath) {
  return new Promise((resolve) => {
    const socket = net.createConnection(socketPath)
    let buffer = ''
    let capabilitiesSent = false
    let shutdownSent = false
    const timeout = setTimeout(() => { socket.destroy(); resolve(false) }, 2500)
    socket.on('connect', () => {})
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      const lines = buffer.split('\\r\\n')
      buffer = lines.pop() || ''
      for (const line of lines) {
        let message
        try { message = JSON.parse(line) } catch { continue }
        if (message.QMP && !capabilitiesSent) {
          capabilitiesSent = true
          socket.write(JSON.stringify({execute: 'qmp_capabilities', id: 'vm-lab-capabilities'}) + '\\r\\n')
        } else if (message.id === 'vm-lab-capabilities' && !shutdownSent) {
          shutdownSent = true
          socket.write(JSON.stringify({execute: 'system_powerdown', id: 'vm-lab-powerdown'}) + '\\r\\n')
        } else if (message.id === 'vm-lab-powerdown') {
          clearTimeout(timeout)
          socket.end()
          resolve(!message.error)
        }
      }
    })
    socket.on('error', () => { clearTimeout(timeout); resolve(false) })
  })
}
async function stop() {
  const state = await readState()
  if (!(await processMatches(state))) {
    say('Nenhum processo VM Lab correspondente está ativo.')
    return
  }
  // Ask the guest OS to shut down first so Docker can flush its state and the
  // filesystem can unmount cleanly. Signals are only the fallback.
  const requested = state.qmp ? await requestGuestShutdown(state.qmp) : false
  if (requested) say('Desligamento ACPI solicitado ao Linux guest; aguardando...')
  for (let i = 0; i < 120 && await processMatches(state); i++) await delay(250)
  if (await processMatches(state)) {
    say('O guest não encerrou pelo ACPI; enviando SIGTERM ao QEMU.')
    try { process.kill(state.pid, 'SIGTERM') } catch {}
    for (let i = 0; i < 40 && await processMatches(state); i++) await delay(250)
  }
  if (await processMatches(state)) {
    try { process.kill(state.pid, 'SIGKILL') } catch {}
    for (let i = 0; i < 20 && await processMatches(state); i++) await delay(250)
  }
  if (await processMatches(state)) fail('QEMU não confirmou encerramento; estado e disco foram preservados.')
  await unlink(QMP).catch(() => {})
  say('VM Lab parada; disco persistente preservado.')
}
async function doctor() {
  const config = await readConfig()
  const binary = await findExecutable('qemu-system-aarch64')
  say('Arquitetura do host: ' + process.arch)
  say('QEMU: ' + binary)
  say('Disco ARM64 configurado: ' + config.disk)
  say('Firmware: ' + config.firmware)
  say('Limites: ' + config.cpus + ' vCPU / ' + config.memoryMiB + ' MiB')
  say('Docker API local: 127.0.0.1:' + config.hostPort + (await dockerPing(config.hostPort) ? ' (OK)' : ' (indisponível)'))
}
async function main() {
  const action = process.argv[2] || 'help'
  if (action === 'help' || action === '--help') {
    console.log('Uso: node platforms/android-termux/vm-lab/vm-lab.mjs <doctor|start|status|stop>\nConfiguração: ' + CONFIG + '\nO disco guest deve conter Linux ARM64 + Docker Engine configurado.')
    return
  }
  if (process.arch !== 'arm64') fail('VM Lab ARM64 só pode ser executada no host Android ARM64.')
  if (action === 'doctor') return doctor()
  if (action === 'start') return start()
  if (action === 'status') return status()
  if (action === 'stop') return stop()
  fail('Ação desconhecida: ' + action)
}
main().catch((error) => { console.error('[VM Lab] ERRO: ' + error.message); process.exitCode = 1 })

#!/usr/bin/env node
/**
 * Client for the shared VM Lab supervisor exposed by termux-engine.
 * QEMU lifecycle, guest provisioning and Docker API forwarding live in Moby's
 * platforms/android-termux/vmlab package; this CLI never starts a second VM.
 */
const BASE = process.env.UMBREL_TERMUX_ENGINE_URL || 'http://127.0.0.1:2375'

async function request(path, method = 'GET', timeoutMs = 5000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(BASE + path, {method, signal: controller.signal})
    const body = await response.text()
    let data
    try { data = JSON.parse(body) } catch { data = {message: body} }
    if (!response.ok) {
      const message = data?.error || data?.message || ('HTTP ' + response.status)
      throw new Error(message)
    }
    return data
  } finally {
    clearTimeout(timer)
  }
}

function printStatus(status) {
  console.log('[VM Lab] ' + (status.ready ? 'READY' : status.starting ? 'STARTING' : 'STOPPED'))
  if (status.backend) console.log('Backend: ' + status.backend)
  if (status.guest) console.log('Guest: ' + status.guest)
  if (status.dockerApi) console.log('Docker API: ' + status.dockerApi)
  if (status.ssh) console.log('SSH: ' + status.ssh)
  if (status.homeShare) console.log('Shared home: ' + status.homeShare)
  if (status.lastError) console.log('Last error: ' + status.lastError)
}

async function main() {
  const action = process.argv[2] || 'help'
  if (action === 'help' || action === '--help') {
    console.log('Uso: node platforms/android-termux/vm-lab/vm-lab.mjs <doctor|start|status|stop>')
    console.log('[VM Lab] O Termux Engine provisiona e gerencia um único guest Debian ARM64 compartilhado.')
    return
  }
  if (action === 'start') {
    console.log('[VM Lab] Solicitando boot/provisionamento do guest; a primeira inicialização pode demorar.')
    const status = await request('/vm-lab/start', 'POST', 22 * 60 * 1000)
    printStatus(status)
    return
  }
  if (action === 'stop') {\n    printStatus(await request('/vm-lab/stop', 'POST', 60_000))\n    return\n  }\n  if (action === 'status') {
    printStatus(await request('/vm-lab/status'))
    return
  }
  if (action === 'doctor') {
    const status = await request('/vm-lab/status')
    printStatus(status)
    if (!status.ready) {
      console.log('Use "vm-lab start" para provisionar/iniciar o guest.')
      process.exitCode = 1
    }
    return
  }
  throw new Error('Ação desconhecida: ' + action)
}

main().catch((error) => {
  console.error('[VM Lab] ERRO: ' + error.message)
  process.exitCode = 1
})

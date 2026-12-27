import { spawn } from 'child_process'
import net from 'net'
import os from 'os'
import path from 'path'
import fs from 'fs'
import { fileURLToPath } from 'url'
import { io as createClient } from 'socket.io-client'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const BACKEND_DIR = path.resolve(__dirname, '..', '..')

export function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close((err) => (err ? reject(err) : resolve(port)))
    })
  })
}

export function createTempDbPath(prefix = 'collabos-test') {
  const name = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`
  return path.join(os.tmpdir(), name)
}

export function cleanupDbFiles(dbPath) {
  for (const suffix of ['', '-wal', '-shm', '.server.lock']) {
    try {
      fs.unlinkSync(`${dbPath}${suffix}`)
    } catch {}
  }
}

export async function startTestServer(extraEnv = {}) {
  const maxAttempts = extraEnv.PORT ? 1 : 3
  const dbPath = extraEnv.DB_PATH || createTempDbPath()

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const port = Number(extraEnv.PORT) || (await getFreePort())
    const env = {
      ...process.env,
      PORT: String(port),
      DB_PATH: dbPath,
      NODE_ENV: 'test',
      ...extraEnv,
    }
    if (!('JWT_SECRET' in extraEnv) && env.NODE_ENV !== 'production') {
      env.JWT_SECRET = 'test-jwt-secret-that-is-at-least-32-chars-long'
    }
    if (!('ADMIN_PASSWORD' in extraEnv) && env.NODE_ENV !== 'production') {
      env.ADMIN_PASSWORD = 'TestAdminPassword!123'
    }
    if (!('AI_EMBED_PROVIDER' in extraEnv) && !('AI_EMBED_MOCK_URL' in extraEnv)) {
      env.AI_EMBED_PROVIDER = 'local-hash'
    }

    const logs = []
    const child = spawn(process.execPath, [path.join(BACKEND_DIR, 'server.js')], {
      cwd: BACKEND_DIR,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    child.stdout.on('data', (d) => logs.push(d.toString()))
    child.stderr.on('data', (d) => logs.push(d.toString()))

    const baseUrl = `http://127.0.0.1:${port}`
    const deadline = Date.now() + 10000
    let ready = false
    let earlyExitCode = null

    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        earlyExitCode = child.exitCode
        break
      }
      try {
        const res = await fetch(`${baseUrl}/health`)
        if (res.ok) {
          ready = true
          break
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 100))
    }

    if (ready) {
      return {
        port,
        baseUrl,
        dbPath,
        child,
        getLogs: () => logs.join(''),
        async stop() {
          if (child.exitCode === null) {
            child.kill('SIGTERM')
            await new Promise((resolve) => {
              const timer = setTimeout(() => {
                if (child.exitCode === null) child.kill('SIGKILL')
                resolve()
              }, 2000)
              child.once('exit', () => {
                clearTimeout(timer)
                resolve()
              })
            })
          }
          if (!extraEnv.DB_PATH) cleanupDbFiles(dbPath)
        },
      }
    }

    const logText = logs.join('')
    if (earlyExitCode !== null && /EADDRINUSE/.test(logText) && attempt < maxAttempts) {
      continue
    }
    if (earlyExitCode !== null) {
      throw new Error(`Server exited early with code ${earlyExitCode}:\n${logText}`)
    }
    try { child.kill('SIGKILL') } catch {}
    throw new Error(`Server failed to become healthy within 10s:\n${logText}`)
  }
}

export function spawnExpectExit(extraEnv = {}, timeoutMs = 6000) {
  return new Promise(async (resolve) => {
    const port = await getFreePort()
    const dbPath = createTempDbPath('collabos-exit')
    const env = { ...process.env }
    for (const k of ['JWT_SECRET', 'ADMIN_PASSWORD', 'NODE_ENV']) delete env[k]
    Object.assign(env, {
      PORT: String(port),
      DB_PATH: dbPath,
      COLLABOS_SKIP_DOTENV: '1',
      ...extraEnv,
    })

    const logs = []
    const child = spawn(process.execPath, [path.join(BACKEND_DIR, 'server.js')], {
      cwd: BACKEND_DIR,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout.on('data', (d) => logs.push(d.toString()))
    child.stderr.on('data', (d) => logs.push(d.toString()))

    const timer = setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL')
      cleanupDbFiles(dbPath)
      resolve({ timedOut: true, code: null, logs: logs.join('') })
    }, timeoutMs)

    child.once('exit', (code) => {
      clearTimeout(timer)
      cleanupDbFiles(dbPath)
      resolve({ timedOut: false, code, logs: logs.join('') })
    })
  })
}

export function connectSocket(baseUrl, options = {}) {
  return new Promise((resolve, reject) => {
    const socket = createClient(baseUrl, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      ...options,
    })
    const timer = setTimeout(() => {
      socket.close()
      reject(new Error('Socket connection timed out'))
    }, 5000)
    socket.once('connect', () => {
      clearTimeout(timer)
      resolve(socket)
    })
    socket.once('connect_error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
  })
}

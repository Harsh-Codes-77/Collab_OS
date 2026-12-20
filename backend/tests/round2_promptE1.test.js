import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { startTestServer, connectSocket, createTempDbPath, cleanupDbFiles } from './helpers/testServer.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '../..')

const TEST_JWT_SECRET = 'super-secret-test-jwt-key-32-chars-minimum!'
const TEST_ADMIN_PASS = 'AuditAdminPass!2026'

describe('Round 2 Prompt E Part 1: Remote runner execution & graceful unavailable state', () => {
  const cleanups = []

  after(async () => {
    for (const fn of cleanups) await fn().catch(() => {})
  })

  it('E1.1: GET /api/capabilities reports executionAvailable: false when Docker & RUNNER_URL are unavailable', async () => {
    const dbPath = createTempDbPath('collabos-r2-pe1')
    cleanups.push(async () => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      DOCKER_BIN: '/nonexistent-docker-bin-for-test',
    })
    cleanups.push(() => srv.stop())

    const res = await fetch(`${srv.baseUrl}/api/capabilities`)
    assert.equal(res.status, 200, '/api/capabilities endpoint must exist and return 200')
    const data = await res.json()
    assert.equal(data.executionAvailable, false, 'executionAvailable must be false without Docker or RUNNER_URL')
    assert.match(data.message || '', /Code execution is not available/i)
  })

  it('E1.2: Authenticated RUNNER_URL + RUNNER_SECRET proxies execution without Docker in the app process', async () => {
    // Start a mock isolated runner HTTP server representing the separate sandbox host
    const runnerSecret = 'runner-shared-secret-32-chars-minimum!!'
    let seenAuth = null
    const runnerSrv = http.createServer((req, res) => {
      seenAuth = req.headers.authorization || ''
      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ ok: true, executionAvailable: true }))
      }
      if (seenAuth !== `Bearer ${runnerSecret}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ error: 'Unauthorized runner caller' }))
      }
      let raw = ''
      req.on('data', c => { raw += c })
      req.on('end', () => {
        const body = JSON.parse(raw || '{}')
        if (req.url === '/execute') {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          return res.end(JSON.stringify({
            stdout: `RUNNER_OK:${body.language}`,
            stderr: '',
            exitCode: 0,
            executionTime: 12,
          }))
        }
        res.writeHead(404)
        res.end()
      })
    })
    await new Promise(r => runnerSrv.listen(0, '127.0.0.1', r))
    cleanups.push(() => new Promise(r => runnerSrv.close(r)))
    const runnerPort = runnerSrv.address().port

    const dbPath = createTempDbPath('collabos-r2-pe2')
    cleanups.push(async () => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      DOCKER_BIN: '/nonexistent-docker-bin-for-test',
      RUNNER_URL: `http://127.0.0.1:${runnerPort}`,
      RUNNER_SECRET: runnerSecret,
    })
    cleanups.push(() => srv.stop())

    const cap = await (await fetch(`${srv.baseUrl}/api/capabilities`)).json()
    assert.equal(cap.executionAvailable, true, 'executionAvailable must be true when RUNNER_URL is healthy')

    const createRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'runner-test-room', mode: 'pairing', username: 'RunnerTester' }),
    })
    const { roomId, guestToken } = await createRes.json()

    const sock = await connectSocket(srv.baseUrl)
    cleanups.push(async () => sock.close())
    await new Promise((r) => {
      sock.once('room-joined', r)
      sock.emit('join-room', { roomId, username: 'RunnerTester', guestToken })
    })
    const execRes = await new Promise((r) => {
      sock.emit('execute', { code: 'console.log(1)', language: 'javascript', stdin: '' }, r)
    })
    assert.equal(execRes.stdout, 'RUNNER_OK:javascript', 'Execution must route through authenticated RUNNER_URL')
  })

  it('E1.3: Dockerfile comment is accurate (no false docker CLI claim) and README documents Running code execution safely', () => {
    const dockerfile = fs.readFileSync(path.join(ROOT_DIR, 'Dockerfile'), 'utf8')
    assert.doesNotMatch(dockerfile, /and docker CLI/i, 'Dockerfile comment must not claim docker CLI is installed')
    assert.doesNotMatch(dockerfile, /docker\.sock/, 'Dockerfile must never mention mounting docker.sock')
    const readme = fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8')
    assert.match(readme, /Running code execution safely/i, 'README must document Running code execution safely')
    const envEx = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8')
    assert.match(envEx, /RUNNER_URL/, '.env.example must document RUNNER_URL')
    assert.match(envEx, /RUNNER_SECRET/, '.env.example must document RUNNER_SECRET')
  })
})

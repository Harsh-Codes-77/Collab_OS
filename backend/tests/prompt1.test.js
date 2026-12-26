import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { startTestServer, spawnExpectExit, connectSocket, createTempDbPath, cleanupDbFiles } from './helpers/testServer.js'

const TEST_JWT_SECRET = 'super-secret-test-jwt-key-32-chars-minimum!'
const TEST_ADMIN_PASS = 'AuditAdminPass!2026'

function hasDockerDaemon() {
  if (process.env.COLLABOS_SKIP_DOCKER_TESTS === '1' || process.env.DOCKER_UNAVAILABLE === '1') {
    return false
  }
  const res = spawnSync(process.env.DOCKER_BIN || 'docker', ['info'], { stdio: 'ignore', timeout: 3000 })
  if (res.status !== 0) return false
  const nodeImg = process.env.EXEC_IMAGE_NODE || 'node:22-alpine'
  const imgRes = spawnSync(process.env.DOCKER_BIN || 'docker', ['image', 'inspect', nodeImg], { stdio: 'ignore', timeout: 3000 })
  return imgRes.status === 0
}

async function createPairingRoom(baseUrl, name, username) {
  const res = await fetch(`${baseUrl}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mode: 'pairing', username }),
  })
  return res.json()
}

describe('Prompt 1: Stop RCE, sandbox execution, rate limits, socket validation, and production startup guards', () => {
  const cleanups = []

  after(async () => {
    for (const fn of cleanups) {
      await fn().catch(() => {})
    }
  })

  it('1. Unauthenticated POST /api/execute is rejected', async () => {
    const srv = await startTestServer({ JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    cleanups.push(() => srv.stop())

    const res = await fetch(`${srv.baseUrl}/api/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language: 'javascript', code: 'console.log("PWNED")' }),
    })

    assert.ok(
      [401, 403, 404].includes(res.status),
      `Expected 401/403/404 for unauthenticated /api/execute, got ${res.status}`
    )
    const bodyText = await res.text()
    assert.ok(!bodyText.includes('"stdout":"PWNED'), 'Unauthenticated execute must not run code')
  })

  it('2. Executed user code runs in isolated Docker container (cannot read host /etc/passwd, DB_PATH, or server env)', async (t) => {
    if (!hasDockerDaemon()) {
      t.skip('Docker daemon unavailable (docker info failed); skipping container sandbox test')
      return
    }
    const srv = await startTestServer({
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      MAX_USER_RUNS_PER_MIN: '50',
      MAX_GLOBAL_RUNS_PER_MIN: '200',
    })
    cleanups.push(() => srv.stop())

    const { roomId, guestToken } = await createPairingRoom(srv.baseUrl, 'p1-sandbox-room', 'SandboxTester')
    const sock = await connectSocket(srv.baseUrl)
    cleanups.push(async () => sock.close())

    await new Promise((resolve, reject) => {
      sock.once('room-joined', resolve)
      sock.once('room-error', (e) => reject(new Error(e?.message || 'room-error')))
      sock.emit('join-room', {
        roomId,
        username: 'SandboxTester',
        guestToken,
        sessionToken: 'p1-sandbox-tok',
      })
    })

    const hostUser = os.userInfo().username
    const probeCode = `
      const fs = require('fs');
      let passwd = '';
      try { passwd = fs.readFileSync('/etc/passwd', 'utf8'); } catch (e) { passwd = e.message; }
      let dbRead = 'BLOCKED';
      try { dbRead = 'LEAK:' + fs.statSync(${JSON.stringify(srv.dbPath)}).size; } catch (e) { dbRead = 'BLOCKED'; }
      console.log(JSON.stringify({
        uid: typeof process.getuid === 'function' ? process.getuid() : -1,
        hasHostUserInPasswd: passwd.includes(${JSON.stringify(hostUser + ':')}),
        dbRead,
        hasJwtEnv: !!process.env.JWT_SECRET,
        hasAdminEnv: !!process.env.ADMIN_PASSWORD,
        envKeys: Object.keys(process.env),
      }));
    `

    const result = await new Promise((resolve) => {
      sock.emit('execute', { language: 'javascript', code: probeCode, stdin: '' }, resolve)
    })

    assert.equal(result.exitCode, 0, `Docker execution should succeed, stderr: ${result.stderr}`)
    const parsed = JSON.parse(result.stdout.trim())
    assert.notEqual(parsed.uid, 0, 'Container must run as non-root')
    assert.equal(parsed.hasHostUserInPasswd, false, 'Container must not expose host /etc/passwd')
    assert.equal(parsed.dbRead, 'BLOCKED', 'Container must not access host SQLite DB file')
    assert.equal(parsed.hasJwtEnv, false, 'Container must not expose server JWT_SECRET env var')
    assert.equal(parsed.hasAdminEnv, false, 'Container must not expose server ADMIN_PASSWORD env var')
  })

  it('2b. Refuses execution cleanly when Docker is unavailable (never falls back to host)', async () => {
    const srv = await startTestServer({
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      DOCKER_BIN: 'nonexistent-docker-binary-for-test',
    })
    cleanups.push(() => srv.stop())

    const { roomId, guestToken } = await createPairingRoom(srv.baseUrl, 'p1-nodocker-room', 'NoDockerUser')
    const sock = await connectSocket(srv.baseUrl)
    cleanups.push(async () => sock.close())

    await new Promise((resolve, reject) => {
      sock.once('room-joined', resolve)
      sock.emit('join-room', {
        roomId,
        username: 'NoDockerUser',
        guestToken,
        sessionToken: 'p1-nodocker-tok',
      })
    })

    const result = await new Promise((resolve) => {
      sock.emit('execute', { language: 'javascript', code: 'console.log("RAN_ON_HOST")', stdin: '' }, resolve)
    })

    assert.notEqual(result.exitCode, 0)
    assert.ok(!String(result.stdout || '').includes('RAN_ON_HOST'), 'Must never fall back to host execution')
    assert.match(String(result.stderr || result.error || ''), /docker|sandbox/i)
  })

  it('3. Removes shell as a supported execution language', async () => {
    const srv = await startTestServer({ JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    cleanups.push(() => srv.stop())

    const { roomId, guestToken } = await createPairingRoom(srv.baseUrl, 'p1-noshell-room', 'ShellTester')
    const sock = await connectSocket(srv.baseUrl)
    cleanups.push(async () => sock.close())

    await new Promise((resolve) => {
      sock.once('room-joined', resolve)
      sock.emit('join-room', {
        roomId,
        username: 'ShellTester',
        guestToken,
        sessionToken: 'p1-noshell-tok',
      })
    })

    const result = await new Promise((resolve) => {
      sock.emit('execute', { language: 'shell', code: 'echo SHELL_EXECUTED', stdin: '' }, resolve)
    })

    assert.notEqual(result.exitCode, 0)
    assert.ok(!String(result.stdout || '').includes('SHELL_EXECUTED'), 'shell language must be rejected')
  })

  it('4. Enforces global and per-user concurrent and per-minute execution limits', async (t) => {
    if (!hasDockerDaemon()) {
      t.skip('Docker daemon unavailable (docker info failed); skipping Docker execution rate limit test')
      return
    }
    const srv = await startTestServer({
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      MAX_GLOBAL_CONCURRENT_RUNS: '4',
      MAX_USER_CONCURRENT_RUNS: '1',
      MAX_USER_RUNS_PER_MIN: '3',
      MAX_GLOBAL_RUNS_PER_MIN: '10',
    })
    cleanups.push(() => srv.stop())

    const { roomId, guestToken } = await createPairingRoom(srv.baseUrl, 'p1-limit-room', 'LimitUser')
    const sock = await connectSocket(srv.baseUrl)
    cleanups.push(async () => sock.close())

    await new Promise((resolve) => {
      sock.once('room-joined', resolve)
      sock.emit('join-room', {
        roomId,
        username: 'LimitUser',
        guestToken,
        sessionToken: 'p1-limit-tok',
      })
    })

    // Fire 2 concurrent slow runs from same user (limit is 1)
    const slowCode = 'setTimeout(() => console.log("done"), 1200)'
    const p1 = new Promise((resolve) => sock.emit('execute', { language: 'javascript', code: slowCode }, resolve))
    // slight delay to ensure p1 enters in-flight before p2
    await new Promise((r) => setTimeout(r, 80))
    const p2 = new Promise((resolve) => sock.emit('execute', { language: 'javascript', code: 'console.log("second")' }, resolve))

    const [r1, r2] = await Promise.all([p1, p2])
    assert.equal(r1.exitCode, 0)
    assert.notEqual(r2.exitCode, 0, 'Second concurrent run for same user must be rejected')
    assert.match(String(r2.stderr || r2.error || ''), /concurrent|limit/i)

    // Finish remaining per-minute budget (r1 was 1st, r3 is 2nd, r4 is 3rd -> r5 is 4th and must be rate-limited)
    const r3 = await new Promise((resolve) => sock.emit('execute', { language: 'javascript', code: 'console.log(3)' }, resolve))
    const r4 = await new Promise((resolve) => sock.emit('execute', { language: 'javascript', code: 'console.log(4)' }, resolve))
    const r5 = await new Promise((resolve) => sock.emit('execute', { language: 'javascript', code: 'console.log(5)' }, resolve))
    assert.equal(r3.exitCode, 0)
    assert.equal(r4.exitCode, 0)
    assert.notEqual(r5.exitCode, 0, '4th execution in same minute must be rejected by per-user per-minute limit')
    assert.match(String(r5.stderr || r5.error || ''), /rate limit/i)
  })

  it('5. Fuzzing all socket events with missing, null, number, and huge-string payloads never crashes server', async () => {
    const srv = await startTestServer({ JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    cleanups.push(() => srv.stop())

    const sock = await connectSocket(srv.baseUrl)
    cleanups.push(async () => sock.close())

    const events = [
      'join-room',
      'chat:send',
      'chat:history',
      'host:kick',
      'host:set-readonly',
      'host:grant-write',
      'host:transfer',
      'host:force-spotlight',
      'host:set-mode',
      'host:set-embed',
      'host:delete-room',
      'spotlight:request',
      'ping:send',
      'execute',
      'checkpoint:save',
      'checkpoint:list',
      'checkpoint:restore',
      'checkpoint:preview',
      'notes:list',
      'notes:save',
      'notes:delete',
      'interview:get',
      'interview:update-evaluation',
      'interview:push-prompt',
      'interview:timer',
      'interview:run-prompt-tests',
      'interview:paste-attempt',
      'webrtc:join',
      'webrtc:leave',
      'webrtc:offer',
      'webrtc:answer',
      'webrtc:ice-candidate',
      'webrtc:media-state',
      'exam:get',
      'exam:configure',
      'exam:upsert-question',
      'exam:delete-question',
      'exam:lifecycle',
      'exam:run-sample',
      'exam:submit',
      'exam:proctor-event',
      'exam:dashboard',
      'exam:manual-grade',
      'grade:request',
      'assignments:list',
      'assignments:upsert',
      'assignments:delete',
      'assignments:submit',
      'assignments:grade',
      'squad:get',
      'squad:add-problem',
      'squad:update-problem',
      'squad:delete-problem',
    ]

    const hugeString = 'A'.repeat(250_000)
    for (const ev of events) {
      sock.emit(ev)
      sock.emit(ev, null)
      sock.emit(ev, 12345)
      sock.emit(ev, hugeString)
    }

    await new Promise((r) => setTimeout(r, 400))
    assert.equal(srv.child.exitCode, null, `Server crashed during socket fuzzing! Logs:\n${srv.getLogs()}`)
    const health = await fetch(`${srv.baseUrl}/health`)
    assert.equal(health.status, 200, '/health must remain 200 OK after socket fuzzing')
  })

  it('6. Production refuses startup without 32+ char JWT_SECRET or ADMIN_PASSWORD, and removes default Admin@123', async () => {
    const missingJwt = await spawnExpectExit({ NODE_ENV: 'production', ADMIN_PASSWORD: 'StrongAdminPassword!123' })
    assert.equal(missingJwt.timedOut, false, 'Production server must exit immediately when JWT_SECRET is missing')
    assert.ok(missingJwt.code !== 0 && missingJwt.code !== null, 'Production must exit non-zero when JWT_SECRET is missing')

    const shortJwt = await spawnExpectExit({
      NODE_ENV: 'production',
      JWT_SECRET: 'too-short',
      ADMIN_PASSWORD: 'StrongAdminPassword!123',
    })
    assert.equal(shortJwt.timedOut, false, 'Production server must exit immediately when JWT_SECRET < 32 chars')
    assert.ok(shortJwt.code !== 0 && shortJwt.code !== null, 'Production must exit non-zero when JWT_SECRET is < 32 chars')

    const missingAdmin = await spawnExpectExit({
      NODE_ENV: 'production',
      JWT_SECRET: TEST_JWT_SECRET,
    })
    assert.equal(missingAdmin.timedOut, false, 'Production server must exit immediately when ADMIN_PASSWORD is missing')
    assert.ok(missingAdmin.code !== 0 && missingAdmin.code !== null, 'Production must exit non-zero when ADMIN_PASSWORD is missing')

    // Even in non-production without ADMIN_PASSWORD env, default Admin / Admin@123 must NOT exist
    const dbPath = createTempDbPath('collabos-noadmin')
    cleanups.push(async () => cleanupDbFiles(dbPath))
    const devSrv = await startTestServer({
      DB_PATH: dbPath,
      NODE_ENV: 'test',
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: '',
    })
    cleanups.push(() => devSrv.stop())

    await new Promise((r) => setTimeout(r, 300))
    const loginRes = await fetch(`${devSrv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: 'Admin@123' }),
    })
    assert.equal(loginRes.status, 401, 'Default Admin@123 login must never succeed')
  })
})

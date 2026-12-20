import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import http from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import { startTestServer, spawnExpectExit, connectSocket, createTempDbPath, cleanupDbFiles, BACKEND_DIR, getFreePort } from './helpers/testServer.js'

const TEST_JWT_SECRET = 'super-secret-test-jwt-key-32-chars-minimum!'
const TEST_ADMIN_PASS = 'AuditAdminPass!2026'
const ROOT_DIR = path.resolve(BACKEND_DIR, '..')

function extractCookies(res) {
  const setCookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean)
  const jar = {}
  for (const line of setCookies) {
    const [nv] = line.split(';')
    const eq = nv.indexOf('=')
    if (eq > 0) jar[nv.slice(0, eq).trim()] = decodeURIComponent(nv.slice(eq + 1).trim())
  }
  return { jar, headerString: Object.entries(jar).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ') }
}

async function loginAdmin(baseUrl) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
  })
  assert.equal(res.status, 200)
  return { user: (await res.json()).user, cookies: extractCookies(res) }
}

async function setupUser(baseUrl, adminCookies, { username, email, password = 'Password123!', role }) {
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email, password, role }),
  })
  const regJson = await reg.json()
  assert.equal(reg.status, 201)
  if (role === 'teacher') {
    await fetch(`${baseUrl}/api/admin/users/${regJson.user.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCookies.headerString,
        'X-CSRF-Token': adminCookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ status: 'active' }),
    })
  }
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: email, password, portalRole: role }),
  })
  return { user: regJson.user, cookies: extractCookies(login) }
}

function waitEvent(sock, ev, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const t = setTimeout(() => { sock.off(ev, fn); resolve(null) }, timeoutMs)
    const fn = (d) => { clearTimeout(t); resolve(d) }
    sock.once(ev, fn)
  })
}

describe('Round 3 Prompt H: Guest identity-only bans, requireLogin setting, TRUST_PROXY socket parity, login IP spray limit, capabilities cache, runner hardening & API limit floor', () => {
  it('H.1: Guest ban targets guest:uuid only (innocent same-IP+UA guests stay allowed), Require login blocks guests, and sockets honor TRUST_PROXY', async (t) => {
    const dbPath = createTempDbPath('collabos-r3-ph1')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      TRUST_PROXY: '1',
      MAX_PASSWORD_ATTEMPTS_PER_MIN: '3',
    })
    t.after(() => srv.stop())

    const admin = await loginAdmin(srv.baseUrl)
    const stu = await setupUser(srv.baseUrl, admin.cookies, { username: 'AuthStuH1', email: 'authstuh1@test.local', role: 'student' })

    // Host guest creates open pairing room
    const hostG = extractCookies(await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.1', 'User-Agent': 'SharedLabBrowser/1.0' },
      body: JSON.stringify({ username: 'HostGuestH1' }),
    }))
    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: hostG.headerString,
        'X-CSRF-Token': hostG.jar.collabos_csrf || '',
        'X-Forwarded-For': '198.51.100.1',
      },
      body: JSON.stringify({ name: 'SchoolLabPairing', mode: 'pairing' }),
    })).json()

    const badG = extractCookies(await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.2', 'User-Agent': 'SharedLabBrowser/1.0' },
      body: JSON.stringify({ username: 'TrollGuestH1' }),
    }))
    const goodG = extractCookies(await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.2', 'User-Agent': 'SharedLabBrowser/1.0' },
      body: JSON.stringify({ username: 'InnocentGuestH1' }),
    }))

    const hostSock = await connectSocket(srv.baseUrl, { auth: { guestToken: hostG.jar.collabos_guest }, extraHeaders: { 'User-Agent': 'SharedLabBrowser/1.0', 'X-Forwarded-For': '198.51.100.1' } })
    const badSock1 = await connectSocket(srv.baseUrl, { auth: { guestToken: badG.jar.collabos_guest }, extraHeaders: { 'User-Agent': 'SharedLabBrowser/1.0', 'X-Forwarded-For': '198.51.100.2' } })
    t.after(() => { hostSock.disconnect(); badSock1.disconnect() })

    await Promise.all([
      new Promise(r => { hostSock.once('room-joined', r); hostSock.emit('join-room', { roomId }) }),
      new Promise(r => { badSock1.once('room-joined', r); badSock1.emit('join-room', { roomId }) }),
    ])

    const kickedEv = waitEvent(badSock1, 'kicked')
    hostSock.emit('host:kick', { targetSocketId: badSock1.id })
    assert.ok(await kickedEv)

    // Same kicked guest token -> blocked
    const badRetrySock = await connectSocket(srv.baseUrl, { auth: { guestToken: badG.jar.collabos_guest }, extraHeaders: { 'User-Agent': 'SharedLabBrowser/1.0', 'X-Forwarded-For': '198.51.100.2' } })
    t.after(() => badRetrySock.disconnect())
    const badKickedAgain = waitEvent(badRetrySock, 'kicked', 1500)
    badRetrySock.emit('join-room', { roomId })
    assert.ok(await badKickedAgain, 'Same kicked guest:uuid must remain banned')

    // Innocent DIFFERENT guest with identical IP + UA -> MUST be allowed
    const goodSock = await connectSocket(srv.baseUrl, { auth: { guestToken: goodG.jar.collabos_guest }, extraHeaders: { 'User-Agent': 'SharedLabBrowser/1.0', 'X-Forwarded-For': '198.51.100.2' } })
    t.after(() => goodSock.disconnect())
    const goodJoined = waitEvent(goodSock, 'room-joined', 1500)
    goodSock.emit('join-room', { roomId })
    assert.equal((await goodJoined)?.roomId, roomId, 'Different guest on same IP+UA must NOT be collateral-banned')

    // Host enables "Require login" -> guest kicked / blocked, registered student allowed
    const rlChanged = waitEvent(hostSock, 'room:require-login-changed')
    const goodEvicted = waitEvent(goodSock, 'kicked', 1500)
    hostSock.emit('host:set-require-login', { enabled: true })
    assert.equal((await rlChanged)?.enabled, true)
    assert.ok(await goodEvicted, 'Connected guest should be removed when host enables Require login')

    const newGuestJoinSock = await connectSocket(srv.baseUrl, { auth: { guestToken: goodG.jar.collabos_guest } })
    t.after(() => newGuestJoinSock.disconnect())
    const guestBlocked = waitEvent(newGuestJoinSock, 'room-error', 1500)
    newGuestJoinSock.emit('join-room', { roomId })
    assert.match((await guestBlocked)?.message || '', /sign|login|account/i, 'Require login must block guests')

    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => stuSock.disconnect())
    const stuJoined = waitEvent(stuSock, 'room-joined', 1500)
    stuSock.emit('join-room', { roomId })
    assert.equal((await stuJoined)?.roomId, roomId, 'Signed-in account remains allowed under Require login')

    // TRUST_PROXY parity: 3 wrong socket password attempts from X-Forwarded-For 198.51.100.80 shares bucket with HTTP verify-password on same X-Forwarded-For
    const { roomId: pwRoomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stu.cookies.headerString, 'X-CSRF-Token': stu.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'ProxyParityPw', mode: 'pairing', password: 'correct-pw' }),
    })).json()

    const sPwSock = await connectSocket(srv.baseUrl, { extraHeaders: { 'X-Forwarded-For': '198.51.100.80' } })
    t.after(() => sPwSock.disconnect())
    for (let i = 0; i < 3; i++) {
      const pInv = waitEvent(sPwSock, 'password-invalid', 1200)
      sPwSock.emit('join-room', { roomId: pwRoomId, username: 'PwProbe', password: 'wrong' })
      await pInv
    }
    // HTTP verify-password from SAME forwarded IP must hit 429 immediately!
    const http429 = await fetch(`${srv.baseUrl}/api/rooms/${pwRoomId}/verify-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.80' },
      body: JSON.stringify({ password: 'wrong' }),
    })
    assert.equal(http429.status, 429, 'Socket and HTTP rate limits must honor TRUST_PROXY consistently')
  })

  it('H.2 & H.5: Per-IP login limiter blocks password spraying (50/15m across accounts), and RATE_LIMIT_API_MAX honors values < 600 with startup warning', async (t) => {
    const dbPath = createTempDbPath('collabos-r3-ph25')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      TRUST_PROXY: '1',
      RATE_LIMIT_API_MAX: '25',
    })
    t.after(() => srv.stop())

    assert.match(srv.getLogs(), /RATE_LIMIT_API_MAX.*(?:<|below)\s*100/i, 'Server startup should warn when RATE_LIMIT_API_MAX < 100')

    // Per-IP login spraying across 50 different accounts -> 51st must return 429 JSON
    for (let i = 0; i < 50; i++) {
      const r = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.77' },
        body: JSON.stringify({ identifier: `spray_${i}@test.local`, password: 'WrongPassword!' }),
      })
      assert.equal(r.status, 401, `Attempt ${i + 1} should return 401`)
    }
    const spray51 = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.77' },
      body: JSON.stringify({ identifier: 'spray_50@test.local', password: 'WrongPassword!' }),
    })
    assert.equal(spray51.status, 429, '51st sprayed login across accounts from same IP must return 429')
    const sprayBody = await spray51.json()
    assert.ok(typeof sprayBody.error === 'string' && Number(sprayBody.retryAfterSeconds) > 0)

    // Exact RATE_LIMIT_API_MAX=25 enforcement
    for (let i = 0; i < 25; i++) {
      const r = await fetch(`${srv.baseUrl}/api/capabilities`, {
        headers: { 'X-Forwarded-For': '203.0.113.99' },
      })
      assert.equal(r.status, 200)
    }
    const api26 = await fetch(`${srv.baseUrl}/api/capabilities`, {
      headers: { 'X-Forwarded-For': '203.0.113.99' },
    })
    assert.equal(api26.status, 429, 'RATE_LIMIT_API_MAX=25 must limit at 25 instead of forcing floor 600')
  })

  it('H.3 & H.4: /api/capabilities caches 30s; insecure public http:// RUNNER_URL refuses startup; runner respects RUNNER_HOST, RUNNER_REQUIRE_HEALTH_AUTH & max concurrency', async (t) => {
    // 1. Refuse insecure public http:// RUNNER_URL
    const badHttp = await spawnExpectExit({
      RUNNER_URL: 'http://8.8.8.8:5050',
      RUNNER_SECRET: 'runner-secret-at-least-16-chars',
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
    }, 6000)
    assert.equal(badHttp.timedOut, false)
    assert.notEqual(badHttp.code, 0, 'Public http:// RUNNER_URL must refuse startup')

    const badHost = await spawnExpectExit({
      RUNNER_URL: 'http://runner.public.example.com:5050',
      RUNNER_SECRET: 'runner-secret-at-least-16-chars',
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
    }, 6000)
    assert.equal(badHost.timedOut, false)
    assert.notEqual(badHost.code, 0, 'Public hostname http:// RUNNER_URL must refuse startup')

    // 2. Test 30s cache on /api/capabilities using a counting mock health server
    let healthHits = 0
    const mockHealth = http.createServer((req, res) => {
      if (req.url === '/health') healthHits++
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true, executionAvailable: true }))
    })
    await new Promise(r => mockHealth.listen(0, '127.0.0.1', r))
    t.after(() => new Promise(r => mockHealth.close(r)))

    const dbPath = createTempDbPath('collabos-r3-ph3')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      RUNNER_URL: `http://127.0.0.1:${mockHealth.address().port}`,
      RUNNER_SECRET: 'runner-secret-at-least-16-chars',
    })
    t.after(() => srv.stop())

    for (let i = 0; i < 6; i++) {
      const res = await fetch(`${srv.baseUrl}/api/capabilities`)
      assert.equal(res.status, 200)
      assert.equal((await res.json()).executionAvailable, true)
    }
    assert.equal(healthHits, 1, '6 /api/capabilities requests within 30s should invoke health check only once')

    // 3. Test backend/runner/server.js binding, RUNNER_REQUIRE_HEALTH_AUTH=1, and RUNNER_MAX_CONCURRENT=2
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'collabos-r3-runner-'))
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }))
    const slowMockDocker = path.join(tmpDir, 'slow-docker.sh')
    fs.writeFileSync(slowMockDocker, `#!/usr/bin/env bash
if [ "$1" = "info" ]; then exit 0; fi
sleep 0.5
echo "MOCK_DONE"
`, { mode: 0o755 })

    const runnerPort = await getFreePort()
    const rSecret = 'runner-prompt-h-secret-123456'
    const runnerChild = spawn(process.execPath, [path.join(BACKEND_DIR, 'runner', 'server.js')], {
      cwd: BACKEND_DIR,
      env: {
        ...process.env,
        RUNNER_PORT: String(runnerPort),
        RUNNER_HOST: '127.0.0.1',
        RUNNER_SECRET: rSecret,
        RUNNER_REQUIRE_HEALTH_AUTH: '1',
        RUNNER_MAX_CONCURRENT: '2',
        DOCKER_BIN: slowMockDocker,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    t.after(() => { if (runnerChild.exitCode === null) runnerChild.kill('SIGKILL') })

    const runnerUrl = `http://127.0.0.1:${runnerPort}`
    // Wait until runner accepts /health with auth
    const deadline = Date.now() + 5000
    let unauthStatus = 0
    while (Date.now() < deadline) {
      try {
        const r = await fetch(`${runnerUrl}/health`)
        unauthStatus = r.status
        break
      } catch {}
      await new Promise(r => setTimeout(r, 80))
    }
    assert.equal(unauthStatus, 401, 'Runner /health must require auth when RUNNER_REQUIRE_HEALTH_AUTH=1')

    const authedHealth = await fetch(`${runnerUrl}/health`, {
      headers: { Authorization: `Bearer ${rSecret}` },
    })
    assert.equal(authedHealth.status, 200)

    // Send 3 concurrent /execute calls (max concurrent = 2 -> 3rd must return 429)
    const runReq = () => fetch(`${runnerUrl}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rSecret}` },
      body: JSON.stringify({ code: 'console.log(1)', language: 'javascript', stdin: '' }),
    })
    const [res1, res2, res3] = await Promise.all([runReq(), runReq(), runReq()])
    const statuses = [res1.status, res2.status, res3.status].sort((a, b) => a - b)
    assert.deepEqual(statuses, [200, 200, 429], 'Runner must cap parallel runs at RUNNER_MAX_CONCURRENT')
  })

  it('H.6 & H.7: Cleanup interval purges stale rate/proctor buckets and EditorPage shows offline banner to hosts', () => {
    const serverSrc = fs.readFileSync(path.join(BACKEND_DIR, 'server.js'), 'utf8')
    assert.match(serverSrc, /cleanupTransientBuckets|proctorEventBuckets\.delete|interviewTestLastRun\.delete/, 'Must periodically clean up interviewTestLastRun & proctorEventBuckets')

    const editorPageSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'src', 'pages', 'EditorPage.jsx'), 'utf8')
    assert.match(editorPageSrc, /isHost\s*&&\s*!.*executionAvailable/, 'Host banner must be shown when executionAvailable is false')
  })
})

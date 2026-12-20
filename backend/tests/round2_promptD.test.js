import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import http from 'http'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { startTestServer, connectSocket, createTempDbPath, cleanupDbFiles, BACKEND_DIR } from './helpers/testServer.js'

const TEST_JWT_SECRET = 'super-secret-test-jwt-key-32-chars-minimum!'
const TEST_ADMIN_PASS = 'AuditAdminPass!2026'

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

describe('Round 2 Prompt D: Assignments due_at/allowLate, interview tests RBAC+limit, Yjs awareness RO/embed drop, proctor/paste sanitization+limit, 4KB harness cap', () => {
  it('D.1: assignments:upsert validates ISO dueAt, assignments:submit blocks past due_at unless allowLate=true', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-pd1')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const admin = await loginAdmin(srv.baseUrl)
    const prof = await setupUser(srv.baseUrl, admin.cookies, { username: 'ProfPD1', email: 'profpd1@test.local', role: 'teacher' })
    const stu = await setupUser(srv.baseUrl, admin.cookies, { username: 'StuPD1', email: 'stupd1@test.local', role: 'student' })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'AssignRoom', mode: 'teaching' }),
    })).json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => { profSock.disconnect(); stuSock.disconnect() })

    await Promise.all([
      new Promise(r => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) }),
      new Promise(r => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) }),
    ])

    // 1. Invalid dueAt date must be rejected at upsert
    const badErr = waitEvent(profSock, 'room-error', 1200)
    profSock.emit('assignments:upsert', { title: 'Bad Date HW', dueAt: 'not-a-valid-date' })
    const badRes = await badErr
    assert.match(badRes?.message || '', /due|date|iso/i, 'Invalid ISO dueAt must emit error')

    // 2. Past dueAt (2020-01-01) with allowLate false -> submit rejected
    const list1Promise = waitEvent(profSock, 'assignments:list')
    profSock.emit('assignments:upsert', { title: 'Strict HW', dueAt: '2020-01-01T00:00:00Z', allowLate: false })
    const list1 = await list1Promise
    const strictAssign = list1.assignments.find(a => a.title === 'Strict HW')
    assert.ok(strictAssign)

    const lateErrPromise = waitEvent(stuSock, 'room-error', 1200)
    stuSock.emit('assignments:submit', { assignmentId: strictAssign.id, files: [{ name: 'a.js', content: '1' }], notes: 'late' })
    const lateErr = await lateErrPromise
    assert.match(lateErr?.message || '', /due|late|passed/i, 'Past due assignment without allowLate must reject submission')

    // 3. Same past dueAt updated with allowLate: true -> submit allowed
    const list2Promise = waitEvent(profSock, 'assignments:list')
    profSock.emit('assignments:upsert', { id: strictAssign.id, title: 'Strict HW', dueAt: '2020-01-01T00:00:00Z', allowLate: true })
    await list2Promise

    const subOkPromise = waitEvent(stuSock, 'assignments:submitted', 1500)
    stuSock.emit('assignments:submit', { assignmentId: strictAssign.id, files: [{ name: 'a.js', content: '1' }], notes: 'ok late' })
    const subOk = await subOkPromise
    assert.equal(subOk?.assignmentId, strictAssign.id, 'Late submission must succeed when allowLate=true')
  })

  it('D.2: interview:run-prompt-tests restricts to host or candidate, enforces 1-per-5s rate limit, and never leaks hidden tests', async (t) => {
    const runnerSecret = 'runner-promptd-secret-value-123456'
    const mockRunner = http.createServer(async (req, res) => {
      let body = ''
      for await (const c of req) body += c
      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, executionAvailable: true }))
        return
      }
      if (req.url === '/run-tests') {
        const parsed = JSON.parse(body)
        const results = parsed.testCases.map((tc) => ({
          id: tc.id,
          passed: true,
          isHidden: !!tc.isHidden,
          input: tc.isHidden && !parsed.includeHiddenDetails ? '[Hidden]' : tc.input,
          expectedOutput: tc.isHidden && !parsed.includeHiddenDetails ? '[Hidden]' : tc.expectedOutput,
          actualOutput: tc.isHidden && !parsed.includeHiddenDetails ? '[Passed]' : tc.expectedOutput,
          stderr: tc.isHidden ? (parsed.includeHiddenDetails ? 'SECRET_STDERR_DETAIL' : '') : '',
          executionTime: 5,
        }))
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ passed: results.length, total: results.length, compileError: null, results }))
      }
    })
    await new Promise(r => mockRunner.listen(0, '127.0.0.1', r))
    t.after(() => new Promise(r => mockRunner.close(r)))
    const runnerPort = mockRunner.address().port

    const dbPath = createTempDbPath('collabos-r2-pd2')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      RUNNER_URL: `http://127.0.0.1:${runnerPort}`,
      RUNNER_SECRET: runnerSecret,
    })
    t.after(() => srv.stop())

    const admin = await loginAdmin(srv.baseUrl)
    const hostProf = await setupUser(srv.baseUrl, admin.cookies, { username: 'HostProfD2', email: 'hostd2@test.local', role: 'teacher' })
    const observerProf = await setupUser(srv.baseUrl, admin.cookies, { username: 'ObsProfD2', email: 'obsd2@test.local', role: 'teacher' })
    const candStu = await setupUser(srv.baseUrl, admin.cookies, { username: 'CandStuD2', email: 'candd2@test.local', role: 'student' })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: hostProf.cookies.headerString, 'X-CSRF-Token': hostProf.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'IntRoom', mode: 'interview' }),
    })).json()

    const hostSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: hostProf.cookies.headerString } })
    const obsSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: observerProf.cookies.headerString } })
    const candSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: candStu.cookies.headerString } })
    t.after(() => { hostSock.disconnect(); obsSock.disconnect(); candSock.disconnect() })

    await Promise.all([
      new Promise(r => { hostSock.once('room-joined', r); hostSock.emit('join-room', { roomId }) }),
      new Promise(r => { obsSock.once('room-joined', r); obsSock.emit('join-room', { roomId }) }),
      new Promise(r => { candSock.once('room-joined', r); candSock.emit('join-room', { roomId }) }),
    ])

    const pushed = waitEvent(candSock, 'interview:prompt-updated')
    hostSock.emit('interview:push-prompt', {
      prompt: {
        id: 'p-d2',
        title: 'Task',
        description: 'Solve',
        language: 'javascript',
        starterCode: '//',
        testCases: [
          { id: 'v1', input: '1', expectedOutput: '1', isHidden: false },
          { id: 'h1', input: 'SECRET_H_IN', expectedOutput: 'SECRET_H_OUT', isHidden: true },
        ],
      },
    })
    await pushed

    // Non-host observer teacher must be rejected
    const obsErrP = waitEvent(obsSock, 'interview:test-results', 1200)
    const obsRoomErrP = waitEvent(obsSock, 'room-error', 1200)
    obsSock.emit('interview:run-prompt-tests', { code: 'console.log(1)', language: 'javascript' })
    const [obsRes, obsRoomErr] = await Promise.all([obsErrP, obsRoomErrP])
    assert.ok(obsRes?.error || obsRoomErr?.message, 'Non-host observer must not be allowed to run interview prompt tests')

    // Host runs -> candidate must NOT see SECRET_H_OUT or SECRET_STDERR_DETAIL
    const candResFromHost = waitEvent(candSock, 'interview:test-results', 1500)
    hostSock.emit('interview:run-prompt-tests', { code: 'console.log(1)', language: 'javascript' })
    const cView = await candResFromHost
    const serializedCView = JSON.stringify(cView)
    assert.ok(!serializedCView.includes('SECRET_H_OUT'), 'Candidate must never receive hidden expected/actual output')
    assert.ok(!serializedCView.includes('SECRET_STDERR_DETAIL'), 'Candidate must never receive raw hidden stderr')

    // Candidate 1st run -> succeeds; immediate 2nd run within 5s -> rate limited
    const c1P = waitEvent(candSock, 'interview:test-results', 1500)
    candSock.emit('interview:run-prompt-tests', { code: 'console.log(1)', language: 'javascript' })
    const c1 = await c1P
    assert.equal(c1?.passed, 2)

    const c2P = waitEvent(candSock, 'interview:test-results', 1500)
    candSock.emit('interview:run-prompt-tests', { code: 'console.log(1)', language: 'javascript' })
    const c2 = await c2P
    assert.match(c2?.error || '', /wait|second|limit|rate/i, '2nd run within 5s must be rejected')
  })

  it('D.3: Yjs drops awareness-update for read-only and embed sockets', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-pd3')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const admin = await loginAdmin(srv.baseUrl)
    const prof = await setupUser(srv.baseUrl, admin.cookies, { username: 'ProfPD3', email: 'profpd3@test.local', role: 'teacher' })
    const stu = await setupUser(srv.baseUrl, admin.cookies, { username: 'StuPD3', email: 'stupd3@test.local', role: 'student' })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'AwareRoom', mode: 'teaching' }),
    })).json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => { profSock.disconnect(); stuSock.disconnect() })

    await Promise.all([
      new Promise(r => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) }),
      new Promise(r => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) }),
    ])

    const embedChanged = waitEvent(stuSock, 'room:embed-changed')
    profSock.emit('host:set-embed', { enabled: true })
    await embedChanged

    const profYjs = await connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuYjs = await connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: stu.cookies.headerString } })
    const embedYjs = await connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { auth: { isEmbed: true } })
    t.after(() => { profYjs.disconnect(); stuYjs.disconnect(); embedYjs.disconnect() })

    let receivedFromRO = false
    const handler = () => { receivedFromRO = true }
    profYjs.on('awareness-update', handler)

    // Minimal valid y-protocols awareness update encoding 1 client with state {"fake":1}
    const fakeUpdate = Buffer.from([1, 1, 1, 10, 123, 34, 102, 97, 107, 101, 34, 58, 49, 125])
    stuYjs.emit('awareness-update', fakeUpdate)
    embedYjs.emit('awareness-update', fakeUpdate)
    await new Promise(r => setTimeout(r, 300))
    profYjs.off('awareness-update', handler)

    assert.equal(receivedFromRO, false, 'awareness-update from read-only or embed sockets must be dropped')

    // When host grants write access, student awareness-update IS delivered
    const writeGrant = waitEvent(stuSock, 'write-access-changed')
    profSock.emit('host:grant-write', { targetSocketId: stuSock.id, grant: true })
    await writeGrant
    const okPromise = waitEvent(profYjs, 'awareness-update', 1200)
    stuYjs.emit('awareness-update', fakeUpdate)
    assert.ok(await okPromise, 'awareness-update from write-enabled student must still be delivered')
  })

  it('D.4: exam:proctor-event & interview:paste-attempt sanitize control chars, cap 200 chars, and enforce 30/min limit', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-pd4')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const admin = await loginAdmin(srv.baseUrl)
    const prof = await setupUser(srv.baseUrl, admin.cookies, { username: 'ProfPD4', email: 'profpd4@test.local', role: 'teacher' })
    const stu = await setupUser(srv.baseUrl, admin.cookies, { username: 'StuPD4', email: 'stupd4@test.local', role: 'student' })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'ProctorRoom', mode: 'exam' }),
    })).json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => { profSock.disconnect(); stuSock.disconnect() })

    await Promise.all([
      new Promise(r => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) }),
      new Promise(r => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) }),
    ])

    const alerts = []
    profSock.on('exam:proctor-alert', (a) => alerts.push(a))

    stuSock.emit('exam:proctor-event', {
      eventType: 'tab_switch',
      details: `Bad\n\r\t\x1b[31m\x00Details-${'Z'.repeat(300)}`,
    })
    await new Promise(r => setTimeout(r, 250))
    assert.equal(alerts.length, 1)
    assert.ok(alerts[0].details.length <= 200, `Details must be <= 200 chars, got ${alerts[0].details.length}`)
    assert.ok(!/[\u0000-\u001F\u007F-\u009F]/.test(alerts[0].details), 'Details must strip all control characters')

    // Send 35 more proctor events -> total delivered capped at 30/min
    for (let i = 0; i < 35; i++) {
      stuSock.emit('exam:proctor-event', { eventType: 'window_blur', details: `blur-${i}` })
    }
    await new Promise(r => setTimeout(r, 400))
    assert.equal(alerts.length, 30, `Proctor events must cap at 30/min, got ${alerts.length}`)

    // Verify paste-attempt sanitization & independent or shared cap on interview room
    const stu2 = await setupUser(srv.baseUrl, admin.cookies, { username: 'Stu2PD4', email: 'stu2pd4@test.local', role: 'student' })
    const { roomId: intRoomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'PasteIntRoom', mode: 'interview' }),
    })).json()
    const prof2Sock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stu2Sock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu2.cookies.headerString } })
    t.after(() => { prof2Sock.disconnect(); stu2Sock.disconnect() })
    await Promise.all([
      new Promise(r => { prof2Sock.once('room-joined', r); prof2Sock.emit('join-room', { roomId: intRoomId }) }),
      new Promise(r => { stu2Sock.once('room-joined', r); stu2Sock.emit('join-room', { roomId: intRoomId }) }),
    ])

    const pasteAlerts = []
    prof2Sock.on('interview:paste-alert', (a) => pasteAlerts.push(a))
    stu2Sock.emit('interview:paste-attempt', { fileName: `f\n\x00\x1b${'A'.repeat(250)}` })
    await new Promise(r => setTimeout(r, 200))
    assert.equal(pasteAlerts.length, 1)
    assert.ok(!/[\u0000-\u001F\u007F-\u009F]/.test(pasteAlerts[0].fileName || ''))
    assert.ok((pasteAlerts[0].fileName || '').length <= 200)
  })

  it('D.5: Test runner scales output cap by test count and truncates each stdout to 4KB inside harness (50 large outputs succeed)', async (t) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'collabos-mockdocker-'))
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }))
    const fakeDocker = path.join(tmpDir, 'mock-docker.sh')
    // Fake docker CLI executes the harness inside an isolated temp /work dir without requiring Docker daemon
    fs.writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -e
WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT
SHELL_CMD="\${@: -1}"
EXEC_DIR="$WORKDIR/work"
mkdir -p "$EXEC_DIR"
# Decode harness into $WORKDIR/runner.js and rewrite /work -> $EXEC_DIR cleanly
node -e '
  const fs = require("fs");
  const cmd = process.argv[1];
  const m = cmd.match(/printf .*?(\\x27|'"'"')([A-Za-z0-9+/=]+)\\1/);
  const src = Buffer.from(m[2], "base64").toString("utf8").replaceAll("/work", process.argv[2]);
  fs.writeFileSync(process.argv[3], src);
' "$SHELL_CMD" "$EXEC_DIR" "$WORKDIR/runner.js"
exec node "$WORKDIR/runner.js"
`, { mode: 0o755 })

    process.env.DOCKER_BIN = fakeDocker
    t.after(() => { delete process.env.DOCKER_BIN })

    const { runTestCases } = await import(`../execution.js?bust=${Date.now()}`)

    const tests = Array.from({ length: 50 }, (_, i) => ({
      id: `tc-${i}`,
      input: '',
      expectedOutput: 'Y'.repeat(4096),
      isHidden: false,
    }))
    // Each test prints 20KB stdout -> old 32KB slice * 50 = 1.6MB > 512KB cap; new 4KB slice * 50 = ~205KB < dynamic cap
    const result = await runTestCases({
      code: 'console.log("Y".repeat(20000))',
      language: 'javascript',
      testCases: tests,
      includeHiddenDetails: true,
    })

    assert.equal(result.compileError, null, `50 heavy-stdout tests must not hit output cap: ${result.compileError}`)
    assert.equal(result.results.length, 50)
    assert.ok(result.results.every(r => r.actualOutput.length <= 4096), 'Each test stdout must be truncated to <= 4KB')
    assert.equal(result.passed, 50, 'All 50 truncated-to-4KB tests should pass cleanly')
  })
})

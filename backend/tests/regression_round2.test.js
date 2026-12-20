import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import { startTestServer, connectSocket, createTempDbPath, cleanupDbFiles } from './helpers/testServer.js'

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

function waitEvent(sock, ev, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const t = setTimeout(() => { sock.off(ev, fn); resolve(null) }, timeoutMs)
    const fn = (d) => { clearTimeout(t); resolve(d) }
    sock.once(ev, fn)
  })
}

describe('Prompt F: Audit Round 2 Regression Gate', () => {
  it('1. Join a nonexistent room id -> error, nothing created', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-f1')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const gRes = await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'GateGuest1' }),
    })
    const gCookies = extractCookies(gRes)
    const sock = await connectSocket(srv.baseUrl, { auth: { guestToken: gCookies.jar.collabos_guest } })
    t.after(() => sock.disconnect())

    const errPromise = waitEvent(sock, 'room-error', 1500)
    sock.emit('join-room', { roomId: 'does-not-exist-room-42' })
    const err = await errPromise
    assert.match(err?.message || '', /not found/i)

    const httpCheck = await fetch(`${srv.baseUrl}/api/rooms/does-not-exist-room-42`)
    assert.equal(httpCheck.status, 404)
  })

  it('2 & 3. Student overview before release shows no MCQ score, and 6th MCQ attempt is rejected', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-f23')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const admin = await loginAdmin(srv.baseUrl)
    const prof = await setupUser(srv.baseUrl, admin.cookies, { username: 'GateProf2', email: 'gprof2@test.local', role: 'teacher' })
    const stu = await setupUser(srv.baseUrl, admin.cookies, { username: 'GateStu2', email: 'gstu2@test.local', role: 'student' })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'GateExam', mode: 'exam' }),
    })).json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => { profSock.disconnect(); stuSock.disconnect() })

    await Promise.all([
      new Promise(r => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) }),
      new Promise(r => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) }),
    ])

    const cfgUp = waitEvent(profSock, 'exam:state')
    profSock.emit('exam:configure', { title: 'Gate Exam', durationMinutes: 30, attemptLimit: 5 })
    await cfgUp

    const qUp = waitEvent(profSock, 'exam:state')
    profSock.emit('exam:upsert-question', {
      type: 'mcq',
      title: 'Gate MCQ',
      prompt: '1+1=?',
      options: ['1', '2', '3', '4'],
      correctOption: 1,
      points: 10,
    })
    const st1 = await qUp
    const qId = st1.questions[0].id

    const activeP = waitEvent(stuSock, 'exam:state')
    profSock.emit('exam:lifecycle', { action: 'start' })
    await activeP

    for (let attempt = 0; attempt < 5; attempt++) {
      const subP = waitEvent(stuSock, 'exam:submitted', 1500)
      stuSock.emit('exam:submit', { questionId: qId, selectedOption: attempt % 4 })
      const sub = await subP
      assert.equal(sub?.resultsPending, true)
      assert.equal(sub?.score, undefined)
    }

    // Student overview before results release must show no MCQ score
    const ov = await (await fetch(`${srv.baseUrl}/api/student/overview`, {
      headers: { Cookie: stu.cookies.headerString },
    })).json()
    assert.ok(ov.examMarks.length >= 1)
    for (const row of ov.examMarks) {
      assert.equal(row.score, null, 'Overview must hide MCQ score before release')
      assert.equal(row.resultsPending, true)
    }

    // 6th MCQ attempt must be rejected
    const err6P = waitEvent(stuSock, 'room-error', 1500)
    stuSock.emit('exam:submit', { questionId: qId, selectedOption: 1 })
    const err6 = await err6P
    assert.match(err6?.message || '', /attempt limit|maximum/i)
  })

  it('4. Late assignment rejected', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-f4')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const admin = await loginAdmin(srv.baseUrl)
    const prof = await setupUser(srv.baseUrl, admin.cookies, { username: 'GateProf4', email: 'gprof4@test.local', role: 'teacher' })
    const stu = await setupUser(srv.baseUrl, admin.cookies, { username: 'GateStu4', email: 'gstu4@test.local', role: 'student' })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'GateAssign', mode: 'teaching' }),
    })).json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => { profSock.disconnect(); stuSock.disconnect() })

    await Promise.all([
      new Promise(r => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) }),
      new Promise(r => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) }),
    ])

    const listP = waitEvent(stuSock, 'assignments:list')
    profSock.emit('assignments:upsert', { title: 'Expired HW', dueAt: '2020-01-01T00:00:00Z' })
    const list = await listP
    const assignId = list.assignments[0].id

    const errP = waitEvent(stuSock, 'room-error', 1500)
    stuSock.emit('assignments:submit', { assignmentId: assignId, files: [{ name: 'hw.js', content: 'console.log(1)' }], notes: '' })
    const err = await errP
    assert.match(err?.message || '', /due|late|passed/i)
  })

  it('5. Kicked guest cannot rejoin with new guest token', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-f5')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const hostG = extractCookies(await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'HostGateUA/1.0' },
      body: JSON.stringify({ username: 'HostGate5' }),
    }))
    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: hostG.headerString, 'X-CSRF-Token': hostG.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'GateBanRoom', mode: 'pairing' }),
    })).json()

    const badG1 = extractCookies(await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'BadGuestGateUA/1.0' },
      body: JSON.stringify({ username: 'BadGuest1' }),
    }))

    const hostSock = await connectSocket(srv.baseUrl, { auth: { guestToken: hostG.jar.collabos_guest }, extraHeaders: { 'User-Agent': 'HostGateUA/1.0' } })
    const badSock1 = await connectSocket(srv.baseUrl, { auth: { guestToken: badG1.jar.collabos_guest }, extraHeaders: { 'User-Agent': 'BadGuestGateUA/1.0' } })
    t.after(() => { hostSock.disconnect(); badSock1.disconnect() })

    await Promise.all([
      new Promise(r => { hostSock.once('room-joined', r); hostSock.emit('join-room', { roomId }) }),
      new Promise(r => { badSock1.once('room-joined', r); badSock1.emit('join-room', { roomId }) }),
    ])

    const k1 = waitEvent(badSock1, 'kicked')
    hostSock.emit('host:kick', { targetSocketId: badSock1.id })
    assert.ok(await k1)

    // Re-minting guest token with new username while presenting same guest cookie preserves guest:uuid and remains banned
    const badG2 = extractCookies(await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: badG1.headerString,
        'User-Agent': 'BadGuestGateUA/1.0',
      },
      body: JSON.stringify({ username: 'BadGuestRenamed' }),
    }))
    const badSock2 = await connectSocket(srv.baseUrl, { auth: { guestToken: badG2.jar.collabos_guest }, extraHeaders: { 'User-Agent': 'BadGuestGateUA/1.0' } })
    t.after(() => badSock2.disconnect())

    const k2 = waitEvent(badSock2, 'kicked', 1500)
    badSock2.emit('join-room', { roomId })
    assert.ok(await k2, 'Kicked guest must remain banned across name change on the same guest:uuid')
  })

  it('6. 40 login attempts -> 429 JSON', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-f6')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    let saw429Json = false
    for (let i = 0; i < 40; i++) {
      const res = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'target40@test.local', password: 'WrongPassword!' }),
      })
      if (res.status === 429) {
        const body = await res.json()
        assert.ok(typeof body.error === 'string' && Number(body.retryAfterSeconds) > 0)
        saw429Json = true
      }
    }
    assert.equal(saw429Json, true, '40 repeated login attempts must produce JSON 429')
  })

  it('7. Admin cannot demote self', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-f7')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const admin = await loginAdmin(srv.baseUrl)
    const res = await fetch(`${srv.baseUrl}/api/admin/users/${admin.user.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookies.headerString,
        'X-CSRF-Token': admin.cookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ role: 'student' }),
    })
    assert.equal(res.status, 400)
  })

  it('8. SIGTERM flushes snapshot (spawn server, edit, kill, restart, check content)', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-f8')
    t.after(() => cleanupDbFiles(dbPath))
    const srv1 = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    let srv1Exited = false
    t.after(async () => { if (!srv1Exited) await srv1.stop() })

    const g1 = extractCookies(await fetch(`${srv1.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'SigHost8' }),
    }))
    const { roomId } = await (await fetch(`${srv1.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: g1.headerString, 'X-CSRF-Token': g1.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'GateSigtermRoom', mode: 'pairing' }),
    })).json()

    const m1 = await connectSocket(srv1.baseUrl, { extraHeaders: { Cookie: g1.headerString } })
    await new Promise(r => { m1.once('room-joined', r); m1.emit('join-room', { roomId }) })
    const y1 = await connectSocket(`${srv1.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: g1.headerString } })

    const doc1 = new Y.Doc()
    await new Promise((resolve) => {
      y1.emit('sync-step-1', Y.encodeStateVector(doc1), (upd) => {
        if (upd) Y.applyUpdate(doc1, new Uint8Array(upd))
        resolve()
      })
    })
    doc1.transact(() => {
      const files = doc1.getMap('files')
      const first = files.values().next().value
      first.insert(0, 'GATE_SIGTERM_PERSISTED')
    })
    y1.emit('sync-update', Y.encodeStateAsUpdate(doc1))
    await new Promise(r => setTimeout(r, 100))

    const exitP = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 9500)
      srv1.child.once('exit', (code) => { clearTimeout(timer); resolve(code) })
    })
    srv1.child.kill('SIGTERM')
    const exitCode = await exitP
    srv1Exited = true
    m1.disconnect()
    y1.disconnect()
    assert.equal(exitCode, 0)

    const srv2 = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv2.stop())
    const g2 = extractCookies(await fetch(`${srv2.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'SigReader8' }),
    }))
    const m2 = await connectSocket(srv2.baseUrl, { extraHeaders: { Cookie: g2.headerString } })
    t.after(() => m2.disconnect())
    await new Promise(r => { m2.once('room-joined', r); m2.emit('join-room', { roomId }) })
    const y2 = await connectSocket(`${srv2.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: g2.headerString } })
    t.after(() => y2.disconnect())

    const doc2 = new Y.Doc()
    await new Promise((resolve) => {
      y2.emit('sync-step-1', Y.encodeStateVector(doc2), (upd) => {
        if (upd) Y.applyUpdate(doc2, new Uint8Array(upd))
        resolve()
      })
    })
    const txt = Array.from(doc2.getMap('files').values()).map(v => v.toString()).join('\n')
    assert.ok(txt.includes('GATE_SIGTERM_PERSISTED'))
  })
})

import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import { startTestServer, connectSocket } from './helpers/testServer.js'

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

async function setupUser(baseUrl, adminCookies, { username, email, password, role }) {
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email, password, role }),
  })
  const regJson = await reg.json()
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

describe('Prompt 3: Unified canAccessRoom matrix, fork protection, checkpoint isolation, server-only mode/embed, password rate limits, CORS, upload hardening', () => {
  const cleanups = []

  after(async () => {
    for (const fn of cleanups) await fn().catch(() => {})
  })

  it('Table test: role x action x room mode access enforcement', async () => {
    const srv = await startTestServer({
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      ALLOWED_ORIGINS: 'http://allowed.example.com',
    })
    cleanups.push(() => srv.stop())

    const adminLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    })
    const adminCookies = extractCookies(adminLogin)

    const hostTeacher = await setupUser(srv.baseUrl, adminCookies, {
      username: 'HostProf', email: 'hostprof@example.com', password: 'Password123!', role: 'teacher',
    })
    const otherTeacher = await setupUser(srv.baseUrl, adminCookies, {
      username: 'OtherProf', email: 'otherprof@example.com', password: 'Password123!', role: 'teacher',
    })
    const student = await setupUser(srv.baseUrl, adminCookies, {
      username: 'StuMatrix', email: 'stumatrix@example.com', password: 'Password123!', role: 'student',
    })
    const guestCookies = extractCookies(await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'GuestMatrix' }),
    }))

    // Create a teaching room and an exam room owned by HostProf (with password!)
    const createRoom = async (mode, password) => {
      const r = await fetch(`${srv.baseUrl}/api/rooms`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: hostTeacher.cookies.headerString,
          'X-CSRF-Token': hostTeacher.cookies.jar.collabos_csrf || '',
        },
        body: JSON.stringify({ name: `matrix-${mode}`, mode, password }),
      })
      return (await r.json()).roomId
    }

    const teachingRoomId = await createRoom('teaching', 'teachpw123')
    const examRoomId = await createRoom('exam', 'exampw123')
    const pairingRoomId = await createRoom('pairing', 'pairpw123')

    // HostProf joins all 3 rooms, creates a checkpoint in teachingRoomId
    const hostSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: hostTeacher.cookies.headerString } })
    cleanups.push(async () => hostSock.close())

    await new Promise((resolve) => {
      hostSock.once('room-joined', resolve)
      hostSock.emit('join-room', { roomId: teachingRoomId, password: 'teachpw123' })
    })
    // Wait briefly so document loads, then save checkpoint
    const hostYjs = await connectSocket(`${srv.baseUrl}/yjs|${teachingRoomId}`, { extraHeaders: { Cookie: hostTeacher.cookies.headerString } })
    cleanups.push(async () => hostYjs.close())
    await new Promise((r) => setTimeout(r, 150))

    const cpSaved = await new Promise((resolve) => {
      hostSock.once('checkpoint:saved', resolve)
      hostSock.emit('checkpoint:save', { label: 'Teaching Secret Snapshot' })
    })

    // Host joins pairingRoomId so we can test cross-room checkpoint leak from pairingRoomId -> teachingRoomId!
    const hostPairSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: hostTeacher.cookies.headerString } })
    cleanups.push(async () => hostPairSock.close())
    await new Promise((resolve) => {
      hostPairSock.once('room-joined', resolve)
      hostPairSock.emit('join-room', { roomId: pairingRoomId, password: 'pairpw123' })
    })

    let crossRoomPreview = false
    hostPairSock.once('checkpoint:preview', () => { crossRoomPreview = true })
    hostPairSock.emit('checkpoint:preview', { checkpointId: cpSaved.id })
    await new Promise((r) => setTimeout(r, 200))
    assert.equal(crossRoomPreview, false, 'Checkpoint preview must verify checkpointId AND roomId')

    // Table matrix of HTTP actions
    const table = [
      // Stranger / non-member without password cannot fork ANY password room
      { label: 'otherTeacher forks password pairing room without password -> 403', actor: otherTeacher.cookies, url: `/api/rooms/${pairingRoomId}/fork`, body: {}, expectStatus: 403 },
      // Non-owner teacher even AFTER entering exam room password cannot fork exam room!
      { label: 'student forks exam room -> 403', actor: student.cookies, url: `/api/rooms/${examRoomId}/fork`, body: {}, expectStatus: 403 },
      // Guest cannot extract document or upload notes (requires user auth)
      { label: 'guest extracts document in pairing room -> 401', actor: guestCookies, url: `/api/rooms/${pairingRoomId}/extract-document`, body: { text: '1. Q?' }, expectStatus: 401 },
      // Student cannot extract exam questions
      { label: 'student extracts document -> 403', actor: student.cookies, url: `/api/rooms/${pairingRoomId}/extract-document`, body: { text: '1. Q?' }, expectStatus: 403 },
      // Owner teacher CAN fork own exam room, and fork copies password
      { label: 'hostTeacher forks own exam room -> 200', actor: hostTeacher.cookies, url: `/api/rooms/${examRoomId}/fork`, body: {}, expectStatus: 200 },
    ]

    let forkedExamRoomId = null
    for (const row of table) {
      const res = await fetch(`${srv.baseUrl}${row.url}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: row.actor.headerString,
          'X-CSRF-Token': row.actor.jar.collabos_csrf || '',
        },
        body: JSON.stringify(row.body),
      })
      assert.equal(res.status, row.expectStatus, `${row.label}: expected ${row.expectStatus}, got ${res.status}`)
      if (row.label.includes('hostTeacher forks own exam') && res.ok) {
        forkedExamRoomId = (await res.json()).newRoomId
      }
    }

    assert.ok(forkedExamRoomId, 'Fork of exam room by owner should succeed')
    const forkMeta = await (await fetch(`${srv.baseUrl}/api/rooms/${forkedExamRoomId}`)).json()
    assert.equal(forkMeta.hasPassword, true, 'Fork must copy source room password_hash')

    // Student joins teachingRoomId with password, verifies they cannot restore checkpoint in teaching mode
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: student.cookies.headerString } })
    cleanups.push(async () => stuSock.close())
    await new Promise((resolve) => {
      stuSock.once('room-joined', resolve)
      stuSock.emit('join-room', { roomId: teachingRoomId, password: 'teachpw123' })
    })

    // Grant temporary write access to student so readOnly is false, then test checkpoint:restore in teaching (host-only!)
    hostSock.emit('host:grant-write', { targetSocketId: stuSock.id, grant: true })
    await new Promise((r) => setTimeout(r, 100))

    let restored = false
    hostSock.once('checkpoint:restored', () => { restored = true })
    stuSock.emit('checkpoint:restore', { checkpointId: cpSaved.id })
    await new Promise((r) => setTimeout(r, 200))
    assert.equal(restored, false, 'Only host can restore save points in teaching/exam rooms')

    // Non-owner teacher joining exam room cannot fork exam room even after passing password
    const otherSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: otherTeacher.cookies.headerString } })
    cleanups.push(async () => otherSock.close())
    await new Promise((resolve) => {
      otherSock.once('room-joined', resolve)
      otherSock.emit('join-room', { roomId: examRoomId, password: 'exampw123' })
    })
    const nonOwnerFork = await fetch(`${srv.baseUrl}/api/rooms/${examRoomId}/fork`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: otherTeacher.cookies.headerString,
        'X-CSRF-Token': otherTeacher.cookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({}),
    })
    assert.equal(nonOwnerFork.status, 403, 'Non-owner must be blocked from forking exam rooms')
  })

  it('4. roomMode and publicEmbedEnabled cannot be changed via Yjs metadata (server-only through host events)', async () => {
    const srv = await startTestServer({ JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    cleanups.push(() => srv.stop())

    const adminLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    })
    const adminCookies = extractCookies(adminLogin)
    const tch = await setupUser(srv.baseUrl, adminCookies, {
      username: 'ModeProf', email: 'modeprof@example.com', password: 'Password123!', role: 'teacher',
    })
    const stu = await setupUser(srv.baseUrl, adminCookies, {
      username: 'ModeStu', email: 'modestu@example.com', password: 'Password123!', role: 'student',
    })

    const roomRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: tch.cookies.headerString,
        'X-CSRF-Token': tch.cookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'Meta Lock', mode: 'teaching' }),
    })
    const { roomId } = await roomRes.json()

    // Student joins teaching room and tries forging Yjs sync-update setting roomMode='pairing' & publicEmbedEnabled=true
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    cleanups.push(async () => stuSock.close())
    await new Promise((resolve) => {
      stuSock.once('room-joined', resolve)
      stuSock.emit('join-room', { roomId })
    })

    // Non-host also emits host:set-mode / host:set-embed -> ignored
    stuSock.emit('host:set-mode', { mode: 'pairing' })
    stuSock.emit('host:set-embed', { enabled: true })

    // Even a host Yjs doc metadata write must NOT mutate server roomMode or publicEmbedEnabled
    const tchSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: tch.cookies.headerString } })
    cleanups.push(async () => tchSock.close())
    await new Promise((resolve) => {
      tchSock.once('room-joined', resolve)
      tchSock.emit('join-room', { roomId })
    })
    const tchYjs = await connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: tch.cookies.headerString } })
    cleanups.push(async () => tchYjs.close())

    const maliciousDoc = new Y.Doc()
    maliciousDoc.getMap('metadata').set('roomMode', 'pairing')
    maliciousDoc.getMap('metadata').set('publicEmbedEnabled', true)
    const update = Y.encodeStateAsUpdate(maliciousDoc)
    tchYjs.emit('sync-update', update)
    await new Promise((r) => setTimeout(r, 250))

    const roomMeta = await (await fetch(`${srv.baseUrl}/api/rooms/${roomId}`, {
      headers: { Cookie: tch.cookies.headerString },
    })).json()
    assert.equal(roomMeta.mode, 'teaching', 'Yjs metadata write must NOT alter server room mode')
    assert.equal(roomMeta.publicEmbedEnabled, false, 'Yjs metadata write must NOT enable public embed')
  })

  it('5, 6 & 7. Password brute-force rate limit (REST & socket), strict CORS/Socket.IO origins, upload auth & file validation', async () => {
    const srv = await startTestServer({
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      ALLOWED_ORIGINS: 'http://allowed.example.com',
      MAX_PASSWORD_ATTEMPTS_PER_MIN: '3',
    })
    cleanups.push(() => srv.stop())

    const adminLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    })
    const adminCookies = extractCookies(adminLogin)

    const roomRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCookies.headerString,
        'X-CSRF-Token': adminCookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'Rate Room', mode: 'pairing', password: 'correct-password' }),
    })
    const { roomId } = await roomRes.json()

    // 6. CORS rejects disallowed origin on REST & Socket.IO
    const badCors = await fetch(`${srv.baseUrl}/api/rooms/${roomId}`, {
      headers: { Origin: 'https://evil.attacker.com' },
    })
    assert.equal(badCors.headers.get('access-control-allow-origin'), null, 'Disallowed origin must not get ACAO header')

    await assert.rejects(
      () => connectSocket(srv.baseUrl, { extraHeaders: { Origin: 'https://evil.attacker.com' } }),
      /./,
      'Socket.IO must reject disallowed Origin'
    )

    // 5. Rate limit password attempts on REST (limit 3) & Socket
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`${srv.baseUrl}/api/rooms/${roomId}/verify-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'wrong' }),
      })
      assert.equal(r.status, 401)
    }
    const blockedRest = await fetch(`${srv.baseUrl}/api/rooms/${roomId}/verify-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'correct-password' }),
    })
    assert.equal(blockedRest.status, 429, 'REST /verify-password must rate limit after max failures')

    // Socket password rate limit (new room)
    const r2Res = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCookies.headerString,
        'X-CSRF-Token': adminCookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'Sock Rate Room', mode: 'pairing', password: 'secret' }),
    })
    const r2Id = (await r2Res.json()).roomId
    const gCookies = extractCookies(await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'BruteGuesser' }),
    }))
    const gSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: gCookies.headerString } })
    cleanups.push(async () => gSock.close())

    let rateLimitedMsg = ''
    for (let i = 0; i < 5; i++) {
      const ev = await new Promise((resolve) => {
        const onInv = (d) => { gSock.off('room-error', onErr); resolve({ type: 'invalid', msg: d?.message }) }
        const onErr = (d) => { gSock.off('password-invalid', onInv); resolve({ type: 'error', msg: d?.message }) }
        gSock.once('password-invalid', onInv)
        gSock.once('room-error', onErr)
        gSock.emit('join-room', { roomId: r2Id, password: 'wrong' })
      })
      if (ev.type === 'error' && /too many|rate limit/i.test(ev.msg || '')) {
        rateLimitedMsg = ev.msg
        break
      }
    }
    assert.match(rateLimitedMsg, /too many|rate limit/i, 'Socket join-room must rate limit repeated wrong passwords')

    // 7. Upload route rejects unauthenticated user & invalid file types
    const unauthForm = new FormData()
    unauthForm.append('file', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt')
    const unauthUp = await fetch(`${srv.baseUrl}/api/rooms/${roomId}/notes/upload`, {
      method: 'POST',
      body: unauthUpFormSafe(unauthForm),
    })
    assert.equal(unauthUp.status, 401, 'Upload route must require authentication')

    // Authenticated teacher uploading executable/spoofed PDF is rejected
    const badForm = new FormData()
    badForm.append('file', new Blob(['MZ\x90\x00not a real pdf'], { type: 'application/pdf' }), 'malware.pdf')
    const badUp = await fetch(`${srv.baseUrl}/api/rooms/${roomId}/notes/upload`, {
      method: 'POST',
      headers: {
        Cookie: adminCookies.headerString,
        'X-CSRF-Token': adminCookies.jar.collabos_csrf || '',
      },
      body: badForm,
    })
    assert.ok([400, 415, 422].includes(badUp.status), `Spoofed/invalid PDF upload must be rejected, got ${badUp.status}`)
  })
})

function unauthUpFormSafe(fd) {
  return fd
}

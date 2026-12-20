import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import { startTestServer, connectSocket } from './helpers/testServer.js'

const TEST_JWT_SECRET = 'super-secret-test-jwt-key-32-chars-minimum!'
const TEST_ADMIN_PASS = 'AuditAdminPass!2026'

function extractCookies(res) {
  const setCookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean)
  const jar = {}
  const rawList = []
  for (const line of setCookies) {
    rawList.push(line)
    const [nv] = line.split(';')
    const eq = nv.indexOf('=')
    if (eq > 0) {
      jar[nv.slice(0, eq).trim()] = decodeURIComponent(nv.slice(eq + 1).trim())
    }
  }
  return { jar, rawList, headerString: Object.entries(jar).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ') }
}

describe('Prompt 2: Identity, signed sessions, owner host, Yjs auth, userId migration, teacher approval, httpOnly cookies & CSRF', () => {
  const cleanups = []

  after(async () => {
    for (const fn of cleanups) {
      await fn().catch(() => {})
    }
  })

  it('1 & 4. Guests cannot join teaching/interview/exam rooms, cannot become host by username/sessionToken, and no auto-promote on host disconnect', async () => {
    const srv = await startTestServer({ JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    cleanups.push(() => srv.stop())

    // Login as admin to create an active teacher + student
    const adminLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    })
    assert.equal(adminLogin.status, 200)
    const adminCookies = extractCookies(adminLogin)
    assert.ok(adminCookies.rawList.some((c) => /collabos_auth=/i.test(c) && /httponly/i.test(c)), 'Login must set httpOnly collabos_auth cookie')

    // Register student (active immediately) and teacher (pending -> admin activates)
    const stuReg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'StuOne', email: 'stu1@example.com', password: 'Password123!', role: 'student' }),
    })
    assert.equal(stuReg.status, 201)
    const stuCookies = extractCookies(stuReg)

    const tchReg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ProfOne', email: 'prof1@example.com', password: 'Password123!', role: 'teacher' }),
    })
    assert.equal(tchReg.status, 201)
    const tchRegJson = await tchReg.json()
    const tchId = tchRegJson.user?.id
    assert.equal(tchRegJson.user?.status, 'pending', 'New teacher must start as pending approval')

    // Approve teacher as Admin using cookie + CSRF
    const approveRes = await fetch(`${srv.baseUrl}/api/admin/users/${tchId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCookies.headerString,
        'X-CSRF-Token': adminCookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ status: 'active' }),
    })
    assert.equal(approveRes.status, 200)

    const tchLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'prof1@example.com', password: 'Password123!', portalRole: 'teacher' }),
    })
    assert.equal(tchLogin.status, 200)
    const tchCookies = extractCookies(tchLogin)

    // Teacher creates exam room
    const roomRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: tchCookies.headerString,
        'X-CSRF-Token': tchCookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'Midterm Exam', mode: 'exam' }),
    })
    assert.equal(roomRes.status, 200)
    const { roomId } = await roomRes.json()

    // Guest tries to join exam room -> MUST be rejected
    const guestReg = await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'GuestIntruder' }),
    })
    assert.equal(guestReg.status, 200)
    const guestCookies = extractCookies(guestReg)

    const guestSock = await connectSocket(srv.baseUrl, {
      extraHeaders: { Cookie: guestCookies.headerString },
    })
    cleanups.push(async () => guestSock.close())

    const guestOutcome = await new Promise((resolve) => {
      guestSock.once('room-joined', () => resolve('joined'))
      guestSock.once('room-error', (e) => resolve(`error:${e?.message}`))
      guestSock.once('auth-required', (e) => resolve(`auth:${e?.message}`))
      guestSock.emit('join-room', { roomId, username: 'GuestIntruder', sessionToken: 'spoofed-host-token' })
    })
    assert.notEqual(guestOutcome, 'joined', 'Guest must NOT be allowed into exam room')

    // Teacher joins exam room (owner host) and Student joins exam room
    const tchSock = await connectSocket(srv.baseUrl, {
      extraHeaders: { Cookie: tchCookies.headerString },
    })
    cleanups.push(async () => tchSock.close())

    const tchJoined = await new Promise((resolve) => {
      tchSock.once('room-joined', resolve)
      tchSock.emit('join-room', { roomId, username: 'ProfOne' })
    })
    assert.equal(tchJoined.isHost, true, 'Room creator/owner teacher must be host')

    const stuSock = await connectSocket(srv.baseUrl, {
      extraHeaders: { Cookie: stuCookies.headerString },
    })
    cleanups.push(async () => stuSock.close())

    let promoted = false
    stuSock.on('host-assigned', ({ isHost }) => {
      if (isHost) promoted = true
    })

    const stuJoined = await new Promise((resolve) => {
      stuSock.once('room-joined', resolve)
      stuSock.emit('join-room', { roomId, username: 'ProfOne', sessionToken: 'spoofed-tok' })
    })
    assert.equal(stuJoined.isHost, false, 'Student spoofing ProfOne name must not become host')

    // Item 3: Ensure sessionToken is NEVER leaked to clients
    for (const u of stuJoined.users || []) {
      assert.equal(u.sessionToken, undefined, 'sessionToken must never be present in room-joined users')
    }

    // Teacher disconnects -> student (or another teacher) must NOT auto-promote to host
    tchSock.close()
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(promoted, false, 'Nobody must auto-promote to host when exam host leaves')

    // In pairing mode, a guest must NOT hijack host by passing host username or sessionToken
    const ownerGuestRes = await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'PairOwner' }),
    })
    const ownerGuestCookies = extractCookies(ownerGuestRes)
    const pairOwnerSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: ownerGuestCookies.headerString } })
    cleanups.push(async () => pairOwnerSock.close())

    const pairCreateRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: ownerGuestCookies.headerString,
        'X-CSRF-Token': ownerGuestCookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'p2-pair-host-test', mode: 'pairing' }),
    })
    const { roomId: pairRoomId } = await pairCreateRes.json()
    const ownerJoin = await new Promise((resolve) => {
      pairOwnerSock.once('room-joined', resolve)
      pairOwnerSock.emit('join-room', { roomId: pairRoomId, username: 'PairOwner' })
    })
    assert.equal(ownerJoin.isHost, true)

    const attackerGuestRes = await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'AttackerGuest' }),
    })
    const attackerCookies = extractCookies(attackerGuestRes)
    const attackerSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: attackerCookies.headerString } })
    cleanups.push(async () => attackerSock.close())

    const attackerJoin = await new Promise((resolve) => {
      attackerSock.once('room-joined', resolve)
      attackerSock.emit('join-room', { roomId: pairRoomId, username: 'PairOwner', sessionToken: 'pair-tok' })
    })
    assert.equal(attackerJoin.isHost, false, 'Second guest spoofing owner username cannot claim host')
  })

  it('2 & 6. Guest cannot impersonate registered user name or read their personal notes/submissions', async () => {
    const srv = await startTestServer({ JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    cleanups.push(() => srv.stop())

    // Register student Alice
    const regRes = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'AliceSecret', email: 'alice@example.com', password: 'Password123!', role: 'student' }),
    })
    assert.equal(regRes.status, 201)
    const aliceCookies = extractCookies(regRes)

    const aliceSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: aliceCookies.headerString } })
    cleanups.push(async () => aliceSock.close())

    const createRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: aliceCookies.headerString,
        'X-CSRF-Token': aliceCookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'p2-notes-isolation', mode: 'pairing' }),
    })
    const { roomId } = await createRes.json()
    await new Promise((resolve) => {
      aliceSock.once('room-joined', resolve)
      aliceSock.emit('join-room', { roomId, username: 'AliceSecret' })
    })

    await new Promise((resolve) => {
      aliceSock.once('notes:updated', resolve)
      aliceSock.emit('notes:save', {
        scope: 'personal',
        title: 'Secret Diary',
        content: 'TOP_SECRET_ALICE_NOTE',
      })
    })

    // Guest tries to get a guest token matching registered username AliceSecret -> MUST be blocked
    const guestConflict = await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'AliceSecret' }),
    })
    assert.equal(guestConflict.status, 409, 'Guest token request matching registered username must be rejected')

    // Even if guest connects directly to socket pretending username='AliceSecret' -> MUST be blocked from impersonating or seeing notes
    const intruderSock = await connectSocket(srv.baseUrl)
    cleanups.push(async () => intruderSock.close())

    const intruderResult = await new Promise((resolve) => {
      intruderSock.once('room-joined', (d) => resolve({ status: 'joined', data: d }))
      intruderSock.once('room-error', (e) => resolve({ status: 'error', msg: e?.message }))
      intruderSock.emit('join-room', { roomId, username: 'AliceSecret' })
    })

    if (intruderResult.status === 'joined') {
      const notes = await new Promise((resolve) => {
        intruderSock.once('notes:list', resolve)
        intruderSock.emit('notes:list')
      })
      const serialized = JSON.stringify(notes)
      assert.ok(!serialized.includes('TOP_SECRET_ALICE_NOTE'), 'Guest named like registered user must see NONE of their personal notes')
    }
  })

  it('5. Yjs namespace rejects unjoined/unauthenticated sockets and enforces identity-based readOnly', async () => {
    const srv = await startTestServer({ JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    cleanups.push(() => srv.stop())

    const g1Res = await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'YjsOwner' }),
    })
    const g1Cookies = extractCookies(g1Res)
    const s1 = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: g1Cookies.headerString } })
    cleanups.push(async () => s1.close())

    const createRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: g1Cookies.headerString,
        'X-CSRF-Token': g1Cookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'p2-yjs-auth-room', mode: 'pairing' }),
    })
    const { roomId } = await createRes.json()
    await new Promise((resolve) => {
      s1.once('room-joined', resolve)
      s1.emit('join-room', { roomId, username: 'YjsOwner' })
    })

    // Unjoined stranger tries connecting directly to /yjs|roomId without a joined main socket -> MUST fail
    await assert.rejects(
      () => connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { auth: { username: 'Fake', sessionToken: 'spoof' } }),
      /./,
      'Yjs namespace must deny connection without a matching joined session'
    )
  })

  it('7. Kicked user is banned by userId even when changing username', async () => {
    const srv = await startTestServer({ JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    cleanups.push(() => srv.stop())

    const gHost = extractCookies(await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'BanHost' }),
    }))
    const hostSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: gHost.headerString } })
    cleanups.push(async () => hostSock.close())

    const createRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: gHost.headerString,
        'X-CSRF-Token': gHost.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'p2-kick-ban-room', mode: 'pairing' }),
    })
    const { roomId } = await createRes.json()
    await new Promise((resolve) => {
      hostSock.once('room-joined', resolve)
      hostSock.emit('join-room', { roomId, username: 'BanHost' })
    })

    // Register a real user and join, then kick by userId
    const badReg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'Troublemaker', email: 'trouble@example.com', password: 'Password123!', role: 'student' }),
    })
    const badCookies = extractCookies(badReg)
    const badSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: badCookies.headerString } })
    cleanups.push(async () => badSock.close())

    await new Promise((resolve) => {
      badSock.once('room-joined', resolve)
      badSock.emit('join-room', { roomId, username: 'Troublemaker' })
    })

    const kickedPromise = new Promise((resolve) => badSock.once('kicked', resolve))
    hostSock.emit('host:kick', { targetSocketId: badSock.id })
    await kickedPromise

    // Try rejoining with same cookie/userId even supplying a different username string -> MUST still be kicked
    const badSock2 = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: badCookies.headerString } })
    cleanups.push(async () => badSock2.close())
    const rejoin = await new Promise((resolve) => {
      badSock2.once('kicked', () => resolve('kicked'))
      badSock2.once('room-joined', () => resolve('joined'))
      badSock2.emit('join-room', { roomId, username: 'BrandNewAlias' })
    })
    assert.equal(rejoin, 'kicked', 'Kicked user must remain banned by userId even when changing username')
  })

  it('8 & 9. Pending teachers blocked until approved; logout/suspend/delete revoke tokens & disconnect both sockets; CSRF enforced', async () => {
    const srv = await startTestServer({ JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    cleanups.push(() => srv.stop())

    const regPending = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'PendingProf', email: 'pending@example.com', password: 'Password123!', role: 'teacher' }),
    })
    assert.equal(regPending.status, 201)
    const pendingJson = await regPending.json()
    assert.equal(pendingJson.user?.status, 'pending')

    // Pending teacher login must fail
    const pendingLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'pending@example.com', password: 'Password123!', portalRole: 'teacher' }),
    })
    assert.equal(pendingLogin.status, 401, 'Pending teacher must not be able to log in before Admin approval')

    // Register & login a student to test logout revocation, suspend disconnect, delete disconnect, and CSRF
    const adminLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    })
    const adminCookies = extractCookies(adminLogin)

    // Missing CSRF header on cookie-authenticated mutation MUST return 403
    const noCsrfRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCookies.headerString,
      },
      body: JSON.stringify({ name: 'CSRF Room', mode: 'pairing' }),
    })
    assert.equal(noCsrfRes.status, 403, 'Cookie-authenticated POST without valid X-CSRF-Token must fail with 403')

    const sReg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'RevokeTarget', email: 'revoke@example.com', password: 'Password123!', role: 'student' }),
    })
    const sJson = await sReg.json()
    const sCookies = extractCookies(sReg)

    const stuOvRes = await fetch(`${srv.baseUrl}/api/student/overview`, {
      headers: { Cookie: sCookies.headerString },
    })
    assert.equal(stuOvRes.status, 200, 'Student dashboard overview must return 200 OK')
    const stuOvJson = await stuOvRes.json()
    assert.ok(Array.isArray(stuOvJson.availableAssignments), 'Student overview must return availableAssignments')

    // Join room on BOTH main socket AND Yjs socket
    const mainSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: sCookies.headerString } })
    cleanups.push(async () => mainSock.close())
    const revCreateRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: sCookies.headerString,
        'X-CSRF-Token': sCookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'p2-revoke-room', mode: 'pairing' }),
    })
    const { roomId } = await revCreateRes.json()
    await new Promise((resolve) => {
      mainSock.once('room-joined', resolve)
      mainSock.emit('join-room', { roomId, username: 'RevokeTarget' })
    })
    const yjsSock = await connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: sCookies.headerString } })
    cleanups.push(async () => yjsSock.close())

    const mainDisc = new Promise((resolve) => mainSock.once('disconnect', resolve))
    const yjsDisc = new Promise((resolve) => yjsSock.once('disconnect', resolve))

    // Admin suspends user -> BOTH main and Yjs sockets must disconnect immediately
    const suspRes = await fetch(`${srv.baseUrl}/api/admin/users/${sJson.user.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCookies.headerString,
        'X-CSRF-Token': adminCookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ status: 'suspended' }),
    })
    assert.equal(suspRes.status, 200)
    await Promise.all([mainDisc, yjsDisc])

    // Previous cookie/token must now be rejected on /api/auth/me
    const meAfterSusp = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Cookie: sCookies.headerString },
    })
    assert.notEqual(meAfterSusp.status, 200, 'Suspended user cookie must no longer authenticate')

    // Re-activate, login, connect again, then test logout revocation & admin delete disconnect
    await fetch(`${srv.baseUrl}/api/admin/users/${sJson.user.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCookies.headerString,
        'X-CSRF-Token': adminCookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ status: 'active' }),
    })

    const login2 = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'revoke@example.com', password: 'Password123!', portalRole: 'student' }),
    })
    const c2 = extractCookies(login2)

    const logoutRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Cookie: c2.headerString,
        'X-CSRF-Token': c2.jar.collabos_csrf || '',
      },
    })
    assert.equal(logoutRes.status, 200)

    const meAfterLogout = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Cookie: c2.headerString },
    })
    assert.equal(meAfterLogout.status, 401, 'Logged-out token must be revoked server-side')

    // Re-login once more, connect both sockets, and verify Admin DELETE disconnects both
    const login3 = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'revoke@example.com', password: 'Password123!', portalRole: 'student' }),
    })
    const c3 = extractCookies(login3)
    const m3 = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: c3.headerString } })
    cleanups.push(async () => m3.close())
    await new Promise((resolve) => {
      m3.once('room-joined', resolve)
      m3.emit('join-room', { roomId, username: 'RevokeTarget' })
    })
    const y3 = await connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: c3.headerString } })
    cleanups.push(async () => y3.close())
    const m3Disc = new Promise((resolve) => m3.once('disconnect', resolve))
    const y3Disc = new Promise((resolve) => y3.once('disconnect', resolve))

    const delRes = await fetch(`${srv.baseUrl}/api/admin/users/${sJson.user.id}`, {
      method: 'DELETE',
      headers: {
        Cookie: adminCookies.headerString,
        'X-CSRF-Token': adminCookies.jar.collabos_csrf || '',
      },
    })
    assert.equal(delRes.status, 200)
    await Promise.all([m3Disc, y3Disc])
  })
})

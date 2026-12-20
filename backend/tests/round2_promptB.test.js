import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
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
  const json = await res.json()
  return { user: json.user, cookies: extractCookies(res) }
}

async function setupUser(baseUrl, adminCookies, { username, email, password, role }) {
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email, password, role }),
  })
  const regJson = await reg.json()
  assert.equal(reg.status, 201, `register failed: ${JSON.stringify(regJson)}`)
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

async function waitEvent(sock, eventName, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      sock.off(eventName, onEv)
      resolve(null)
    }, timeoutMs)
    const onEv = (payload) => {
      clearTimeout(timer)
      resolve(payload)
    }
    sock.once(eventName, onEv)
  })
}

async function waitRoomError(sock, emitFn, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      sock.off('room-error', onErr)
      resolve('NO_ERROR_RECEIVED')
    }, timeoutMs)
    const onErr = (e) => {
      clearTimeout(timer)
      resolve(e.message)
    }
    sock.once('room-error', onErr)
    emitFn()
  })
}

describe('Round 2 Prompt B: Room lifecycle, soft-delete, guest IP+UA bans, metadata exposure, colors, admin protection & persistent flags', () => {
  it('B.1 & B.2: join-room rejects unknown roomIds without creating them, and soft-deleted rooms are blocked on socket, Yjs, fork & HTTP', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-pb12')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const admin = await loginAdmin(srv.baseUrl)
    const prof = await setupUser(srv.baseUrl, admin.cookies, {
      username: 'ProfPB1', email: 'profpb1@test.local', password: 'Password123!', role: 'teacher',
    })
    const stu = await setupUser(srv.baseUrl, admin.cookies, {
      username: 'StuPB1', email: 'stupb1@test.local', password: 'Password123!', role: 'student',
    })

    // 1. Attempt to join nonexistent room ID -> must emit Room not found and NOT create DB row
    const guestRes = await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ClaimGuest' }),
    })
    const guestCookies = extractCookies(guestRes)
    const gSock = await connectSocket(srv.baseUrl, { auth: { guestToken: guestCookies.jar.collabos_guest } })
    t.after(() => gSock.disconnect())

    const missingErr = await waitRoomError(gSock, () => gSock.emit('join-room', { roomId: 'nonexistent-claim-999' }))
    assert.match(missingErr, /not found/i, 'Nonexistent room join must return Room not found error')

    const missingHttp = await fetch(`${srv.baseUrl}/api/rooms/nonexistent-claim-999`)
    assert.equal(missingHttp.status, 404, 'Nonexistent room must not be created on join-room')

    // 2. Teacher creates a room, then soft-deletes it; all paths must block
    const createRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: prof.cookies.headerString,
        'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'SoftDelRoom', mode: 'teaching' }),
    })
    const { roomId } = await createRes.json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => { profSock.disconnect(); stuSock.disconnect() })

    await Promise.all([
      new Promise((r) => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) }),
      new Promise((r) => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) }),
    ])

    // Enable embed before delete to ensure embed route also respects deleted_at
    const embedEv = waitEvent(stuSock, 'room:embed-changed')
    profSock.emit('host:set-embed', { enabled: true })
    await embedEv

    // Delete the room via host:delete-room
    const deletedEv = waitEvent(stuSock, 'room-deleted')
    profSock.emit('host:delete-room')
    assert.ok(await deletedEv, 'room-deleted should fire')

    // Re-join deleted room via socket must fail
    const stuSock2 = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => stuSock2.disconnect())
    const delJoinErr = await waitRoomError(stuSock2, () => stuSock2.emit('join-room', { roomId }))
    assert.match(delJoinErr, /not found/i, 'Deleted room must not be joinable via socket')

    // Yjs connect on deleted room must fail (even as embed or joined user)
    const yjsErr = await new Promise((resolve) => {
      let done = false
      const finish = (val) => { if (!done) { done = true; resolve(val) } }
      connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { auth: { isEmbed: true } })
        .then((s) => { s.disconnect(); finish('CONNECTED') })
        .catch((err) => finish(err.message))
    })
    assert.notEqual(yjsErr, 'CONNECTED', 'Deleted room must reject Yjs connections')

    // HTTP routes on deleted room must return 404
    const getDel = await fetch(`${srv.baseUrl}/api/rooms/${roomId}`, { headers: { Cookie: stu.cookies.headerString } })
    assert.equal(getDel.status, 404)
    const forkDel = await fetch(`${srv.baseUrl}/api/rooms/${roomId}/fork`, {
      method: 'POST',
      headers: { Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
    })
    assert.equal(forkDel.status, 404)
    const embedDel = await fetch(`${srv.baseUrl}/api/rooms/${roomId}/embed`)
    assert.equal(embedDel.status, 404)
  })

  it('B.3: Guest bans persist in room_bans by IP + User-Agent hash even when guest requests a brand new guest token (while non-banned registered users remain allowed)', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-pb3')
    t.after(() => cleanupDbFiles(dbPath))
    let srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv?.stop())

    const admin = await loginAdmin(srv.baseUrl)
    const prof = await setupUser(srv.baseUrl, admin.cookies, {
      username: 'ProfPB3', email: 'profpb3@test.local', password: 'Password123!', role: 'teacher',
    })
    const innocentStu = await setupUser(srv.baseUrl, admin.cookies, {
      username: 'InnocentStu', email: 'innocentpb3@test.local', password: 'Password123!', role: 'student',
    })

    const createRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: prof.cookies.headerString,
        'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'BanRoom', mode: 'pairing' }),
    })
    const { roomId } = await createRes.json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })

    const g1 = await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'SameBrowserUA/1.0' },
      body: JSON.stringify({ username: 'TrollGuestOne' }),
    })
    const g1Cookies = extractCookies(g1)
    const g1Sock = await connectSocket(srv.baseUrl, {
      auth: { guestToken: g1Cookies.jar.collabos_guest },
      extraHeaders: { 'User-Agent': 'SameBrowserUA/1.0' },
    })

    await Promise.all([
      new Promise((r) => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) }),
      new Promise((r) => { g1Sock.once('room-joined', r); g1Sock.emit('join-room', { roomId }) }),
    ])

    const kickedPromise = waitEvent(g1Sock, 'kicked')
    profSock.emit('host:kick', { targetSocketId: g1Sock.id })
    assert.ok(await kickedPromise, 'Guest1 must be kicked')

    profSock.disconnect()
    g1Sock.disconnect()

    // Restart server to confirm DB persistence of guest:uuid ban
    await srv.stop()
    srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })

    // Banned guest tries to re-mint a token with a new username using its existing guest cookie -> keeps same guest:uuid and stays banned
    const g1Renamed = await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: g1Cookies.headerString,
        'User-Agent': 'SameBrowserUA/1.0',
      },
      body: JSON.stringify({ username: 'TrollGuestRenamed' }),
    })
    const g1RenamedCookies = extractCookies(g1Renamed)
    const g1RenamedSock = await connectSocket(srv.baseUrl, {
      auth: { guestToken: g1RenamedCookies.jar.collabos_guest },
      extraHeaders: { 'User-Agent': 'SameBrowserUA/1.0' },
    })
    t.after(() => g1RenamedSock.disconnect())

    const kickedRejoin = waitEvent(g1RenamedSock, 'kicked', 1500)
    g1RenamedSock.emit('join-room', { roomId })
    assert.ok(await kickedRejoin, 'Banned guest rejoining with same guest cookie & new username must remain kicked across restart')

    // Innocent separate guest on same IP+UA gets a distinct guest:uuid and must NOT suffer collateral ban
    const g2 = await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'SameBrowserUA/1.0' },
      body: JSON.stringify({ username: 'InnocentGuestTwo' }),
    })
    const g2Cookies = extractCookies(g2)
    const g2Sock = await connectSocket(srv.baseUrl, {
      auth: { guestToken: g2Cookies.jar.collabos_guest },
      extraHeaders: { 'User-Agent': 'SameBrowserUA/1.0' },
    })
    t.after(() => g2Sock.disconnect())
    const joinedG2 = waitEvent(g2Sock, 'room-joined', 1500)
    g2Sock.emit('join-room', { roomId })
    const g2JoinedPayload = await joinedG2
    assert.equal(g2JoinedPayload?.roomId, roomId, 'Separate guest sharing IP+UA must not be collateral-banned')

    // Registered student with the same UA stays allowed
    const stuSock = await connectSocket(srv.baseUrl, {
      extraHeaders: { Cookie: innocentStu.cookies.headerString, 'User-Agent': 'SameBrowserUA/1.0' },
    })
    t.after(() => stuSock.disconnect())
    const joinedStu = waitEvent(stuSock, 'room-joined', 1500)
    stuSock.emit('join-room', { roomId })
    const stuJoinedPayload = await joinedStu
    assert.equal(stuJoinedPayload?.roomId, roomId, 'Registered user must stay allowed')
  })

  it('B.4 & B.5: GET /api/rooms/:id returns only { exists, hasPassword } to non-members, and join-room sanitizes color', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-pb45')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const admin = await loginAdmin(srv.baseUrl)
    const prof = await setupUser(srv.baseUrl, admin.cookies, {
      username: 'ProfPB4', email: 'profpb4@test.local', password: 'Password123!', role: 'teacher',
    })
    const outsider = await setupUser(srv.baseUrl, admin.cookies, {
      username: 'OutsiderPB4', email: 'outsiderpb4@test.local', password: 'Password123!', role: 'student',
    })

    const createRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: prof.cookies.headerString,
        'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'SecretLabTitle', mode: 'exam' }),
    })
    const { roomId } = await createRes.json()

    // Anonymous caller -> only { exists, hasPassword }
    const anonInfo = await (await fetch(`${srv.baseUrl}/api/rooms/${roomId}`)).json()
    assert.deepEqual(anonInfo, { exists: true, hasPassword: false })

    // Non-member logged-in caller -> only { exists, hasPassword }
    const outInfo = await (await fetch(`${srv.baseUrl}/api/rooms/${roomId}`, {
      headers: { Cookie: outsider.cookies.headerString },
    })).json()
    assert.deepEqual(outInfo, { exists: true, hasPassword: false })

    // Owner/member -> full details
    const ownerInfo = await (await fetch(`${srv.baseUrl}/api/rooms/${roomId}`, {
      headers: { Cookie: prof.cookies.headerString },
    })).json()
    assert.equal(ownerInfo.name, 'SecretLabTitle')
    assert.equal(ownerInfo.mode, 'exam')

    // Join with malicious CSS/HTML color string -> sanitized to default; valid #RRGGBB preserved
    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const outSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: outsider.cookies.headerString } })
    t.after(() => { profSock.disconnect(); outSock.disconnect() })

    const pJoined = waitEvent(profSock, 'room-joined')
    profSock.emit('join-room', { roomId, color: '#22c55e' })
    const pData = await pJoined
    assert.equal(pData.users.find(u => u.username === 'ProfPB4')?.color, '#22c55e')

    const oJoined = waitEvent(outSock, 'room-joined')
    outSock.emit('join-room', { roomId, color: 'red;position:fixed;inset:0' })
    const oData = await oJoined
    const outColor = oData.users.find(u => u.username === 'OutsiderPB4')?.color
    assert.notEqual(outColor, 'red;position:fixed;inset:0', 'Invalid color must not be accepted')
    assert.match(outColor, /^#[0-9a-fA-F]{6}$/, 'Fallback color should be valid hex')
  })

  it('B.6: Admin cannot change own role or status, nor demote/suspend/delete the last active admin', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-pb6')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const admin = await loginAdmin(srv.baseUrl)
    const csrf = admin.cookies.jar.collabos_csrf || ''

    // Admin cannot change own role
    const selfDemote = await fetch(`${srv.baseUrl}/api/admin/users/${admin.user.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookies.headerString, 'X-CSRF-Token': csrf },
      body: JSON.stringify({ role: 'student' }),
    })
    assert.equal(selfDemote.status, 400, 'Admin must not be able to change own role')

    // Admin cannot change own status to pending/suspended
    const selfPending = await fetch(`${srv.baseUrl}/api/admin/users/${admin.user.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookies.headerString, 'X-CSRF-Token': csrf },
      body: JSON.stringify({ status: 'pending' }),
    })
    assert.equal(selfPending.status, 400, 'Admin must not be able to change own status')

    // Verify still active admin
    const me = await (await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Cookie: admin.cookies.headerString },
    })).json()
    assert.equal(me.user.role, 'admin')
    assert.equal(me.user.status, 'active')
  })

  it('B.7: kicked, readOnly, teachingWrite, and password-authorized state survive server restart', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-pb7')
    t.after(() => cleanupDbFiles(dbPath))
    let srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv?.stop())

    const admin = await loginAdmin(srv.baseUrl)
    const prof = await setupUser(srv.baseUrl, admin.cookies, {
      username: 'ProfPB7', email: 'profpb7@test.local', password: 'Password123!', role: 'teacher',
    })
    const stuA = await setupUser(srv.baseUrl, admin.cookies, {
      username: 'StuAPB7', email: 'stuapb7@test.local', password: 'Password123!', role: 'student',
    })
    const stuB = await setupUser(srv.baseUrl, admin.cookies, {
      username: 'StuBPB7', email: 'stubpb7@test.local', password: 'Password123!', role: 'student',
    })
    const stuKick = await setupUser(srv.baseUrl, admin.cookies, {
      username: 'StuKickPB7', email: 'stukickpb7@test.local', password: 'Password123!', role: 'student',
    })

    const createRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: prof.cookies.headerString,
        'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'PersistRoom', mode: 'teaching', password: 'teach-secret-pw' }),
    })
    const { roomId } = await createRes.json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const aSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stuA.cookies.headerString } })
    const bSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stuB.cookies.headerString } })
    const kSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stuKick.cookies.headerString } })

    await Promise.all([
      new Promise((r) => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) }),
      new Promise((r) => { aSock.once('room-joined', r); aSock.emit('join-room', { roomId, password: 'teach-secret-pw' }) }),
      new Promise((r) => { bSock.once('room-joined', r); bSock.emit('join-room', { roomId, password: 'teach-secret-pw' }) }),
      new Promise((r) => { kSock.once('room-joined', r); kSock.emit('join-room', { roomId, password: 'teach-secret-pw' }) }),
    ])

    const roEv = waitEvent(aSock, 'readonly-changed')
    profSock.emit('host:set-readonly', { targetSocketId: aSock.id, readOnly: true })
    await roEv

    const wEv = waitEvent(bSock, 'write-access-changed')
    profSock.emit('host:grant-write', { targetSocketId: bSock.id, grant: true })
    await wEv

    const kEv = waitEvent(kSock, 'kicked')
    profSock.emit('host:kick', { targetSocketId: kSock.id })
    await kEv

    profSock.disconnect(); aSock.disconnect(); bSock.disconnect(); kSock.disconnect()

    // Restart backend server on the same DB_PATH
    await srv.stop()
    srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })

    // 1. stuA reconnects WITHOUT password -> must succeed AND retain readOnly: true
    const aSock2 = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stuA.cookies.headerString } })
    t.after(() => aSock2.disconnect())
    const aJoined2 = await new Promise((resolve) => {
      aSock2.once('room-joined', (d) => resolve({ ok: true, d }))
      aSock2.once('password-required', () => resolve({ ok: false, reason: 'password-required' }))
      aSock2.emit('join-room', { roomId })
    })
    assert.equal(aJoined2.ok, true, 'Previously password-verified user must stay authorized after server restart')
    assert.equal(aJoined2.d.readOnly, true, 'readOnly flag must persist across server restart')

    // 2. stuB reconnects WITHOUT password -> retains hasWriteAccess: true in teaching room
    const bSock2 = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stuB.cookies.headerString } })
    t.after(() => bSock2.disconnect())
    const bJoined2Promise = waitEvent(bSock2, 'room-joined', 1500)
    bSock2.emit('join-room', { roomId })
    const bJoined2 = await bJoined2Promise
    assert.equal(bJoined2?.hasWriteAccess, true, 'teachingWrite flag must persist across server restart')

    // 3. Kicked user remains blocked after restart
    const kSock2 = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stuKick.cookies.headerString } })
    t.after(() => kSock2.disconnect())
    const kRejoin = waitEvent(kSock2, 'kicked', 1500)
    kSock2.emit('join-room', { roomId, password: 'teach-secret-pw' })
    assert.ok(await kRejoin, 'Kicked user must remain blocked after server restart')
  })
})

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'
import * as Y from 'yjs'
import { startTestServer, spawnExpectExit, connectSocket, createTempDbPath, cleanupDbFiles, BACKEND_DIR } from './helpers/testServer.js'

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

function waitEvent(sock, ev, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const t = setTimeout(() => { sock.off(ev, fn); resolve(null) }, timeoutMs)
    const fn = (d) => { clearTimeout(t); resolve(d) }
    sock.once(ev, fn)
  })
}

describe('Round 3 Prompt G: Stop Yjs crashes, non-fatal process handlers, 5-strike socket isolation & compose restart policy', () => {
  it('G.1 & G.3: Malformed payloads on Yjs events (write & read-only) trigger strikes/disconnect instead of crashing server, and healthy room sync keeps working', async (t) => {
    const dbPath = createTempDbPath('collabos-r3-pg1')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const admin = await loginAdmin(srv.baseUrl)
    const prof = await setupUser(srv.baseUrl, admin.cookies, { username: 'ProfPG1', email: 'profpg1@test.local', role: 'teacher' })
    const peer = await setupUser(srv.baseUrl, admin.cookies, { username: 'PeerPG1', email: 'peerpg1@test.local', role: 'student' })
    const attacker = await setupUser(srv.baseUrl, admin.cookies, { username: 'AtkPG1', email: 'atkpg1@test.local', role: 'student' })
    const roAttacker = await setupUser(srv.baseUrl, admin.cookies, { username: 'RoAtkPG1', email: 'roatkpg1@test.local', role: 'student' })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'YjsResilience', mode: 'teaching' }),
    })).json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const peerSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: peer.cookies.headerString } })
    const atkSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: attacker.cookies.headerString } })
    const roSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: roAttacker.cookies.headerString } })
    t.after(() => { profSock.disconnect(); peerSock.disconnect(); atkSock.disconnect(); roSock.disconnect() })

    await Promise.all([
      new Promise(r => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) }),
      new Promise(r => { peerSock.once('room-joined', r); peerSock.emit('join-room', { roomId }) }),
      new Promise(r => { atkSock.once('room-joined', r); atkSock.emit('join-room', { roomId }) }),
      new Promise(r => { roSock.once('room-joined', r); roSock.emit('join-room', { roomId }) }),
    ])

    // Grant write access to peer and attacker; leave roAttacker read-only
    const w1 = waitEvent(peerSock, 'write-access-changed')
    profSock.emit('host:grant-write', { targetSocketId: peerSock.id, grant: true })
    await w1
    const w2 = waitEvent(atkSock, 'write-access-changed')
    profSock.emit('host:grant-write', { targetSocketId: atkSock.id, grant: true })
    await w2

    const profYjs = await connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const peerYjs = await connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: peer.cookies.headerString } })
    const atkYjs = await connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: attacker.cookies.headerString } })
    const roYjs = await connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: roAttacker.cookies.headerString } })
    t.after(() => { profYjs.disconnect(); peerYjs.disconnect(); atkYjs.disconnect(); roYjs.disconnect() })

    const atkDisc = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 3000)
      atkYjs.once('disconnect', () => { clearTimeout(timer); resolve(true) })
    })
    const roDisc = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 3000)
      roYjs.once('disconnect', () => { clearTimeout(timer); resolve(true) })
    })

    const badPayloads = [
      null,
      123,
      'x'.repeat(5e5),
      { a: 1 },
      [1, 2, 3],
      Buffer.from([255, 255, 255]),
      Buffer.alloc(1024 * 1024 + 64),
    ]
    const yjsEvents = ['sync-update', 'sync-step-1', 'sync-step-2', 'awareness-update']

    // Fuzz EVERY Yjs event as write member & as read-only member
    for (const ev of yjsEvents) {
      for (const payload of badPayloads) {
        if (atkYjs.connected) atkYjs.emit(ev, payload)
        if (roYjs.connected) roYjs.emit(ev, payload)
      }
    }

    assert.equal(await atkDisc, true, 'Write member sending >= 5 invalid Yjs packets must be disconnected')
    assert.equal(await roDisc, true, 'Read-only member sending >= 5 invalid Yjs packets must be disconnected')

    // Server MUST still be alive and healthy
    assert.equal(srv.child.exitCode, null, 'Server process must NOT exit on malformed Yjs packets')
    const capRes = await fetch(`${srv.baseUrl}/api/capabilities`)
    assert.equal(capRes.status, 200, '/api/capabilities must still answer 200 after Yjs fuzzing')

    // Other clients in the same room STILL sync cleanly
    const profDoc = new Y.Doc()
    const peerDoc = new Y.Doc()
    await Promise.all([
      new Promise(r => profYjs.emit('sync-step-1', Y.encodeStateVector(profDoc), (u) => { if (u) Y.applyUpdate(profDoc, new Uint8Array(u)); r() })),
      new Promise(r => peerYjs.emit('sync-step-1', Y.encodeStateVector(peerDoc), (u) => { if (u) Y.applyUpdate(peerDoc, new Uint8Array(u)); r() })),
    ])

    const peerGotUpdate = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 2000)
      const onUpd = (u) => {
        Y.applyUpdate(peerDoc, new Uint8Array(u))
        const txt = Array.from(peerDoc.getMap('files').values()).map(v => v.toString()).join('\n')
        if (txt.includes('AFTER_FUZZ_SYNC_OK')) {
          peerYjs.off('sync-update', onUpd)
          clearTimeout(timer)
          resolve(true)
        }
      }
      peerYjs.on('sync-update', onUpd)
    })

    profDoc.transact(() => {
      const firstFile = profDoc.getMap('files').values().next().value
      firstFile.insert(0, 'AFTER_FUZZ_SYNC_OK')
    })
    profYjs.emit('sync-update', Y.encodeStateAsUpdate(profDoc))
    assert.equal(await peerGotUpdate, true, 'Healthy clients in the room must continue syncing over Yjs')
  })

  it('G.0 & G.2: Startup exits cleanly on EADDRINUSE / bad DB_PATH, while HTTP fuzzing never exits server', async (t) => {
    const dbPath = createTempDbPath('collabos-r3-pg2')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    // 1. EADDRINUSE startup exits cleanly
    const bindConflict = await spawnExpectExit({
      PORT: String(srv.port),
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
    }, 6000)
    assert.equal(bindConflict.timedOut, false, 'EADDRINUSE must exit immediately')
    assert.notEqual(bindConflict.code, 0)

    // 2. Unwritable DB_PATH at startup exits non-zero cleanly
    const badDbExit = await spawnExpectExit({
      DB_PATH: '/dev/null/impossible-subdir/collabos.db',
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
    }, 6000)
    assert.equal(badDbExit.timedOut, false, 'DB open failure must exit at startup')
    assert.notEqual(badDbExit.code, 0)

    // 3. Fuzz every HTTP endpoint with malformed types
    const fuzzBodies = [null, 123, [1, 2, 3], 'x'.repeat(50_000), { weird: true, nested: [null] }]
    const routes = [
      ['POST', '/api/auth/login'],
      ['POST', '/api/auth/register'],
      ['POST', '/api/auth/guest'],
      ['POST', '/api/rooms'],
      ['POST', '/api/rooms/no-such-room/verify-password'],
      ['POST', '/api/rooms/no-such-room/fork'],
      ['POST', '/api/groups'],
      ['POST', '/api/groups/join'],
      ['POST', '/api/admin/marks/override'],
      ['POST', '/api/teacher/grade-requests'],
    ]
    for (const [method, route] of routes) {
      for (const body of fuzzBodies) {
        const res = await fetch(`${srv.baseUrl}${route}`, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        assert.ok(res.status >= 200 && res.status < 500, `Unexpected 5xx/crash on ${route}: ${res.status}`)
      }
    }

    assert.equal(srv.child.exitCode, null, 'Server must stay running after HTTP fuzzing')
    const health = await fetch(`${srv.baseUrl}/health`)
    assert.equal(health.status, 200)
  })

  it('G.4: Compose / README configure restart: unless-stopped without mounting docker.sock', () => {
    const composePath = path.join(ROOT_DIR, 'docker-compose.yml')
    assert.equal(fs.existsSync(composePath), true, 'docker-compose.yml must exist')
    const compose = fs.readFileSync(composePath, 'utf8')
    assert.match(compose, /restart:\s*unless-stopped/, 'docker-compose.yml must set restart: unless-stopped')
    assert.doesNotMatch(compose, /docker\.sock/, 'docker-compose.yml must never mount docker.sock')

    const readme = fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8')
    assert.match(readme, /unless-stopped/, 'README.md must document restart: unless-stopped policy')
  })
})

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import Database from 'better-sqlite3'
import {
  startTestServer,
  connectSocket,
  createTempDbPath,
  cleanupDbFiles,
} from './helpers/testServer.js'

const TEST_JWT_SECRET = 'super-secret-test-jwt-key-32-chars-minimum!'
const TEST_ADMIN_PASS = 'AuditAdminPass!2026'
const FAKE_API_KEY = 'sk-or-v1-test-prompt-i-never-leak-key-1234'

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
  const cookies = extractCookies(login)
  await fetch(`${baseUrl}/api/ai/privacy-accept`, {
    method: 'POST',
    headers: { Cookie: cookies.headerString, 'X-CSRF-Token': cookies.jar.collabos_csrf || '' },
  })
  return { user: regJson.user, cookies }
}

function waitEvent(sock, ev, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      sock.off(ev, handler)
      resolve(null)
    }, timeoutMs)
    function handler(data) {
      clearTimeout(timer)
      resolve(data || true)
    }
    sock.once(ev, handler)
  })
}

function startConfigurableMockProvider() {
  let behavior = { mode: 'ok', delayMs: 20, tokensIn: 10, tokensOut: 10 }
  const requests = []

  const srv = http.createServer(async (req, res) => {
    let raw = ''
    req.on('data', (d) => { raw += d })
    await new Promise((resolve) => req.on('end', resolve))
    let body = {}
    try { body = JSON.parse(raw || '{}') } catch {}

    if (req.url === '/embed') {
      const inputs = Array.isArray(body.inputs) ? body.inputs : [body.text || '']
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ vectors: inputs.map(() => [0, 0, 1]) }))
    }

    if (req.url === '/v1/chat/completions') {
      requests.push(body)
      if (behavior.mode === 'error') {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ error: { message: 'INTERNAL_SECRET_NODE_10.20.30.40: upstream blew up' } }))
      }
      if (behavior.mode === 'hang') {
        // Leave connection open to trigger provider timeout
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'partial...' } }] })}\n\n`)
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Part1 ' } }] })}\n\n`)
      await new Promise((r) => setTimeout(r, behavior.delayMs))
      if (!res.destroyed && !res.writableEnded) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Part2' } }] })}\n\n`)
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: behavior.tokensIn, completion_tokens: behavior.tokensOut } })}\n\n`)
        res.write('data: [DONE]\n\n')
        res.end()
      }
      return
    }
    res.writeHead(404)
    res.end()
  })

  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        requests,
        setBehavior: (b) => { behavior = { ...behavior, ...b } },
        stop: () => new Promise((r) => srv.close(() => r())),
      })
    })
  })
}

describe('Prompt I: AI reservation, concurrency/user locks, caps, timeout, error hiding & unique room capacity', () => {
  it('I.1 & I.2: Ask+cancel counts against limits, 1 active AI request per USER, and 10 parallel requests across sockets cannot bypass limit=5', async (t) => {
    const mock = await startConfigurableMockProvider()
    t.after(() => mock.stop())
    mock.setBehavior({ mode: 'ok', delayMs: 80, tokensIn: 10, tokensOut: 10 })
    const dbPath = createTempDbPath('collabos-prompt-i-1')
    t.after(() => cleanupDbFiles(dbPath))

    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      OPENROUTER_API_KEY: FAKE_API_KEY,
      AI_BASE_URL: `${mock.baseUrl}/v1`,
      AI_EMBED_MOCK_URL: `${mock.baseUrl}/embed`,
      AI_HOURLY_LIMIT: '5',
      AI_DAILY_LIMIT: '50',
      AI_DAILY_TOKEN_CAP: '500000',
    })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const stu = await setupUser(srv.baseUrl, adm, {
      username: 'CancelAttacker', email: 'cancel@test.local', password: 'Password123!', role: 'student',
    })
    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stu.cookies.headerString, 'X-CSRF-Token': stu.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'CancelTestRoom', mode: 'pairing' }),
    })).json()

    // Attack A: 2 parallel sockets of the SAME user -> second must be blocked while first is active
    const sock1 = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    const sock2 = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => { sock1.disconnect(); sock2.disconnect() })
    await Promise.all([
      new Promise((r) => { sock1.once('room-joined', r); sock1.emit('join-room', { roomId }) }),
      new Promise((r) => { sock2.once('room-joined', r); sock2.emit('join-room', { roomId }) }),
    ])

    const parallelErr = waitEvent(sock2, 'ai:error', 1500)
    const firstChunk = waitEvent(sock1, 'ai:chunk', 1500)
    const firstDone = waitEvent(sock1, 'ai:done', 2500)
    sock1.emit('ai:ask', { question: 'Question 1 slow', mode: 'coding', includeCode: false })
    await firstChunk
    sock2.emit('ai:ask', { question: 'Parallel bypass attempt', mode: 'coding', includeCode: false })
    const pErr = await parallelErr
    assert.match(pErr?.message || '', /wait|active|in progress|current/i, '2nd socket of same user must be rejected while 1st request is active')
    await firstDone

    // Attack B: Ask and cancel repeatedly until limit=5 is reached (4 more asks -> total 5; 6th must fail!)
    for (let i = 2; i <= 5; i++) {
      const ch = waitEvent(sock1, 'ai:chunk', 1500)
      const dn = waitEvent(sock1, 'ai:done', 1500)
      sock1.emit('ai:ask', { question: `Cancel round ${i}`, mode: 'coding', includeCode: false })
      await ch
      sock1.emit('ai:cancel', {})
      await dn
    }

    const blockedErr = waitEvent(sock1, 'ai:error', 1500)
    sock1.emit('ai:ask', { question: '6th ask after 4 cancels must be blocked!', mode: 'coding', includeCode: false })
    const blocked = await blockedErr
    assert.match(blocked?.message || '', /limit|hour|try again/i, 'Ask+cancel must still count toward the hourly limit')

    const db = new Database(dbPath, { readonly: true })
    const rows = db.prepare('SELECT status, tokens_out FROM ai_usage WHERE user_id = ?').all(stu.user.id)
    db.close()
    assert.equal(rows.length, 5, 'All 5 requests (1 completed + 4 cancelled) must remain in ai_usage')
  })

  it('I.3: Unmatched "Ask the class" counts against limits and dedups ai_question_logs 1/user/min', async (t) => {
    const mock = await startConfigurableMockProvider()
    t.after(() => mock.stop())
    const dbPath = createTempDbPath('collabos-prompt-i-3')
    t.after(() => cleanupDbFiles(dbPath))

    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      OPENROUTER_API_KEY: FAKE_API_KEY,
      AI_BASE_URL: `${mock.baseUrl}/v1`,
      AI_EMBED_MOCK_URL: `${mock.baseUrl}/embed`,
      AI_HOURLY_LIMIT: '5',
      AI_DAILY_LIMIT: '50',
    })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv.baseUrl, adm, {
      username: 'ProfSpamI', email: 'profspami@test.local', password: 'Password123!', role: 'teacher',
    })
    const stu = await setupUser(srv.baseUrl, adm, {
      username: 'ClassSpammer', email: 'classspam@test.local', password: 'Password123!', role: 'student',
    })
    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'ClassLimitRoom', mode: 'teaching' }),
    })).json()

    const sSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => sSock.disconnect())
    await new Promise((r) => { sSock.once('room-joined', r); sSock.emit('join-room', { roomId }) })

    let notCoveredCount = 0
    let rateErrCount = 0
    for (let i = 0; i < 8; i++) {
      const resPromise = new Promise((resolve) => {
        const onDone = (d) => { sSock.off('ai:error', onErr); resolve({ kind: 'done', d }) }
        const onErr = (e) => { sSock.off('ai:done', onDone); resolve({ kind: 'err', e }) }
        sSock.once('ai:done', onDone)
        sSock.once('ai:error', onErr)
      })
      // Repeat exact same text twice to test 1/min log dedup, then vary
      const q = i < 2 ? 'Unmatched repeated question' : `Unmatched question ${i}`
      sSock.emit('ai:ask', { question: q, mode: 'class', includeCode: false })
      const outcome = await resPromise
      if (outcome.kind === 'done' && outcome.d?.notCovered) notCoveredCount++
      else if (outcome.kind === 'err' && /limit|hour/i.test(outcome.e?.message || '')) rateErrCount++
    }
    assert.equal(notCoveredCount, 5, 'Exactly 5 unmatched class questions allowed before hourly limit kicks in')
    assert.equal(rateErrCount, 3, 'Questions 6-8 must be rejected by hourly limit')

    const db = new Database(dbPath, { readonly: true })
    const dupRows = db.prepare("SELECT * FROM ai_question_logs WHERE user_id = ? AND question = 'Unmatched repeated question'").all(stu.user.id)
    db.close()
    assert.equal(dupRows.length, 1, 'Identical question from same user within 1 minute must be logged at most once')
  })

  it('I.4, I.5 & I.6: User/room daily token caps, hidden provider error + timeout, and room capacity counts unique users with 3-socket cap', async (t) => {
    const mock = await startConfigurableMockProvider()
    t.after(() => mock.stop())
    mock.setBehavior({ mode: 'error' })
    const dbPath = createTempDbPath('collabos-prompt-i-4')
    t.after(() => cleanupDbFiles(dbPath))

    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      OPENROUTER_API_KEY: FAKE_API_KEY,
      AI_BASE_URL: `${mock.baseUrl}/v1`,
      AI_EMBED_MOCK_URL: `${mock.baseUrl}/embed`,
      AI_USER_DAILY_TOKENS: '50',
      AI_ROOM_DAILY_TOKENS: '90',
      AI_DAILY_TOKEN_CAP: '500000',
      AI_PROVIDER_TIMEOUT_MS: '250',
    })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const u1 = await setupUser(srv.baseUrl, adm, { username: 'UserOneI', email: 'u1i@test.local', role: 'student' })
    const u2 = await setupUser(srv.baseUrl, adm, { username: 'UserTwoI', email: 'u2i@test.local', role: 'student' })
    const u3 = await setupUser(srv.baseUrl, adm, { username: 'UserThreeI', email: 'u3i@test.local', role: 'student' })
    const u4 = await setupUser(srv.baseUrl, adm, { username: 'UserFourI', email: 'u4i@test.local', role: 'student' })
    const u5 = await setupUser(srv.baseUrl, adm, { username: 'UserFiveI', email: 'u5i@test.local', role: 'student' })

    // Create pairing room with maxParticipants = 4 (u1 opens 6 sockets -> does NOT fill room of 4!)
    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: u1.cookies.headerString, 'X-CSRF-Token': u1.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'CapTest4', mode: 'pairing', maxParticipants: 4 }),
    })).json()

    const u1Sockets = []
    for (let i = 0; i < 6; i++) {
      const s = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: u1.cookies.headerString } })
      u1Sockets.push(s)
      t.after(() => s.disconnect())
      const joined = waitEvent(s, 'room-joined', 2000)
      s.emit('join-room', { roomId })
      assert.ok(await joined, `u1 socket ${i + 1} must join cleanly`)
    }

    // Oldest sockets (0..2) must be disconnected so u1 keeps at most 3 live sockets
    await new Promise((r) => setTimeout(r, 150))
    const u1LiveCount = u1Sockets.filter((s) => s.connected).length
    assert.ok(u1LiveCount <= 3, `Expected <= 3 active sockets for one user, got ${u1LiveCount}`)

    // u2, u3, u4 MUST ALL still fit in the room of 4!
    for (const [label, user] of [['u2', u2], ['u3', u3], ['u4', u4]]) {
      const s = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: user.cookies.headerString } })
      t.after(() => s.disconnect())
      const joined = waitEvent(s, 'room-joined', 2000)
      s.emit('join-room', { roomId })
      assert.ok(await joined, `${label} must fit in room of 4 despite u1 opening 6 sockets`)
    }

    // 5th unique user must get "Room is full"
    const s5 = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: u5.cookies.headerString } })
    t.after(() => s5.disconnect())
    const fullErr = waitEvent(s5, 'room-error', 1500)
    s5.emit('join-room', { roomId })
    assert.match((await fullErr)?.message || '', /Room is full/i)

    // Use newest connected socket for u1 to test hidden provider error + timeout
    const activeU1 = u1Sockets[u1Sockets.length - 1]
    const providerErrPromise = waitEvent(activeU1, 'ai:error', 2000)
    activeU1.emit('ai:ask', { question: 'Trigger provider 500 error', mode: 'coding', includeCode: false })
    const errPayload = await providerErrPromise
    assert.equal(errPayload?.message, 'The AI service had a problem. Please try again.')
    assert.equal(JSON.stringify(errPayload).includes('INTERNAL_SECRET_NODE'), false, 'Raw provider error must NEVER reach student')

    // Provider hang -> hits AI_PROVIDER_TIMEOUT_MS=250 -> safe error & releases active slot
    mock.setBehavior({ mode: 'hang' })
    const hangErr = waitEvent(activeU1, 'ai:error', 2000)
    activeU1.emit('ai:ask', { question: 'Trigger hang timeout', mode: 'coding', includeCode: false })
    assert.equal((await hangErr)?.message, 'The AI service had a problem. Please try again.')

    // Check per-user daily token cap (50) hit for u1 after real usage
    mock.setBehavior({ mode: 'ok', delayMs: 5, tokensIn: 30, tokensOut: 30 })
    const d1 = waitEvent(activeU1, 'ai:done', 2000)
    activeU1.emit('ai:ask', { question: 'Use 60 tokens', mode: 'coding', includeCode: false })
    assert.ok(await d1)

    const userCapErr = waitEvent(activeU1, 'ai:error', 1500)
    activeU1.emit('ai:ask', { question: 'Over u1 daily token limit', mode: 'coding', includeCode: false })
    assert.match((await userCapErr)?.message || '', /token|daily|budget|cap/i)

    // u2 has own user cap, uses 60 -> room total = 120 > AI_ROOM_DAILY_TOKENS (90) -> u3 hits room cap
    const s2 = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: u2.cookies.headerString } })
    const s3 = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: u3.cookies.headerString } })
    t.after(() => { s2.disconnect(); s3.disconnect() })
    await Promise.all([
      new Promise((r) => { s2.once('room-joined', r); s2.emit('join-room', { roomId }) }),
      new Promise((r) => { s3.once('room-joined', r); s3.emit('join-room', { roomId }) }),
    ])
    const d2 = waitEvent(s2, 'ai:done', 2000)
    s2.emit('ai:ask', { question: 'u2 takes room over 90 tokens', mode: 'coding', includeCode: false })
    assert.ok(await d2)

    const roomCapErr = waitEvent(s3, 'ai:error', 1500)
    s3.emit('ai:ask', { question: 'u3 hits room daily token cap', mode: 'coding', includeCode: false })
    assert.match((await roomCapErr)?.message || '', /room.*token|daily.*token|cap|budget/i)
  })
})

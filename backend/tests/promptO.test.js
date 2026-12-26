import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import {
  startTestServer,
  connectSocket,
  createTempDbPath,
  cleanupDbFiles,
} from './helpers/testServer.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '../..')
const TEST_JWT_SECRET = 'super-secret-test-jwt-key-32-chars-minimum!'
const TEST_ADMIN_PASS = 'AuditAdminPass!2026'
const FAKE_API_KEY = 'sk-or-v1-test-prompt-o-key-0000000'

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

function startEdgeCaseAiServer() {
  let mode = 'long-single-line' // 'long-single-line' | 'stall-first-byte' | 'stall-mid-stream' | 'slow-stream'
  let abortedRequests = 0
  let totalSentChunks = 0

  const srv = http.createServer(async (req, res) => {
    let raw = ''
    req.on('data', (d) => { raw += d })
    await new Promise((resolve) => req.on('end', resolve))

    if (req.url === '/embed') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ vectors: [[0, 0, 1]] }))
    }

    if (req.url === '/v1/chat/completions') {
      let aborted = false
      res.on('close', () => {
        if (!res.writableEnded) {
          aborted = true
          abortedRequests++
        }
      })

      if (mode === 'stall-first-byte') {
        // Never send headers or first byte
        return
      }

      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })

      if (mode === 'stall-mid-stream') {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'First token ' } }] })}\n\n`)
        // Go silent forever after first chunk
        return
      }

      if (mode === 'slow-stream') {
        // Drip chunks every 60ms forever so total timeout triggers even though stream isn't idle
        const iv = setInterval(() => {
          if (aborted || res.writableEnded) {
            clearInterval(iv)
            return
          }
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'tick ' } }] })}\n\n`)
        }, 60)
        return
      }

      // 'long-single-line': stream 20 chunks of 100 chars (2000 chars total, NO newlines) slowly enough for abort to cut it early
      for (let i = 0; i < 20; i++) {
        if (aborted || res.destroyed) break
        totalSentChunks++
        const piece = `${String(i).padStart(2, '0')}_`.padEnd(100, 'a')
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`)
        await new Promise((r) => setTimeout(r, 20))
      }
      if (!aborted && !res.destroyed && !res.writableEnded) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 500 } })}\n\n`)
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
      resolve({
        baseUrl: `http://127.0.0.1:${srv.address().port}`,
        setMode: (m) => { mode = m },
        getAbortedCount: () => abortedRequests,
        getTotalSentChunks: () => totalSentChunks,
        stop: () => new Promise((r) => srv.close(() => r())),
      })
    })
  })
}

describe('Prompt O: Hints-only char cap + abort, stale reserved cleanup, 3-stage timeouts & socket eviction', () => {
  it('O.1: Long single-line answer in hints-only hits 800-char cap, aborts provider request, finalizes usage & appends shortened suffix', async (t) => {
    const mock = await startEdgeCaseAiServer()
    t.after(() => mock.stop())
    const dbPath = createTempDbPath('collabos-prompt-o-cap')
    t.after(() => cleanupDbFiles(dbPath))

    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      OPENROUTER_API_KEY: FAKE_API_KEY,
      AI_BASE_URL: `${mock.baseUrl}/v1`,
      AI_EMBED_MOCK_URL: `${mock.baseUrl}/embed`,
      AI_EMBED_PROVIDER: 'local-hash',
    })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv.baseUrl, adm, { username: 'ProfCapO', email: 'profcapo@test.local', role: 'teacher' })
    const stu = await setupUser(srv.baseUrl, adm, { username: 'StuCapO', email: 'stucapo@test.local', role: 'student' })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'CapORoom', mode: 'teaching' }),
    })).json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => { profSock.disconnect(); stuSock.disconnect() })
    await Promise.all([
      new Promise((r) => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) }),
      new Promise((r) => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) }),
    ])

    const polP = waitEvent(stuSock, 'ai:policy-changed', 1500)
    profSock.emit('ai:set-policy', { enabled: true, hintsOnly: true })
    await polP

    const chunks = []
    stuSock.on('ai:chunk', (d) => chunks.push(d.delta))
    const doneP = waitEvent(stuSock, 'ai:done', 3000)
    stuSock.emit('ai:ask', { question: 'Write a huge one-line answer', mode: 'coding', includeCode: false })
    const done = await doneP
    stuSock.removeAllListeners('ai:chunk')

    assert.ok(done, 'Expected ai:done after hints-only truncation')
    const answer = chunks.join('')
    assert.ok(answer.includes('(answer shortened in hints-only mode)'), `Expected shortened notice in answer, got: ${answer.slice(-80)}`)
    const beforeNotice = answer.replace(' (answer shortened in hints-only mode)', '')
    assert.ok(beforeNotice.length <= 800, `Expected <= 800 body chars in hints-only, got ${beforeNotice.length}`)
    assert.ok(mock.getAbortedCount() >= 1, 'Provider stream must be aborted when hints-only cap hits')
    assert.ok(mock.getTotalSentChunks() < 20, 'Aborted stream should stop sending remaining chunks')

    const db = new Database(dbPath, { readonly: true })
    const usage = db.prepare('SELECT status, tokens_out FROM ai_usage WHERE user_id = ?').get(stu.user.id)
    db.close()
    assert.equal(usage?.status, 'completed')
    assert.ok(usage?.tokens_out > 0 && usage?.tokens_out < 500, `Usage should record partial streamed tokens, got ${usage?.tokens_out}`)
  })

  it('O.2 & O.3: Stale reserved rows >2min are closed at boot; 3-stage timeouts (first-byte, chunk-idle, total) enforce limits cleanly', async (t) => {
    const mock = await startEdgeCaseAiServer()
    t.after(() => mock.stop())
    const dbPath = createTempDbPath('collabos-prompt-o-boot')
    t.after(() => cleanupDbFiles(dbPath))

    // Seed stale & recent 'reserved' rows using initial server boot
    const srv1 = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      AI_EMBED_PROVIDER: 'local-hash',
    })
    await srv1.stop()

    const dbSeed = new Database(dbPath)
    dbSeed.prepare("INSERT INTO ai_usage (id, user_id, room_id, tokens_in, tokens_out, status, created_at) VALUES ('stale-res-1', 'u-boot', 'r-boot', 42, 1024, 'reserved', datetime('now', '-5 minutes'))").run()
    dbSeed.prepare("INSERT INTO ai_usage (id, user_id, room_id, tokens_in, tokens_out, status, created_at) VALUES ('fresh-res-1', 'u-boot', 'r-boot', 15, 1024, 'reserved', datetime('now', '-10 seconds'))").run()
    dbSeed.close()

    const srv2 = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      OPENROUTER_API_KEY: FAKE_API_KEY,
      AI_BASE_URL: `${mock.baseUrl}/v1`,
      AI_EMBED_MOCK_URL: `${mock.baseUrl}/embed`,
      AI_EMBED_PROVIDER: 'local-hash',
      AI_FIRST_BYTE_TIMEOUT_MS: '180',
      AI_CHUNK_IDLE_TIMEOUT_MS: '180',
      AI_TOTAL_TIMEOUT_MS: '280',
    })
    t.after(() => srv2.stop())

    const dbCheck = new Database(dbPath, { readonly: true })
    const staleRow = dbCheck.prepare("SELECT status, tokens_in, tokens_out FROM ai_usage WHERE id = 'stale-res-1'").get()
    const freshRow = dbCheck.prepare("SELECT status FROM ai_usage WHERE id = 'fresh-res-1'").get()
    dbCheck.close()
    assert.equal(staleRow?.status, 'error', 'Stale reserved row >2m must become error at startup')
    assert.equal(staleRow?.tokens_in, 42)
    assert.equal(staleRow?.tokens_out, 1024)
    assert.equal(freshRow?.status, 'reserved', 'Recent reserved row <2m must remain untouched')

    const adm = extractCookies(await fetch(`${srv2.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const stu = await setupUser(srv2.baseUrl, adm, { username: 'StuTimeoutO', email: 'stutimeouto@test.local', role: 'student' })
    const { roomId } = await (await fetch(`${srv2.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stu.cookies.headerString, 'X-CSRF-Token': stu.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'TimeoutORoom', mode: 'pairing' }),
    })).json()

    const sock = await connectSocket(srv2.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => sock.disconnect())
    await new Promise((r) => { sock.once('room-joined', r); sock.emit('join-room', { roomId }) })

    for (const stallMode of ['stall-first-byte', 'stall-mid-stream', 'slow-stream']) {
      mock.setMode(stallMode)
      const errP = waitEvent(sock, 'ai:error', 2000)
      sock.emit('ai:ask', { question: `Test timeout mode ${stallMode}`, mode: 'coding', includeCode: false })
      const err = await errP
      assert.equal(err?.message, 'The AI service had a problem. Please try again.', `${stallMode} must abort on timeout and hide internal error`)
    }
  })

  it('O.4: Evicted 4th socket receives reason replaced-by-newer-connection without auto-reconnect loop; frontend handles message', async (t) => {
    const dbPath = createTempDbPath('collabos-prompt-o-evict')
    t.after(() => cleanupDbFiles(dbPath))

    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      AI_EMBED_PROVIDER: 'local-hash',
    })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const stu = await setupUser(srv.baseUrl, adm, { username: 'StuEvictO', email: 'stuevicto@test.local', role: 'student' })
    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stu.cookies.headerString, 'X-CSRF-Token': stu.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'EvictORoom', mode: 'pairing' }),
    })).json()

    // Connect 3 sockets mirroring frontend RoomContext reconnect guard
    const sockets = []
    let sock1ReplacedReason = null
    let sock1ReplacedMsg = null
    let sock1ReconnectAttempts = 0

    for (let i = 0; i < 3; i++) {
      const s = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
      if (i === 0) {
        s.on('session-replaced', ({ reason, message }) => {
          sock1ReplacedReason = reason
          sock1ReplacedMsg = message
          // Mirror frontend RoomContext: disable auto-reconnect when replaced
          if (reason === 'replaced-by-newer-connection') {
            s.io.opts.reconnection = false
            s.disconnect()
          }
        })
        s.io.on('reconnect_attempt', () => {
          sock1ReconnectAttempts++
        })
      }
      await new Promise((r) => { s.once('room-joined', r); s.emit('join-room', { roomId }) })
      sockets.push(s)
    }
    t.after(() => sockets.forEach((s) => s.disconnect()))

    // 4th connection joins -> evicts oldest socket (sockets[0]) cleanly without flapping
    const s4 = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => s4.disconnect())
    await new Promise((r) => { s4.once('room-joined', r); s4.emit('join-room', { roomId }) })
    await new Promise((r) => setTimeout(r, 200))

    assert.equal(sock1ReplacedReason, 'replaced-by-newer-connection')
    assert.match(sock1ReplacedMsg || '', /This room is open in another tab/i)
    assert.equal(sock1ReconnectAttempts, 0, 'Evicted socket must not enter a reconnect loop')

    // Verify 2 remaining sockets (sockets[1], sockets[2]) and s4 remain healthy without eviction
    assert.equal(sockets[1].connected, true)
    assert.equal(sockets[2].connected, true)
    assert.equal(s4.connected, true)

    // Verify frontend RoomContext handles replaced-by-newer-connection
    const rcSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/context/RoomContext.jsx'), 'utf8')
    assert.match(rcSrc, /replaced-by-newer-connection/)
    assert.match(rcSrc, /This room is open in another tab/)
  })
})

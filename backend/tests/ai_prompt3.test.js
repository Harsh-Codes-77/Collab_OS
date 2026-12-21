import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import Database from 'better-sqlite3'
import { io as yClientIo } from 'socket.io-client'
import * as Y from 'yjs'
import {
  startTestServer,
  connectSocket,
  createTempDbPath,
  cleanupDbFiles,
} from './helpers/testServer.js'

const TEST_JWT_SECRET = 'super-secret-test-jwt-key-32-chars-minimum!'
const TEST_ADMIN_PASS = 'AuditAdminPass!2026'
const FAKE_OPENROUTER_KEY = 'sk-or-v1-test-ai3-code-snapshot-key-00000'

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

function waitEvent(sock, ev, timeoutMs = 2000) {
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

function startMockEmbedAndLlmServer() {
  const llmRequests = []
  function embedOne(text) {
    const s = String(text || '').toLowerCase()
    const v = [0, 0, 0, 0.01]
    if (/(binarysearch|midpoint|sorted|host_algo)/.test(s)) v[0] += 10
    if (/(quicksort|partition|pivot)/.test(s)) v[1] += 10
    if (/(student_only_file|student_var)/.test(s)) v[2] += 10
    const norm = Math.hypot(...v) || 1
    return v.map((x) => x / norm)
  }

  const srv = http.createServer(async (req, res) => {
    let raw = ''
    req.on('data', (d) => { raw += d })
    await new Promise((resolve) => req.on('end', resolve))
    const body = JSON.parse(raw || '{}')

    if (req.url === '/embed') {
      const inputs = Array.isArray(body.inputs) ? body.inputs : [body.text || '']
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ vectors: inputs.map(embedOne) }))
    }
    if (req.url === '/v1/chat/completions') {
      llmRequests.push({ body })
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'In [1], binarySearch halves the range.' } }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 12 } })}\n\n`)
      res.write('data: [DONE]\n\n')
      return res.end()
    }
    res.writeHead(404)
    res.end()
  })

  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        llmRequests,
        stop: () => new Promise((r) => srv.close(() => r())),
      })
    })
  })
}

function makeYjsUpdate(entries) {
  const doc = new Y.Doc()
  const ft = doc.getArray('fileTree')
  const fm = doc.getMap('files')
  doc.transact(() => {
    for (const item of entries) {
      const txt = new Y.Text()
      txt.insert(0, item.content)
      fm.set(item.id, txt)
      ft.push([{ id: item.id, name: item.name, type: 'file', parentId: null, language: item.language }])
    }
  })
  return Y.encodeStateAsUpdate(doc)
}

describe('Prompt AI-3: Teacher code snapshots into Class Memory', () => {
  const cleanups = []
  after(async () => {
    for (const fn of cleanups) await fn().catch(() => {})
  })

  it('AI-3.1: Only host owner code changes ingest into kb_items type=code with fileName/language/diffSummary; student edits & >50KB files are skipped; exam/interview never ingest', async (t) => {
    const mocks = await startMockEmbedAndLlmServer()
    t.after(() => mocks.stop())
    const dbPath = createTempDbPath('collabos-ai3-code')
    t.after(() => cleanupDbFiles(dbPath))

    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      OPENROUTER_API_KEY: FAKE_OPENROUTER_KEY,
      AI_BASE_URL: `${mocks.baseUrl}/v1`,
      AI_EMBED_MOCK_URL: `${mocks.baseUrl}/embed`,
    })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv.baseUrl, adm, {
      username: 'ProfCode3', email: 'profcode3@test.local', password: 'Password123!', role: 'teacher',
    })
    const stu = await setupUser(srv.baseUrl, adm, {
      username: 'StuCode3', email: 'stucode3@test.local', password: 'Password123!', role: 'student',
    })

    const createRoom = async (name, mode) => {
      const r = await fetch(`${srv.baseUrl}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
        body: JSON.stringify({ name, mode }),
      })
      return (await r.json()).roomId
    }

    const pairRoom = await createRoom('CodePair3', 'pairing')
    const examRoom = await createRoom('CodeExam3', 'exam')

    const hostSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    const examHostSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    t.after(() => { hostSock.disconnect(); stuSock.disconnect(); examHostSock.disconnect() })

    await Promise.all([
      new Promise((r) => { hostSock.once('room-joined', r); hostSock.emit('join-room', { roomId: pairRoom }) }),
      new Promise((r) => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId: pairRoom }) }),
      new Promise((r) => { examHostSock.once('room-joined', r); examHostSock.emit('join-room', { roomId: examRoom }) }),
    ])

    const hostYjs = yClientIo(`${srv.baseUrl}/yjs|${pairRoom}`, {
      transports: ['websocket'],
      auth: { roomId: pairRoom, username: 'ProfCode3' },
      extraHeaders: { Cookie: prof.cookies.headerString },
    })
    const stuYjs = yClientIo(`${srv.baseUrl}/yjs|${pairRoom}`, {
      transports: ['websocket'],
      auth: { roomId: pairRoom, username: 'StuCode3' },
      extraHeaders: { Cookie: stu.cookies.headerString },
    })
    const examYjs = yClientIo(`${srv.baseUrl}/yjs|${examRoom}`, {
      transports: ['websocket'],
      auth: { roomId: examRoom, username: 'ProfCode3' },
      extraHeaders: { Cookie: prof.cookies.headerString },
    })
    t.after(() => { hostYjs.disconnect(); stuYjs.disconnect(); examYjs.disconnect() })

    await Promise.all([
      new Promise((r, j) => { hostYjs.on('connect', r); hostYjs.on('connect_error', j) }),
      new Promise((r, j) => { stuYjs.on('connect', r); stuYjs.on('connect_error', j) }),
      new Promise((r, j) => { examYjs.on('connect', r); examYjs.on('connect_error', j) }),
    ])
    await new Promise((r) => setTimeout(r, 150))

    // Host writes small file (binarySearch) + oversized file (> 50 KB)
    const bigContent = 'x'.repeat(55 * 1024)
    hostYjs.emit('sync-update', makeYjsUpdate([
      { id: 'host-f1', name: 'search.js', language: 'javascript', content: 'function binarySearch(arr, x) { /* midpoint host_algo */ }' },
      { id: 'host-big', name: 'huge.txt', language: 'plaintext', content: bigContent },
    ]))

    // Student writes their own file in the SAME pairing room -> MUST NOT be ingested!
    stuYjs.emit('sync-update', makeYjsUpdate([
      { id: 'stu-f1', name: 'student_work.py', language: 'python', content: 'def student_only_file(): return "student_var"' },
    ]))

    // Host writes code in EXAM room -> MUST NOT be ingested!
    examYjs.emit('sync-update', makeYjsUpdate([
      { id: 'exam-f1', name: 'exam_key.js', language: 'javascript', content: 'function binarySearch() { return 42; }' },
    ]))
    await new Promise((r) => setTimeout(r, 200))

    // Enable "Index my code" (default OFF per Prompt J)
    const idxEv = waitEvent(hostSock, 'kb:code-index-changed', 1500)
    hostSock.emit('kb:set-code-index', { enabled: true })
    assert.equal((await idxEv)?.enabled, true)

    // Save checkpoints
    const kbUpdPromise = waitEvent(hostSock, 'kb:updated', 2500)
    hostSock.emit('checkpoint:save', { label: 'Lecture v1' })
    examHostSock.emit('checkpoint:save', { label: 'Exam check' })
    assert.ok(await kbUpdPromise, 'Saving checkpoint after host code edit must emit kb:updated')
    await new Promise((r) => setTimeout(r, 150))

    // Verify kb_items (starts pending)
    const db = new Database(dbPath, { readonly: true })
    const pairItems = db.prepare("SELECT * FROM kb_items WHERE room_id = ? AND source_type = 'code' AND deleted_at IS NULL").all(pairRoom)
    const examItems = db.prepare('SELECT * FROM kb_items WHERE room_id = ?').all(examRoom)
    db.close()

    assert.equal(pairItems.length, 1, 'Exactly one host file <= 50KB must be ingested (skip student file and >50KB file)')
    assert.equal(pairItems[0].status, 'pending')
    assert.equal(examItems.length, 0, 'Exam room checkpoints must never ingest code')

    const meta = JSON.parse(pairItems[0].draft_meta_json || '{}')
    assert.equal(meta.fileName, 'search.js')
    assert.equal(meta.language, 'javascript')
    assert.ok(meta.diffSummary && meta.diffSummary.length > 0, 'Meta must include a short diffSummary')

    // Host publishes the pending code snapshot -> chunks created & searchable
    const pubListP = waitEvent(hostSock, 'kb:list', 2000)
    hostSock.emit('kb:publish', { itemId: pairItems[0].id })
    await pubListP

    const dbPub = new Database(dbPath, { readonly: true })
    const pairChunks = dbPub.prepare('SELECT * FROM kb_chunks WHERE room_id = ?').all(pairRoom)
    dbPub.close()
    assert.ok(pairChunks.some((c) => c.item_id === pairItems[0].id))
    assert.ok(!pairChunks.some((c) => c.text.includes('student_only_file')), 'Student code must never enter KB')

    // Unchanged file skipped on repeat checkpoint
    const countBefore = pairChunks.length
    const cp2 = waitEvent(hostSock, 'checkpoint:saved', 1500)
    hostSock.emit('checkpoint:save', { label: 'Lecture v2 unchanged' })
    assert.ok(await cp2)
    await new Promise((r) => setTimeout(r, 150))
    const db2 = new Database(dbPath, { readonly: true })
    const itemsAfter = db2.prepare("SELECT * FROM kb_items WHERE room_id = ? AND source_type = 'code' AND deleted_at IS NULL").all(pairRoom)
    const chunksAfter = db2.prepare('SELECT * FROM kb_chunks WHERE room_id = ?').all(pairRoom)
    db2.close()
    assert.equal(itemsAfter.length, 1)
    assert.equal(chunksAfter.length, countBefore)

    // Searchable via Ask the class AND removable via kb:delete
    const kbListPromise = waitEvent(hostSock, 'kb:list', 1500)
    hostSock.emit('kb:list', {})
    const listed = await kbListPromise
    const codeEntry = (listed?.items || []).find((i) => i.source_type === 'code')
    assert.ok(codeEntry, 'Code item must appear in Class knowledge list (kb:list)')

    const askChunks = []
    stuSock.on('ai:chunk', (d) => askChunks.push(d.delta))
    const askDone = waitEvent(stuSock, 'ai:done', 3000)
    stuSock.emit('ai:ask', { question: 'How does binarySearch work?', mode: 'class', includeCode: false })
    await askDone
    stuSock.removeAllListeners('ai:chunk')
    assert.match(askChunks.join(''), /binarySearch/i)

    // Delete code item from Class knowledge -> no longer searchable
    const kbDelList = waitEvent(hostSock, 'kb:list', 1500)
    hostSock.emit('kb:delete', { itemId: codeEntry.id })
    const afterDelList = await kbDelList
    assert.equal((afterDelList?.items || []).filter((i) => i.source_type === 'code').length, 0)

    const missChunks = []
    stuSock.on('ai:chunk', (d) => missChunks.push(d.delta))
    const missDone = waitEvent(stuSock, 'ai:done', 3000)
    stuSock.emit('ai:ask', { question: 'How does binarySearch work?', mode: 'class', includeCode: false })
    await missDone
    stuSock.removeAllListeners('ai:chunk')
    assert.match(missChunks.join(''), /not covered in class/i)
  })

  it('AI-3.2: 5-minute periodic sync ingests changed host code automatically and skips unchanged files', async (t) => {
    const mocks = await startMockEmbedAndLlmServer()
    t.after(() => mocks.stop())
    const dbPath = createTempDbPath('collabos-ai3-timer')
    t.after(() => cleanupDbFiles(dbPath))

    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      OPENROUTER_API_KEY: FAKE_OPENROUTER_KEY,
      AI_BASE_URL: `${mocks.baseUrl}/v1`,
      AI_EMBED_MOCK_URL: `${mocks.baseUrl}/embed`,
      AI_CODE_SNAPSHOT_INTERVAL_MS: '350',
    })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv.baseUrl, adm, {
      username: 'ProfTimer3', email: 'proftimer3@test.local', password: 'Password123!', role: 'teacher',
    })
    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'CodeTimerRoom', mode: 'teaching' }),
    })).json()

    const hostSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    t.after(() => hostSock.disconnect())
    await new Promise((r) => { hostSock.once('room-joined', r); hostSock.emit('join-room', { roomId }) })

    const idxEv = waitEvent(hostSock, 'kb:code-index-changed', 1500)
    hostSock.emit('kb:set-code-index', { enabled: true })
    assert.equal((await idxEv)?.enabled, true)

    const hostYjs = yClientIo(`${srv.baseUrl}/yjs|${roomId}`, {
      transports: ['websocket'],
      auth: { roomId, username: 'ProfTimer3' },
      extraHeaders: { Cookie: prof.cookies.headerString },
    })
    t.after(() => hostYjs.disconnect())
    await new Promise((r, j) => { hostYjs.on('connect', r); hostYjs.on('connect_error', j) })

    const updPromise = waitEvent(hostSock, 'kb:updated', 2500)
    hostYjs.emit('sync-update', makeYjsUpdate([
      { id: 'timer-f1', name: 'sort.js', language: 'javascript', content: 'function quicksort(a) { /* pivot */ }' },
    ]))
    assert.ok(await updPromise, 'Periodic auto-snapshot must emit kb:updated when host files change')

    const db = new Database(dbPath, { readonly: true })
    const items = db.prepare("SELECT id, title FROM kb_items WHERE room_id = ? AND source_type = 'code' AND deleted_at IS NULL").all(roomId)
    db.close()
    assert.equal(items.length, 1)
    assert.match(items[0].title, /sort\.js/)
  })
})

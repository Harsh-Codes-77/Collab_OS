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
const TEST_JWT_SECRET = 'super-secret-test-jwt-key-32-chars-minimum!'
const TEST_ADMIN_PASS = 'AuditAdminPass!2026'
const FAKE_OPENROUTER_KEY = 'sk-or-v1-test-ai4-voice-notes-key-00000'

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
    if (/(lexical|closure_scope_truth|environment)/.test(s)) v[0] += 10
    if (/(misheard_wrong_token|banana_typo)/.test(s)) v[1] += 10
    if (/(pending_secret_lecture|hidden_before_publish)/.test(s)) v[2] += 10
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
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'From [1], closure_scope_truth preserves outer lexical scope.' } }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 18, completion_tokens: 11 } })}\n\n`)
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

describe('Prompt AI-4: Teacher voice notes with review & publish', () => {
  it('AI-4.1 & AI-4.2: Enforces RBAC/mode/zod, buffers lines into pending voice kb_items (unsearchable), allows edit/delete lines, and publishes only edited text', async (t) => {
    const mocks = await startMockEmbedAndLlmServer()
    t.after(() => mocks.stop())
    const dbPath = createTempDbPath('collabos-ai4-voice')
    t.after(() => cleanupDbFiles(dbPath))

    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      OPENROUTER_API_KEY: FAKE_OPENROUTER_KEY,
      AI_BASE_URL: `${mocks.baseUrl}/v1`,
      AI_EMBED_MOCK_URL: `${mocks.baseUrl}/embed`,
      AI_VOICE_CHUNK_WINDOW_MS: '180',
    })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv.baseUrl, adm, {
      username: 'ProfVoice4', email: 'profvoice4@test.local', password: 'Password123!', role: 'teacher',
    })
    const stu = await setupUser(srv.baseUrl, adm, {
      username: 'StuVoice4', email: 'stuvoice4@test.local', password: 'Password123!', role: 'student',
    })

    const createRoom = async (name, mode) => {
      const r = await fetch(`${srv.baseUrl}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
        body: JSON.stringify({ name, mode }),
      })
      return (await r.json()).roomId
    }

    const teachRoom = await createRoom('VoiceTeach4', 'teaching')
    const examRoom = await createRoom('VoiceExam4', 'exam')

    const hostSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    const examHostSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    t.after(() => { hostSock.disconnect(); stuSock.disconnect(); examHostSock.disconnect() })

    await Promise.all([
      new Promise((r) => { hostSock.once('room-joined', r); hostSock.emit('join-room', { roomId: teachRoom }) }),
      new Promise((r) => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId: teachRoom }) }),
      new Promise((r) => { examHostSock.once('room-joined', r); examHostSock.emit('join-room', { roomId: examRoom }) }),
    ])

    // 1. Students CANNOT send kb:voice-lines
    const stuErr = waitEvent(stuSock, 'ai:error', 1500)
    stuSock.emit('kb:voice-lines', { lines: [{ text: 'pending_secret_lecture sneaky', timestamp: Date.now() }] })
    assert.ok(await stuErr, 'Student sending kb:voice-lines must be rejected')

    // 2. Exam / interview rooms CANNOT record voice notes
    const examErr = waitEvent(examHostSock, 'ai:error', 1500)
    examHostSock.emit('kb:voice-lines', { lines: [{ text: 'Exam answer leak', timestamp: Date.now() }] })
    assert.ok(await examErr, 'Exam room kb:voice-lines must be blocked')

    // 3. Zod rejects >1000 chars and malformed payloads without crashing
    const tooLongErr = waitEvent(hostSock, 'room-error', 1500)
    hostSock.emit('kb:voice-lines', { lines: [{ text: 'x'.repeat(1001), timestamp: Date.now() }] })
    assert.ok(await tooLongErr, 'Voice line exceeding 1000 chars must be rejected by zod')

    // 4. Host sends finalized voice sentences -> buffered into status='pending' kb_item
    const kbUpd = waitEvent(hostSock, 'kb:updated', 2500)
    const t0 = Date.now()
    hostSock.emit('kb:voice-lines', {
      lines: [
        { text: 'Welcome everyone, pending_secret_lecture starts now.', timestamp: t0 },
        { text: 'Delete this noise line banana_typo.', timestamp: t0 + 1000 },
      ],
    })
    assert.ok(await kbUpd, 'Flushed voice chunk should emit kb:updated for pending review')

    const dbPending = new Database(dbPath, { readonly: true })
    const pendingRows = dbPending.prepare("SELECT * FROM kb_items WHERE room_id = ? AND source_type = 'voice' AND deleted_at IS NULL").all(teachRoom)
    const pendingChunks = dbPending.prepare('SELECT * FROM kb_chunks WHERE room_id = ?').all(teachRoom)
    dbPending.close()

    assert.equal(pendingRows.length, 1, 'Expected one buffered pending voice kb_item')
    assert.equal(pendingRows[0].status, 'pending')
    assert.equal(pendingChunks.length, 0, 'Pending voice items must not be indexed into kb_chunks yet')

    // 5. Pending voice items MUST NOT be searchable in Ask the class
    const beforePubChunks = []
    stuSock.on('ai:chunk', (d) => beforePubChunks.push(d.delta))
    const beforePubDone = waitEvent(stuSock, 'ai:done', 3000)
    stuSock.emit('ai:ask', { question: 'Explain pending_secret_lecture', mode: 'class', includeCode: false })
    await beforePubDone
    stuSock.removeAllListeners('ai:chunk')
    assert.match(beforePubChunks.join(''), /not covered in class/i)
    assert.equal(mocks.llmRequests.length, 0, 'Pending item must not trigger LLM or match Class Memory')

    // 6. Teacher reviews pending item: edits text & deletes noisy line, then publishes
    const listPromise1 = waitEvent(hostSock, 'kb:list', 1500)
    hostSock.emit('kb:list', {})
    const listed1 = await listPromise1
    const voiceItem = (listed1?.items || []).find((i) => i.source_type === 'voice')
    assert.ok(voiceItem && voiceItem.status === 'pending')
    assert.equal((voiceItem.draftLines || []).length, 2)

    // Delete line 2 and edit line 1 via kb:voice-update
    const remainingLines = [
      { ...voiceItem.draftLines[0], text: 'Closures explain closure_scope_truth and lexical environment.' },
    ]
    const updListPromise = waitEvent(hostSock, 'kb:list', 1500)
    hostSock.emit('kb:voice-update', { itemId: voiceItem.id, lines: remainingLines })
    const updatedList = await updListPromise
    const editedItem = (updatedList?.items || []).find((i) => i.id === voiceItem.id)
    assert.equal(editedItem.status, 'pending')
    assert.equal((editedItem.draftLines || []).length, 1)

    // Publish to class memory
    const pubDonePromise = waitEvent(hostSock, 'kb:list', 2000)
    hostSock.emit('kb:voice-publish', { itemId: voiceItem.id })
    const publishedList = await pubDonePromise
    const pubItem = (publishedList?.items || []).find((i) => i.id === voiceItem.id)
    assert.equal(pubItem.status, 'published')

    // 7. Edited text is indexed; deleted noise is NOT indexed
    const askEditedChunks = []
    stuSock.on('ai:chunk', (d) => askEditedChunks.push(d.delta))
    const askEditedDone = waitEvent(stuSock, 'ai:done', 3000)
    stuSock.emit('ai:ask', { question: 'What is closure_scope_truth?', mode: 'class', includeCode: false })
    await askEditedDone
    stuSock.removeAllListeners('ai:chunk')
    assert.match(askEditedChunks.join(''), /closure_scope_truth/i)

    const askDeletedChunks = []
    stuSock.on('ai:chunk', (d) => askDeletedChunks.push(d.delta))
    const askDeletedDone = waitEvent(stuSock, 'ai:done', 3000)
    stuSock.emit('ai:ask', { question: 'Explain banana_typo', mode: 'class', includeCode: false })
    await askDeletedDone
    stuSock.removeAllListeners('ai:chunk')
    assert.match(askDeletedChunks.join(''), /not covered in class/i)
  })

  it('AI-4.3: Enforces per-host rate limit on kb:voice-lines', async (t) => {
    const mocks = await startMockEmbedAndLlmServer()
    t.after(() => mocks.stop())
    const dbPath = createTempDbPath('collabos-ai4-rate')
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
      username: 'ProfVoiceRate', email: 'profvoicerate@test.local', password: 'Password123!', role: 'teacher',
    })
    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'VoiceRateRoom', mode: 'teaching' }),
    })).json()

    const hostSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    t.after(() => hostSock.disconnect())
    await new Promise((r) => { hostSock.once('room-joined', r); hostSock.emit('join-room', { roomId }) })

    const errors = []
    hostSock.on('ai:error', (e) => errors.push(e?.message || 'err'))
    for (let i = 0; i < 35; i++) {
      hostSock.emit('kb:voice-lines', {
        lines: [{ text: `Sentence number ${i}`, timestamp: Date.now() + i * 100 }],
      })
    }
    await new Promise((r) => setTimeout(r, 400))
    assert.ok(errors.some((m) => /rate limit|too many/i.test(m)), `Expected voice rate limit error, got: ${JSON.stringify(errors)}`)
  })

  it('AI-4.4: Frontend includes Record class notes bar controls and Voice Review UI', () => {
    const editorSrc = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/pages/EditorPage.jsx'), 'utf8')
    const aiPanelSrc = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/components/AIHelpPanel.jsx'), 'utf8')

    assert.match(editorSrc, /Record class notes/i)
    assert.match(editorSrc, /SpeechRecognition|webkitSpeechRecognition/)
    assert.match(editorSrc, /Pause|Resume/i)
    assert.match(editorSrc, /converted to text/i)
    assert.match(editorSrc, /kb:voice-lines/)

    assert.match(aiPanelSrc, /Publish to class memory/i)
    assert.match(aiPanelSrc, /kb:voice-update/)
    assert.match(aiPanelSrc, /kb:voice-publish/)
  })
})

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as Y from 'yjs'
import * as AwarenessProtocol from 'y-protocols/awareness'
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
  return { user: regJson.user, cookies: extractCookies(login) }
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

describe('Audit fixes: Chat in Teaching mode, Live Whiteboard preview/broadcast, Fast OpenRouter routing & Panel fixes', () => {
  it('Chat: Read-only students in Teaching mode can send/receive chat, and chat rate limit emits chat:error (not room-error)', async (t) => {
    const dbPath = createTempDbPath('collabos-audit-chat')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv.baseUrl, adm, { username: 'ChatProf', email: 'chatprof@test.local', role: 'teacher' })
    const stu = await setupUser(srv.baseUrl, adm, { username: 'ChatStu', email: 'chatstu@test.local', role: 'student' })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'TeachingChat', mode: 'teaching' }),
    })).json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => { profSock.disconnect(); stuSock.disconnect() })

    await new Promise((r) => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) })
    const stuJoined = await new Promise((r) => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) })
    assert.equal(stuJoined.hasWriteAccess, false, 'Teaching student starts without write access (read-only)')

    // Student sends chat -> Host must receive it!
    const msgProm = waitEvent(profSock, 'chat:message', 2000)
    stuSock.emit('chat:send', { message: 'Hello Professor, question on line 5!' })
    const gotMsg = await msgProm
    assert.ok(gotMsg && gotMsg.username === 'ChatStu', 'Teaching read-only student chat must reach host')

    // Exceeding 30 messages/min emits chat:error (NEVER room-error which kills the IDE)
    let gotRoomErr = false
    stuSock.on('room-error', () => { gotRoomErr = true })
    const chatErrProm = waitEvent(stuSock, 'chat:error', 2000)
    for (let i = 0; i < 32; i++) {
      stuSock.emit('chat:send', { message: `msg-${i}` })
    }
    const chatErr = await chatErrProm
    assert.ok(chatErr && /limit/i.test(chatErr.message), 'Chat rate limit must emit chat:error')
    assert.equal(gotRoomErr, false, 'Chat rate limit must NOT emit room-error')

    // Chat state lives in RoomContext so closed ChatPanel does not drop live messages
    const ctxSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/context/RoomContext.jsx'), 'utf8')
    assert.match(ctxSrc, /chatMessages/)
    assert.match(ctxSrc, /chat:error/)
  })

  it('Whiteboard: Host live drawing streams via Yjs awareness to read-only student, host:focus-panel switches board, and WhiteboardPanel renders live previews', async (t) => {
    const dbPath = createTempDbPath('collabos-audit-wb')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv.baseUrl, adm, { username: 'WbProf', email: 'wbprof@test.local', role: 'teacher' })
    const stu = await setupUser(srv.baseUrl, adm, { username: 'WbStu', email: 'wbstu@test.local', role: 'student' })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'TeachingWb', mode: 'teaching' }),
    })).json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => { profSock.disconnect(); stuSock.disconnect() })
    await new Promise((r) => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) })
    await new Promise((r) => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) })

    // Connect Yjs sockets for host & read-only student
    const profYjs = await connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuYjs = await connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => { profYjs.disconnect(); stuYjs.disconnect() })

    const stuDoc = new Y.Doc()
    const stuAw = new AwarenessProtocol.Awareness(stuDoc)
    t.after(() => { try { stuAw.destroy(); stuDoc.destroy() } catch {} })
    const livePreviewProm = new Promise((resolve) => {
      stuYjs.on('awareness-update', (upd) => {
        try {
          AwarenessProtocol.applyAwarenessUpdate(stuAw, new Uint8Array(upd), 'remote')
          for (const [, st] of stuAw.getStates().entries()) {
            if (st?.wbPreview?.tool === 'pen') resolve(st.wbPreview)
          }
        } catch {}
      })
    })

    const hostDoc = new Y.Doc()
    const hostAw = new AwarenessProtocol.Awareness(hostDoc)
    t.after(() => { try { hostAw.destroy(); hostDoc.destroy() } catch {} })
    hostAw.setLocalStateField('wbPreview', { tool: 'pen', color: '#82aaff', points: [{ x: 10, y: 10 }, { x: 40, y: 40 }] })
    const enc = AwarenessProtocol.encodeAwarenessUpdate(hostAw, [hostDoc.clientID])
    profYjs.emit('awareness-update', Buffer.from(enc))

    const preview = await Promise.race([
      livePreviewProm,
      new Promise((r) => setTimeout(() => r(null), 2000)),
    ])
    assert.ok(preview && preview.points?.length === 2, 'Read-only student must receive host live whiteboard preview over Yjs awareness')

    // Host can focus panel (whiteboard) for class; student cannot
    const stuPanelProm = waitEvent(stuSock, 'room:focus-panel', 1500)
    profSock.emit('host:focus-panel', { panel: 'whiteboard' })
    const panelEv = await stuPanelProm
    assert.equal(panelEv?.panel, 'whiteboard', 'Teaching host must be able to broadcast active Whiteboard panel to students')

    const wbSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/components/WhiteboardPanel.jsx'), 'utf8')
    assert.match(wbSrc, /wbPreview/, 'WhiteboardPanel must stream and render live wbPreview awareness strokes')
    assert.match(wbSrc, /setPointerCapture/, 'WhiteboardPanel must use pointer capture while drawing')
  })

  it('AI: OpenRouter openrouter/free uses 3-model fast fallback, handles 400 mandatory-reasoning & empty-content reasoning retry cleanly', async (t) => {
    const captured = []
    let scenario = 'mandatory-reasoning-then-ok' // then 'empty-reasoning-then-ok'
    const mockSrv = http.createServer(async (req, res) => {
      let bodyStr = ''
      req.on('data', (c) => { bodyStr += c })
      await new Promise((r) => req.on('end', r))
      const body = JSON.parse(bodyStr || '{}')
      captured.push(body)

      if (scenario === 'mandatory-reasoning-then-ok') {
        if (body.reasoning && captured.length === 1) {
          res.writeHead(400, { 'Content-Type': 'application/json' })
          return res.end(JSON.stringify({ error: { message: 'Reasoning is mandatory for this endpoint and cannot be disabled.', code: 400 } }))
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Fast answer!' } }], usage: { prompt_tokens: 5, completion_tokens: 3 } })}\n\n`)
        res.write('data: [DONE]\n\n')
        return res.end()
      }

      if (scenario === 'empty-reasoning-then-ok') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        if (captured.length === 1) {
          // Simulates upstream reasoning model burning budget without content
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning: 'thinking...' } }] })}\n\n`)
          res.write('data: [DONE]\n\n')
          return res.end()
        }
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Recovered fallback answer!' } }], usage: { prompt_tokens: 5, completion_tokens: 4 } })}\n\n`)
        res.write('data: [DONE]\n\n')
        return res.end()
      }
    })
    await new Promise((r) => mockSrv.listen(0, '127.0.0.1', r))
    t.after(() => new Promise((r) => { mockSrv.closeAllConnections?.(); mockSrv.close(r) }))
    const port = mockSrv.address().port

    process.env.AI_PROVIDER = 'openrouter'
    process.env.OPENROUTER_API_KEY = 'sk-or-v1-test-key'
    process.env.AI_BASE_URL = `http://127.0.0.1:${port}/v1`
    process.env.AI_MODEL = 'openrouter/free'
    process.env.AI_ALLOW_FREE_FALLBACK = '1'

    const { askModel } = await import('../ai/llm.js')

    const r1 = await askModel({ system: 's', messages: [{ role: 'user', content: 'hi' }] })
    assert.equal(r1.text, 'Fast answer!')
    assert.ok(Array.isArray(captured[0].models) && captured[0].models.length <= 3 && captured[0].models.length >= 2, 'openrouter/free must include compact fast fallback models array (<=3)')
    assert.ok(captured[0].reasoning, 'openrouter must request reasoning exclusion first')

    captured.length = 0
    scenario = 'empty-reasoning-then-ok'
    const r2 = await askModel({ system: 's', messages: [{ role: 'user', content: 'hi' }] })
    assert.equal(r2.text, 'Recovered fallback answer!', 'Empty reasoning-only OpenRouter output must automatically retry fallback')
  })

  it('Frontend & Embeddings: Assignments brief upload sends cookies/CSRF, NotesHubPanel avoids re-list on activeNoteId, embed cache avoids /app EACCES', () => {
    const asgSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/components/AssignmentsPanel.jsx'), 'utf8')
    assert.match(asgSrc, /extract-document[\s\S]{0,180}credentials:\s*'include'/, 'Assignments brief upload must include credentials')
    assert.match(asgSrc, /extract-document[\s\S]{0,220}authHeaders/, 'Assignments brief upload must include CSRF authHeaders')

    const notesSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/components/NotesHubPanel.jsx'), 'utf8')
    assert.doesNotMatch(notesSrc, /\},\s*\[mainSocket,\s*isOpen,\s*activeNoteId\]\)/, 'NotesHubPanel socket effect must not depend on activeNoteId')

    const aiSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/components/AIHelpPanel.jsx'), 'utf8')
    assert.match(aiSrc, /onDisconnect[\s\S]{0,200}setLoading\(/, 'AIHelpPanel must clear loading on socket disconnect')
    assert.match(aiSrc, /'disconnect',\s*onDisconnect/, 'AIHelpPanel must subscribe to socket disconnect')

    const dlSrc = fs.readFileSync(path.join(ROOT_DIR, 'backend/scripts/download-model.js'), 'utf8')
    assert.match(dlSrc, /\.transformers-cache/, 'download-model must support local writable .transformers-cache fallback')
  })
})

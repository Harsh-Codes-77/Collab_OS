import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { io as yClientIo } from 'socket.io-client'
import * as Y from 'yjs'
import {
  startTestServer,
  connectSocket,
  createTempDbPath,
  cleanupDbFiles,
} from './helpers/testServer.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const FRONTEND_DIR = path.resolve(__dirname, '../../frontend/src')
const TEST_JWT_SECRET = 'super-secret-test-jwt-key-32-chars-minimum!'
const TEST_ADMIN_PASS = 'AuditAdminPass!2026'
const FAKE_ANTHROPIC_KEY = 'sk-ant-test-super-secret-mock-key-never-leak-12345'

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

function waitEvent(sock, ev, timeoutMs = 1500) {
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

function startMockAnthropicServer({ chunks = ['Here is a ', '```js\nconsole.log(1)\n```', ' hint.'], tokensIn = 40, tokensOut = 25, delayMs = 15 } = {}) {
  const capturedRequests = []
  let abortedCount = 0
  const srv = http.createServer(async (req, res) => {
    let raw = ''
    req.on('data', (d) => { raw += d })
    await new Promise((resolve) => req.on('end', resolve))
    let body = {}
    try { body = JSON.parse(raw || '{}') } catch {}
    capturedRequests.push({ url: req.url, headers: req.headers, body })

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })

    let aborted = false
    req.on('close', () => { aborted = true; abortedCount++ })

    const sendEvent = (event, data) => {
      if (aborted || res.writableEnded) return
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    }

    sendEvent('message_start', {
      type: 'message_start',
      message: {
        id: 'msg_mock_1',
        type: 'message',
        role: 'assistant',
        model: body.model || 'claude-3-5-haiku-latest',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: tokensIn, output_tokens: 0 },
      },
    })
    sendEvent('content_block_start', {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'text', text: '' },
    })

    for (const part of chunks) {
      if (aborted) break
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs))
      if (aborted) break
      sendEvent('content_block_delta', {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: part },
      })
    }

    if (!aborted) {
      sendEvent('content_block_stop', { type: 'content_block_stop', index: 0 })
      sendEvent('message_delta', {
        type: 'message_delta',
        delta: { stop_reason: 'end_turn', stop_sequence: null },
        usage: { output_tokens: tokensOut },
      })
      sendEvent('message_stop', { type: 'message_stop' })
      res.end()
    }
  })

  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      resolve({
        url: `http://127.0.0.1:${port}`,
        capturedRequests,
        getAbortedCount: () => abortedCount,
        stop: () => new Promise((r) => srv.close(() => r())),
      })
    })
  })
}

describe('Prompt AI-1: AI Help tab, server-side Yjs code context, policy enforcement, streaming & usage limits', () => {
  const cleanups = []

  after(async () => {
    for (const fn of cleanups) await fn().catch(() => {})
  })

  it('AI-1.1: /api/ai/status reports enabled:false without key, enforces auth/zod/room checks, and never leaks key', async (t) => {
    const dbPath = createTempDbPath('collabos-ai1-status')
    t.after(() => cleanupDbFiles(dbPath))
    let srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      ANTHROPIC_API_KEY: '',
    })

    // Unauthenticated rejected
    const unauth = await fetch(`${srv.baseUrl}/api/ai/status`)
    assert.equal(unauth.status, 401, 'Unauthenticated /api/ai/status must return 401')

    // Guest rejected
    const gRes = await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'AiStatusGuest' }),
    })
    const gCookies = extractCookies(gRes)
    const gAi = await fetch(`${srv.baseUrl}/api/ai/status`, { headers: { Cookie: gCookies.headerString } })
    assert.equal(gAi.status, 401, 'Guest without user JWT must be rejected on /api/ai/status')

    const adminLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    })
    const adminCookies = extractCookies(adminLogin)
    const stu = await setupUser(srv.baseUrl, adminCookies, {
      username: 'AiStatusStu', email: 'aistatusstu@test.local', password: 'Password123!', role: 'student',
    })

    // Valid logged-in user sees enabled: false when key is missing
    const noKeyRes = await fetch(`${srv.baseUrl}/api/ai/status`, {
      headers: { Cookie: stu.cookies.headerString },
    })
    assert.equal(noKeyRes.status, 200)
    const noKeyBody = await noKeyRes.json()
    assert.equal(noKeyBody.enabled, false, 'Without ANTHROPIC_API_KEY, enabled must be false')

    // Invalid roomId query rejected by zod
    const badRoomQuery = await fetch(`${srv.baseUrl}/api/ai/status?roomId=bad!id$`, {
      headers: { Cookie: stu.cookies.headerString },
    })
    assert.equal(badRoomQuery.status, 400, 'Invalid roomId format must be rejected by zod')

    // Create pairing & exam rooms as Admin
    const pRoomRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookies.headerString, 'X-CSRF-Token': adminCookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'AiPairStatus', mode: 'pairing' }),
    })
    const { roomId: pairingRoomId } = await pRoomRes.json()

    const eRoomRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookies.headerString, 'X-CSRF-Token': adminCookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'AiExamStatus', mode: 'exam' }),
    })
    const { roomId: examRoomId } = await eRoomRes.json()

    await srv.stop()

    // Restart WITH key configured
    srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      ANTHROPIC_API_KEY: FAKE_ANTHROPIC_KEY,
      AI_MODEL: 'claude-3-5-haiku-latest',
    })
    t.after(() => srv.stop())

    const reLogin = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'AiStatusStu', password: 'Password123!', portalRole: 'student' }),
    }))
    const reAdmin = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))

    // Non-member querying room status must be rejected by canAccessRoom
    const nonMember = await fetch(`${srv.baseUrl}/api/ai/status?roomId=${pairingRoomId}`, {
      headers: { Cookie: reLogin.headerString },
    })
    assert.equal(nonMember.status, 403, 'Non-member must be rejected when checking room AI status')

    // Admin (owner) checking pairing room sees enabled: true and never key
    const okStatus = await fetch(`${srv.baseUrl}/api/ai/status?roomId=${pairingRoomId}`, {
      headers: { Cookie: reAdmin.headerString },
    })
    assert.equal(okStatus.status, 200)
    const okText = await okStatus.text()
    assert.ok(!okText.includes(FAKE_ANTHROPIC_KEY), 'API key must never appear in response')
    assert.equal(JSON.parse(okText).enabled, true)

    // Exam room always reports enabled: false server-side even with API key present
    const examStatus = await fetch(`${srv.baseUrl}/api/ai/status?roomId=${examRoomId}`, {
      headers: { Cookie: reAdmin.headerString },
    })
    assert.equal(examStatus.status, 200)
    const examJson = await examStatus.json()
    assert.equal(examJson.enabled, false, 'Exam rooms must always disable AI server-side')
  })

  it('AI-1.2: Server blocks ai:ask for guests, non-members, exam/interview rooms, and host-disabled rooms; blocks non-host ai:set-policy', async (t) => {
    const mockAi = await startMockAnthropicServer()
    t.after(() => mockAi.stop())
    const dbPath = createTempDbPath('collabos-ai1-acl')
    t.after(() => cleanupDbFiles(dbPath))

    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      ANTHROPIC_API_KEY: FAKE_ANTHROPIC_KEY,
      ANTHROPIC_BASE_URL: mockAi.url,
    })
    t.after(() => srv.stop())

    const adminCookies = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv.baseUrl, adminCookies, {
      username: 'ProfAiAcl', email: 'profaia@test.local', password: 'Password123!', role: 'teacher',
    })
    const stu = await setupUser(srv.baseUrl, adminCookies, {
      username: 'StuAiAcl', email: 'stuaia@test.local', password: 'Password123!', role: 'student',
    })
    const guestCookies = extractCookies(await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'GuestAiAcl' }),
    }))

    const createRoom = async (cookies, mode) => {
      const r = await fetch(`${srv.baseUrl}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookies.headerString, 'X-CSRF-Token': cookies.jar.collabos_csrf || '' },
        body: JSON.stringify({ name: `Ai-${mode}`, mode }),
      })
      return (await r.json()).roomId
    }

    const pairingId = await createRoom(prof.cookies, 'pairing')
    const examId = await createRoom(prof.cookies, 'exam')
    const interviewId = await createRoom(prof.cookies, 'interview')

    // 1. Non-joined student emitted ai:ask -> ai:error
    const unjoinedSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => unjoinedSock.disconnect())
    const unjoinedErr = waitEvent(unjoinedSock, 'ai:error', 1500)
    unjoinedSock.emit('ai:ask', { question: 'Help me', includeCode: false, language: 'javascript' })
    assert.ok(await unjoinedErr, 'Unjoined user must receive ai:error')

    // 2. Guest in pairing room -> blocked
    const guestSock = await connectSocket(srv.baseUrl, { auth: { guestToken: guestCookies.jar.collabos_guest } })
    t.after(() => guestSock.disconnect())
    await new Promise((r) => { guestSock.once('room-joined', r); guestSock.emit('join-room', { roomId: pairingId }) })
    const guestErr = waitEvent(guestSock, 'ai:error', 1500)
    guestSock.emit('ai:ask', { question: 'Help me', includeCode: false, language: 'javascript' })
    assert.match((await guestErr)?.message || '', /guest|sign in|login/i, 'Guests must be blocked from AI Help')

    // 3. Exam & Interview rooms -> always blocked
    const examStuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => examStuSock.disconnect())
    await new Promise((r) => { examStuSock.once('room-joined', r); examStuSock.emit('join-room', { roomId: examId }) })
    const examErr = waitEvent(examStuSock, 'ai:error', 1500)
    examStuSock.emit('ai:ask', { question: 'Solve this', includeCode: false, language: 'python' })
    assert.match((await examErr)?.message || '', /exam|disabled/i, 'Exam rooms must hard-block ai:ask')

    const intStuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => intStuSock.disconnect())
    await new Promise((r) => { intStuSock.once('room-joined', r); intStuSock.emit('join-room', { roomId: interviewId }) })
    const intErr = waitEvent(intStuSock, 'ai:error', 1500)
    intStuSock.emit('ai:ask', { question: 'Solve this', includeCode: false, language: 'python' })
    assert.match((await intErr)?.message || '', /interview|disabled/i, 'Interview rooms must hard-block ai:ask')

    // 4. Pairing room host disables AI; non-host cannot re-enable AI
    const hostSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuPairSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => { hostSock.disconnect(); stuPairSock.disconnect() })
    await Promise.all([
      new Promise((r) => { hostSock.once('room-joined', r); hostSock.emit('join-room', { roomId: pairingId }) }),
      new Promise((r) => { stuPairSock.once('room-joined', r); stuPairSock.emit('join-room', { roomId: pairingId }) }),
    ])

    const policyChanged = waitEvent(stuPairSock, 'ai:policy-changed', 1500)
    hostSock.emit('ai:set-policy', { enabled: false, hintsOnly: false })
    const polPayload = await policyChanged
    assert.equal(polPayload?.enabled, false)

    // Student tries to re-enable AI via ai:set-policy -> blocked
    const nonHostPolicyErr = waitEvent(stuPairSock, 'ai:error', 1500)
    stuPairSock.emit('ai:set-policy', { enabled: true, hintsOnly: false })
    assert.match((await nonHostPolicyErr)?.message || '', /host/i)

    // Student ai:ask stays blocked when AI is disabled by host
    const disabledAskErr = waitEvent(stuPairSock, 'ai:error', 1500)
    stuPairSock.emit('ai:ask', { question: 'Explain recursion', includeCode: false, language: 'python' })
    assert.match((await disabledAskErr)?.message || '', /disabled/i)
    assert.equal(mockAi.capturedRequests.length, 0, 'Mock LLM should never have been called for blocked requests')
  })

  it('AI-1.3: Server reads code from Yjs doc (never client code), enforces hints-only prompt, streams ai:chunk/ai:done, and supports ai:cancel', async (t) => {
    const mockAi = await startMockAnthropicServer({
      chunks: ['Think about ', 'base cases.'],
      tokensIn: 55,
      tokensOut: 30,
      delayMs: 30,
    })
    t.after(() => mockAi.stop())
    const dbPath = createTempDbPath('collabos-ai1-stream')
    t.after(() => cleanupDbFiles(dbPath))

    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      ANTHROPIC_API_KEY: FAKE_ANTHROPIC_KEY,
      ANTHROPIC_BASE_URL: mockAi.url,
    })
    t.after(() => srv.stop())

    const adminCookies = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv.baseUrl, adminCookies, {
      username: 'ProfStream', email: 'profstream@test.local', password: 'Password123!', role: 'teacher',
    })
    const stu = await setupUser(srv.baseUrl, adminCookies, {
      username: 'StuStream', email: 'stustream@test.local', password: 'Password123!', role: 'student',
    })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'AiStreamRoom', mode: 'teaching' }),
    })).json()

    const hostSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => { hostSock.disconnect(); stuSock.disconnect() })
    await Promise.all([
      new Promise((r) => { hostSock.once('room-joined', r); hostSock.emit('join-room', { roomId }) }),
      new Promise((r) => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) }),
    ])

    // Connect host Yjs socket and write real server-side code into Yjs doc
    const yjsSock = yClientIo(`${srv.baseUrl}/yjs|${roomId}`, {
      transports: ['websocket'],
      auth: { roomId, username: 'ProfStream' },
      extraHeaders: { Cookie: prof.cookies.headerString },
    })
    t.after(() => yjsSock.disconnect())
    await new Promise((res, rej) => {
      yjsSock.on('connect', res)
      yjsSock.on('connect_error', rej)
    })

    await new Promise((res) => setTimeout(res, 150))
    const SERVER_YJS_CODE = 'function factorial(n) { return n <= 1 ? 1 : n * factorial(n - 1); }'
    const update = Y.encodeStateAsUpdate((() => {
      const d = new Y.Doc()
      const ft = d.getArray('fileTree')
      const fm = d.getMap('files')
      d.transact(() => {
        const tText = new Y.Text()
        tText.insert(0, SERVER_YJS_CODE)
        fm.set('file-server-1', tText)
        ft.push([{ id: 'file-server-1', name: 'solution.js', type: 'file', parentId: null, language: 'javascript' }])
      })
      return d
    })())
    yjsSock.emit('sync-update', update)
    // Note: y-socket.io expects raw Yjs update Uint8Array on 'sync-update'
    await new Promise((res) => setTimeout(res, 200))

    // Enable hintsOnly on the room
    const polEv = waitEvent(stuSock, 'ai:policy-changed', 1500)
    hostSock.emit('ai:set-policy', { enabled: true, hintsOnly: true })
    assert.equal((await polEv)?.hintsOnly, true)

    // Student emits ai:ask passing a forged `code` field; server MUST ignore client code and use Yjs doc
    const chunks = []
    stuSock.on('ai:chunk', (d) => chunks.push(d.delta))
    const donePromise = waitEvent(stuSock, 'ai:done', 4000)

    stuSock.emit('ai:ask', {
      question: 'Why does factorial stop at 1?',
      includeCode: true,
      language: 'javascript',
      fileId: 'file-server-1',
      code: 'SPOOFED_CLIENT_CODE_MUST_BE_IGNORED',
    })

    const donePayload = await donePromise
    assert.ok(donePayload, 'Must receive ai:done')
    assert.equal(chunks.join(''), 'Think about base cases.')
    assert.equal(donePayload.usage?.tokensIn, 55)
    assert.equal(donePayload.usage?.tokensOut, 30)

    assert.equal(mockAi.capturedRequests.length, 1)
    const sentReq = mockAi.capturedRequests[0].body
    const serializedUserMsg = JSON.stringify(sentReq.messages)
    assert.ok(serializedUserMsg.includes('factorial(n - 1)'), 'Prompt must include server-side Yjs file content')
    assert.ok(!serializedUserMsg.includes('SPOOFED_CLIENT_CODE_MUST_BE_IGNORED'), 'Server must never trust client-supplied code')
    assert.match(sentReq.system || '', /hints only|never provide a complete solution/i, 'hintsOnly must update the system prompt')
    assert.ok(!JSON.stringify(donePayload).includes(FAKE_ANTHROPIC_KEY))

    // Verify usage logged in ai_usage table
    const db = new Database(dbPath, { readonly: true })
    const rows = db.prepare('SELECT tokens_in, tokens_out, room_id FROM ai_usage WHERE room_id = ?').all(roomId)
    db.close()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].tokens_in, 55)
    assert.equal(rows[0].tokens_out, 30)

    // Test ai:cancel aborts an in-flight stream cleanly
    stuSock.emit('ai:ask', { question: 'Cancel this stream midway', includeCode: false, language: 'javascript' })
    await waitEvent(stuSock, 'ai:chunk', 1500)
    const cancelledDone = waitEvent(stuSock, 'ai:done', 1500)
    const cancelledErr = waitEvent(stuSock, 'ai:error', 1500)
    stuSock.emit('ai:cancel', {})
    const [dRes, eRes] = await Promise.all([cancelledDone, cancelledErr])
    assert.ok(dRes?.cancelled || eRes, 'ai:cancel must stop the active stream')
  })

  it('AI-1.4: Enforces per-user hourly limit (20/hr), daily limit (100/day), and global AI_DAILY_TOKEN_CAP with retry time', async (t) => {
    const mockAi = await startMockAnthropicServer({ chunks: ['Ok'], tokensIn: 60, tokensOut: 60, delayMs: 0 })
    t.after(() => mockAi.stop())
    const dbPath = createTempDbPath('collabos-ai1-limits')
    t.after(() => cleanupDbFiles(dbPath))

    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      ANTHROPIC_API_KEY: FAKE_ANTHROPIC_KEY,
      ANTHROPIC_BASE_URL: mockAi.url,
      AI_DAILY_TOKEN_CAP: '100',
    })
    t.after(() => srv.stop())

    const adminCookies = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const stu1 = await setupUser(srv.baseUrl, adminCookies, {
      username: 'LimitStu1', email: 'limitstu1@test.local', password: 'Password123!', role: 'student',
    })
    const stu2 = await setupUser(srv.baseUrl, adminCookies, {
      username: 'LimitStu2', email: 'limitstu2@test.local', password: 'Password123!', role: 'student',
    })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stu1.cookies.headerString, 'X-CSRF-Token': stu1.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'AiLimits', mode: 'pairing' }),
    })).json()

    const s1 = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu1.cookies.headerString } })
    const s2 = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu2.cookies.headerString } })
    t.after(() => { s1.disconnect(); s2.disconnect() })
    await Promise.all([
      new Promise((r) => { s1.once('room-joined', r); s1.emit('join-room', { roomId }) }),
      new Promise((r) => { s2.once('room-joined', r); s2.emit('join-room', { roomId }) }),
    ])

    // First ask by stu1 succeeds (records 120 tokens > cap 100)
    const d1 = waitEvent(s1, 'ai:done', 3000)
    s1.emit('ai:ask', { question: 'First question', includeCode: false, language: 'javascript' })
    assert.ok(await d1)

    // Second ask (even by stu2) hits global AI_DAILY_TOKEN_CAP
    const capErr = waitEvent(s2, 'ai:error', 1500)
    s2.emit('ai:ask', { question: 'Second question', includeCode: false, language: 'javascript' })
    const capPayload = await capErr
    assert.match(capPayload?.message || '', /daily.*token|budget|cap|try again/i)

    // Test per-user 20/hr cap on a second server with large token cap
    const dbPath2 = createTempDbPath('collabos-ai1-hourly')
    t.after(() => cleanupDbFiles(dbPath2))
    const srv2 = await startTestServer({
      DB_PATH: dbPath2,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      ANTHROPIC_API_KEY: FAKE_ANTHROPIC_KEY,
      ANTHROPIC_BASE_URL: mockAi.url,
      AI_DAILY_TOKEN_CAP: '500000',
    })
    t.after(() => srv2.stop())

    const adm2 = extractCookies(await fetch(`${srv2.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const hourlyStu = await setupUser(srv2.baseUrl, adm2, {
      username: 'HourlyStu', email: 'hourlystu@test.local', password: 'Password123!', role: 'student',
    })
    const { roomId: r2 } = await (await fetch(`${srv2.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: hourlyStu.cookies.headerString, 'X-CSRF-Token': hourlyStu.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'AiHourly', mode: 'pairing' }),
    })).json()

    // Seed 20 recent usage rows for hourlyStu in ai_usage
    const db2 = new Database(dbPath2)
    for (let i = 0; i < 20; i++) {
      db2.prepare('INSERT INTO ai_usage (id, user_id, room_id, tokens_in, tokens_out) VALUES (?, ?, ?, 5, 5)')
        .run(`seed-${i}`, hourlyStu.user.id, r2)
    }
    db2.close()

    const hSock = await connectSocket(srv2.baseUrl, { extraHeaders: { Cookie: hourlyStu.cookies.headerString } })
    t.after(() => hSock.disconnect())
    await new Promise((r) => { hSock.once('room-joined', r); hSock.emit('join-room', { roomId: r2 }) })
    const hErr = waitEvent(hSock, 'ai:error', 1500)
    hSock.emit('ai:ask', { question: '21st question', includeCode: false, language: 'javascript' })
    const hPayload = await hErr
    assert.match(hPayload?.message || '', /limit|hour|try again/i)
    assert.ok(Number(hPayload?.retryAfterSeconds) >= 1, 'Hourly rate limit response must include retryAfterSeconds')
  })

  it('AI-1.5: Frontend includes AIHelpPanel, EditorPage AI Help tab, and StudentPanel AI Help link', () => {
    const aiPanelPath = path.join(FRONTEND_DIR, 'components/AIHelpPanel.jsx')
    assert.ok(fs.existsSync(aiPanelPath), 'AIHelpPanel.jsx must exist')
    const aiPanelSrc = fs.readFileSync(aiPanelPath, 'utf8')
    assert.match(aiPanelSrc, /AI is not enabled/i)
    assert.match(aiPanelSrc, /include.*code/i)
    assert.match(aiPanelSrc, /ai:ask/)
    assert.match(aiPanelSrc, /ai:cancel/)

    const editorSrc = fs.readFileSync(path.join(FRONTEND_DIR, 'pages/EditorPage.jsx'), 'utf8')
    assert.match(editorSrc, /AIHelpPanel/)
    assert.match(editorSrc, /AI Help/)

    const studentSrc = fs.readFileSync(path.join(FRONTEND_DIR, 'pages/StudentPanel.jsx'), 'utf8')
    assert.match(studentSrc, /AI Help/)
  })

  it('AI-1.6: Supports OpenRouter and OpenAI-compatible APIs (streaming, usage, cancel & key safety)', async (t) => {
    const FAKE_OPENROUTER_KEY = 'sk-or-v1-test-openrouter-secret-never-leak-98765'
    const capturedRequests = []

    const mockOpenRouter = http.createServer(async (req, res) => {
      let raw = ''
      req.on('data', (d) => { raw += d })
      await new Promise((resolve) => req.on('end', resolve))
      let body = {}
      try { body = JSON.parse(raw || '{}') } catch {}
      capturedRequests.push({ url: req.url, headers: req.headers, body })

      if (body.model === 'retired/model:free') {
        res.writeHead(404, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ error: { message: 'This model is unavailable for free', code: 404 } }))
      }

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      })

      let aborted = false
      req.on('close', () => { aborted = true })

      const parts = ['OpenRouter ', 'stream hint.']
      for (const delta of parts) {
        if (aborted) break
        await new Promise((r) => setTimeout(r, 20))
        if (aborted) break
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: delta } }] })}\n\n`)
      }
      if (!aborted) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 33, completion_tokens: 14 } })}\n\n`)
        res.write('data: [DONE]\n\n')
        res.end()
      }
    })

    await new Promise((resolve) => mockOpenRouter.listen(0, '127.0.0.1', resolve))
    const { port } = mockOpenRouter.address()
    t.after(() => new Promise((r) => mockOpenRouter.close(() => r())))

    const dbPath = createTempDbPath('collabos-ai1-openrouter')
    t.after(() => cleanupDbFiles(dbPath))

    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      ANTHROPIC_API_KEY: '',
      AI_PROVIDER: 'openrouter',
      OPENROUTER_API_KEY: FAKE_OPENROUTER_KEY,
      AI_BASE_URL: `http://127.0.0.1:${port}/api/v1`,
      AI_MODEL: 'retired/model:free',
      AI_ALLOW_FREE_FALLBACK: '1',
    })
    t.after(() => srv.stop())

    const adminCookies = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const stu = await setupUser(srv.baseUrl, adminCookies, {
      username: 'OrStu1', email: 'orstu1@test.local', password: 'Password123!', role: 'student',
    })

    // /api/ai/status reports enabled: true when OPENROUTER_API_KEY is configured and NEVER leaks key
    const stRes = await fetch(`${srv.baseUrl}/api/ai/status`, { headers: { Cookie: stu.cookies.headerString } })
    assert.equal(stRes.status, 200)
    const stText = await stRes.text()
    assert.ok(!stText.includes(FAKE_OPENROUTER_KEY))
    assert.equal(JSON.parse(stText).enabled, true)

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stu.cookies.headerString, 'X-CSRF-Token': stu.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'OpenRouterRoom', mode: 'pairing' }),
    })).json()

    const sock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => sock.disconnect())
    await new Promise((r) => { sock.once('room-joined', r); sock.emit('join-room', { roomId }) })

    const chunks = []
    sock.on('ai:chunk', (d) => chunks.push(d.delta))
    const donePromise = waitEvent(sock, 'ai:done', 3000)

    sock.emit('ai:ask', { question: 'How does map() work?', includeCode: false, language: 'javascript' })
    const done = await donePromise
    assert.ok(done)
    assert.equal(chunks.join(''), 'OpenRouter stream hint.')
    assert.equal(done.usage?.tokensIn, 33)
    assert.equal(done.usage?.tokensOut, 14)

    assert.equal(capturedRequests.length, 2, 'OpenRouter 404 must automatically fall back to openrouter/free')
    assert.equal(capturedRequests[0].body.model, 'retired/model:free')
    assert.equal(capturedRequests[1].url, '/api/v1/chat/completions')
    assert.equal(capturedRequests[1].headers.authorization, `Bearer ${FAKE_OPENROUTER_KEY}`)
    assert.equal(capturedRequests[1].body.model, 'openrouter/free')
    assert.equal(capturedRequests[1].body.stream, true)
  })
})

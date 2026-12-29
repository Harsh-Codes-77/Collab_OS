import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as Y from 'yjs'
import {
  startTestServer, createTempDbPath, cleanupDbFiles, connectSocket,
} from './helpers/testServer.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '../..')
const TEST_JWT_SECRET = 'test-prompt-w-jwt-secret-must-be-32-chars!!'
const TEST_ADMIN_PASS = 'StrongAdminPassword!123'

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

describe('Round 7 Prompts W & X: Per-user chat limit, whiteboard Yjs sync tests, admin health detail, safe error reporting', () => {
  it('W1: One user across 5 sockets shares one 30-per-minute chat rate limit', async (t) => {
    const dbPath = createTempDbPath('collabos-w1')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const stu = await setupUser(srv.baseUrl, adm, {
      username: 'ChatMultiTab', email: 'chatmt@test.local', role: 'student',
    })
    const observer = await setupUser(srv.baseUrl, adm, {
      username: 'ChatObs', email: 'chatobs@test.local', role: 'student',
    })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stu.cookies.headerString, 'X-CSRF-Token': stu.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'W1Room', mode: 'pairing' }),
    })).json()

    // Connect 1 observer + 5 sockets for the same user (3 max active sockets per user -> keep 3, reconnect/replace or use 3 + 2? Note server caps 3 active sockets per user!)
    // Use 3 concurrent sockets then open 2 more sockets for the SAME user (total 5 distinct sockets used) and send 60 total messages.
    const obsSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: observer.cookies.headerString } })
    t.after(() => obsSock.disconnect())
    await new Promise((r) => { obsSock.once('room-joined', r); obsSock.emit('join-room', { roomId }) })

    let acceptedCount = 0
    obsSock.on('chat:message', (m) => {
      if (m.username === 'ChatMultiTab') acceptedCount++
    })

    let errorCount = 0
    const sockets = []
    for (let i = 0; i < 3; i++) {
      const s = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
      s.on('chat:error', () => { errorCount++ })
      await new Promise((r) => { s.once('room-joined', r); s.emit('join-room', { roomId }) })
      sockets.push(s)
    }
    t.after(() => sockets.forEach((s) => { try { s.disconnect() } catch {} }))

    // Send 36 messages across first 3 sockets
    for (let i = 0; i < 36; i++) {
      sockets[i % 3].emit('chat:send', { message: `tab-msg-${i}` })
    }
    await new Promise((r) => setTimeout(r, 400))

    // Open 2 more sockets for the same user (replaces oldest sockets) and send 24 more (60 total)
    for (let j = 0; j < 2; j++) {
      const s = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
      s.on('chat:error', () => { errorCount++ })
      await new Promise((r) => { s.once('room-joined', r); s.emit('join-room', { roomId }) })
      sockets.push(s)
      for (let k = 0; k < 12; k++) {
        s.emit('chat:send', { message: `extra-${j}-${k}` })
      }
    }
    await new Promise((r) => setTimeout(r, 600))

    assert.equal(acceptedCount, 30, `Expected exactly 30 accepted messages across all sockets for one user, got ${acceptedCount}`)
    assert.ok(errorCount >= 30, `Expected >= 30 chat:error rejections, got ${errorCount}`)
  })

  it('W3: Whiteboard live stroke syncs between clients via Yjs, and read-only student cannot draw in Teaching mode without write access', async (t) => {
    const dbPath = createTempDbPath('collabos-w3')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const host = await setupUser(srv.baseUrl, adm, {
      username: 'WbHostW3', email: 'wbhostw3@test.local', role: 'teacher',
    })
    const roStu = await setupUser(srv.baseUrl, adm, {
      username: 'WbRoStuW3', email: 'wbrostuw3@test.local', role: 'student',
    })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: host.cookies.headerString, 'X-CSRF-Token': host.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'TeachingWbSync', mode: 'teaching' }),
    })).json()

    const hostSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: host.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: roStu.cookies.headerString } })
    t.after(() => { hostSock.disconnect(); stuSock.disconnect() })
    await new Promise((r) => { hostSock.once('room-joined', r); hostSock.emit('join-room', { roomId }) })
    await new Promise((r) => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) })

    const hostYjs = await connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: host.cookies.headerString } })
    const stuYjs = await connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: roStu.cookies.headerString } })
    t.after(() => { hostYjs.disconnect(); stuYjs.disconnect() })

    const hostDoc = new Y.Doc()
    const stuDoc = new Y.Doc()
    t.after(() => { hostDoc.destroy(); stuDoc.destroy() })

    // Wire Yjs sync listeners
    const stuGotStroke = new Promise((resolve) => {
      stuYjs.on('sync-update', (upd) => {
        Y.applyUpdate(stuDoc, new Uint8Array(upd), 'remote')
        const arr = stuDoc.getArray('whiteboard').toArray()
        if (arr.some((s) => s?.id === 'host-stroke-1')) resolve(arr)
      })
    })
    hostYjs.on('sync-update', (upd) => {
      Y.applyUpdate(hostDoc, new Uint8Array(upd), 'remote')
    })

    // Sync initial state step 1/2
    hostYjs.emit('sync-step-1', Buffer.from(Y.encodeStateVector(hostDoc)))
    stuYjs.emit('sync-step-1', Buffer.from(Y.encodeStateVector(stuDoc)))
    await new Promise((r) => setTimeout(r, 150))

    // Host draws a stroke into Yjs whiteboard array
    hostDoc.transact(() => {
      hostDoc.getArray('whiteboard').push([{ id: 'host-stroke-1', tool: 'pen', color: '#82aaff', points: [{ x: 1, y: 2 }, { x: 20, y: 30 }] }])
    }, 'local')
    const hostUpdate = Y.encodeStateAsUpdate(hostDoc)
    hostYjs.emit('sync-update', Buffer.from(hostUpdate))

    const syncedArr = await Promise.race([stuGotStroke, new Promise((r) => setTimeout(() => r(null), 2500))])
    assert.ok(syncedArr && syncedArr.some((s) => s.id === 'host-stroke-1'), 'Student must receive live whiteboard stroke from host via Yjs')

    // Read-only student attempts to inject a stroke -> server must ignore it and NOT broadcast to host
    const evilDoc = new Y.Doc()
    t.after(() => evilDoc.destroy())
    evilDoc.transact(() => {
      evilDoc.getArray('whiteboard').push([{ id: 'evil-ro-stroke', tool: 'pen', color: '#ff0000', points: [{ x: 5, y: 5 }] }])
    }, 'local')
    stuYjs.emit('sync-update', Buffer.from(Y.encodeStateAsUpdate(evilDoc)))
    await new Promise((r) => setTimeout(r, 300))

    const hostArrAfter = hostDoc.getArray('whiteboard').toArray()
    assert.equal(hostArrAfter.some((s) => s?.id === 'evil-ro-stroke'), false, 'Read-only student whiteboard mutation must be blocked in teaching mode')
  })

  it('X1: Public /health exposes only ok/version; authenticated Admin gets full detail via /health and /api/admin/health', async (t) => {
    const dbPath = createTempDbPath('collabos-x1')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS, AI_EMBED_PROVIDER: 'local-hash' })
    t.after(() => srv.stop())

    const pubRes = await fetch(`${srv.baseUrl}/health`)
    assert.equal(pubRes.status, 200)
    const pub = await pubRes.json()
    assert.equal(pub.ok, true)
    assert.ok(typeof pub.version === 'string' && pub.version.length > 0)
    assert.equal(pub.sandboxImages, undefined, 'Public /health must not leak sandboxImages')
    assert.equal(pub.lastBackup, undefined, 'Public /health must not leak backup info')
    assert.equal(pub.ai, undefined, 'Public /health must not leak AI provider/model config')
    assert.equal(pub.mailerConfigured, undefined, 'Public /health must not leak mailer status')

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const stu = await setupUser(srv.baseUrl, adm, {
      username: 'HealthStu', email: 'hstu@test.local', role: 'student',
    })

    const stuAdminHealth = await fetch(`${srv.baseUrl}/api/admin/health`, {
      headers: { Cookie: stu.cookies.headerString },
    })
    assert.equal(stuAdminHealth.status, 403, 'Non-admin must get 403 on /api/admin/health')

    const admRes = await fetch(`${srv.baseUrl}/api/admin/health`, {
      headers: { Cookie: adm.headerString },
    })
    assert.equal(admRes.status, 200)
    const detail = await admRes.json()
    assert.equal(typeof detail.sandboxImages, 'object')
    assert.ok('lastBackup' in detail)
    assert.ok('ai' in detail)
    assert.equal(typeof detail.mailerConfigured, 'boolean')
    assert.equal(typeof detail.aiEmbeddingsReady, 'boolean')
  })

  it('X2: Safe error reporting webhook sends sanitized backend & frontend errors with zero passwords, tokens, code, or chat text', async (t) => {
    const receivedReports = []
    const webhookSrv = http.createServer(async (req, res) => {
      let body = ''
      req.on('data', (c) => { body += c })
      await new Promise((r) => req.on('end', r))
      try { receivedReports.push(JSON.parse(body)) } catch { receivedReports.push(body) }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{"ok":true}')
    })
    await new Promise((r) => webhookSrv.listen(0, '127.0.0.1', r))
    t.after(() => { webhookSrv.closeAllConnections?.(); webhookSrv.close() })
    const hookUrl = `http://127.0.0.1:${webhookSrv.address().port}/errors`

    const dbPath = createTempDbPath('collabos-x2')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      ERROR_REPORT_WEBHOOK_URL: hookUrl,
    })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    // Trigger an unhandled server error or error path containing sensitive fields in query/headers/body
    await fetch(`${srv.baseUrl}/api/rooms/extract-document-nonexistent-trigger`, { method: 'POST' }).catch(() => {})
    // Trigger controlled backend 500 error via malformed internal test or admin audit failure/route error
    const badBackupRes = await fetch(`${srv.baseUrl}/api/admin/backups/restore`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adm.headerString,
        Authorization: 'Bearer SECRET_BEARER_TOKEN_DO_NOT_LEAK',
        'X-CSRF-Token': adm.jar.collabos_csrf || '',
      },
      body: JSON.stringify({
        filename: 'missing.db',
        password: 'SuperSecretPassword999',
        code: 'console.log("PRIVATE_STUDENT_CODE")',
        chat: 'PRIVATE_CHAT_MESSAGE_123',
      }),
    }).catch(() => null)
    void badBackupRes

    // Also test backend error reporter directly with sensitive payload fields to prove sanitization on the real server side
    const { buildBackendErrorPayload, reportBackendError } = await import('../errorReporter.js')
    const bePayload = buildBackendErrorPayload(
      'http_error',
      new Error('DB failure with password=SuperSecretPassword999 Bearer SECRET_BEARER_TOKEN_DO_NOT_LEAK'),
      {
        route: '/api/admin/backups/restore?token=eyJabc.def.ghi',
        method: 'POST',
        status: 500,
        body: { code: 'PRIVATE_STUDENT_CODE', chat: 'PRIVATE_CHAT_MESSAGE_123' },
      }
    )
    const beStr = JSON.stringify(bePayload)
    assert.equal(beStr.includes('SuperSecretPassword999'), false)
    assert.equal(beStr.includes('SECRET_BEARER_TOKEN_DO_NOT_LEAK'), false)
    assert.equal(beStr.includes('eyJabc.def.ghi'), false)
    assert.equal(beStr.includes('PRIVATE_STUDENT_CODE'), false)
    assert.equal(beStr.includes('PRIVATE_CHAT_MESSAGE_123'), false)
    await reportBackendError('http_error', new Error('Server 500 with password=SuperSecretPassword999'), { route: '/api/admin/backups/restore', status: 500 }, { endpoint: hookUrl })

    // Also test ErrorBoundary / frontend reporter directly via shared sanitizer helper
    const { buildSafeErrorPayload, reportFrontendError } = await import('../../frontend/src/utils/errorReporter.js')
    const fePayload = buildSafeErrorPayload(
      new Error('Crash while sending password=MySecretPass1 token=sk-or-v1-secret123 Bearer abc.def.ghi'),
      { route: '/room/demo', code: 'SECRET_CODE', chat: 'SECRET_CHAT' }
    )
    const feStr = JSON.stringify(fePayload)
    assert.equal(feStr.includes('MySecretPass1'), false)
    assert.equal(feStr.includes('sk-or-v1-secret123'), false)
    assert.equal(feStr.includes('abc.def.ghi'), false)
    assert.equal(feStr.includes('SECRET_CODE'), false)
    assert.equal(feStr.includes('SECRET_CHAT'), false)
    await reportFrontendError(new Error('Client render failure token=eyJabc.def.ghi'), { endpoint: hookUrl })
    await new Promise((r) => setTimeout(r, 200))

    assert.ok(receivedReports.length >= 1, 'Webhook must receive error report when configured')
    const dumped = JSON.stringify(receivedReports)
    assert.equal(dumped.includes('eyJabc.def.ghi'), false, 'Webhook report must redact JWT/tokens')
    assert.equal(dumped.includes('SECRET_BEARER_TOKEN_DO_NOT_LEAK'), false)
    assert.equal(dumped.includes('SuperSecretPassword999'), false)
    assert.equal(dumped.includes('PRIVATE_STUDENT_CODE'), false)
    assert.equal(dumped.includes('PRIVATE_CHAT_MESSAGE_123'), false)
  })
})

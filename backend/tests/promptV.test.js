import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  startTestServer, createTempDbPath, cleanupDbFiles, connectSocket,
} from './helpers/testServer.js'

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

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '../..')

const TEST_JWT_SECRET = 'test-prompt-v-jwt-secret-must-be-32-chars!!'
const TEST_ADMIN_PASS = 'StrongAdminPassword!123'
const FAKE_OR_KEY = 'sk-or-v1-test-prompt-v-key-00000000000'

function startMockOpenRouter({ failFirstWith429 = false, failAllWith429 = false, responseModel = 'actual/model-v1' } = {}) {
  const requests = []
  const srv = http.createServer(async (req, res) => {
    let bodyStr = ''
    req.on('data', (c) => { bodyStr += c })
    await new Promise((r) => req.on('end', r))
    let body = {}
    try { body = JSON.parse(bodyStr || '{}') } catch {}
    requests.push({ url: req.url, body })

    if (failAllWith429 || (failFirstWith429 && requests.length === 1)) {
      res.writeHead(429, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ error: { message: 'Rate limited upstream', code: 429 } }))
    }

    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(`data: ${JSON.stringify({
      model: responseModel,
      choices: [{ delta: { content: 'Answer from ' + responseModel } }],
      usage: { prompt_tokens: 12, completion_tokens: 6 },
    })}\n\n`)
    res.write('data: [DONE]\n\n')
    res.end()
  })
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      resolve({
        baseUrl: `http://127.0.0.1:${srv.address().port}/v1`,
        requests,
        stop: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r) }),
      })
    })
  })
}

describe('Round 7 Prompt V: AI provider honesty, explicit fallback opt-in, and model attribution', () => {
  it('V1: With AI_ALLOW_FREE_FALLBACK off, 429 returns generic error and never calls openrouter/free; privacy-info returns provider, model & freeFallbackEnabled=false', async (t) => {
    const mock = await startMockOpenRouter({ failAllWith429: true })
    t.after(() => mock.stop())

    const dbPath = createTempDbPath('collabos-v1-off')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      AI_PROVIDER: 'openrouter',
      OPENROUTER_API_KEY: FAKE_OR_KEY,
      AI_BASE_URL: mock.baseUrl,
      AI_MODEL: 'meta-llama/llama-3.3-70b-instruct',
      AI_EMBED_PROVIDER: 'local-hash',
    })
    t.after(() => srv.stop())

    const privRes = await fetch(`${srv.baseUrl}/api/ai/privacy-info`)
    assert.equal(privRes.status, 200)
    const priv = await privRes.json()
    assert.equal(priv.provider, 'openrouter')
    assert.equal(priv.model, 'meta-llama/llama-3.3-70b-instruct')
    assert.equal(priv.freeFallbackEnabled, false)

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const stu = await setupUser(srv.baseUrl, adm, {
      username: 'StuV1Off', email: 'stuv1off@test.local', role: 'student',
    })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stu.cookies.headerString, 'X-CSRF-Token': stu.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'V1OffRoom', mode: 'pairing' }),
    })).json()

    const sock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => sock.disconnect())
    await new Promise((r) => { sock.once('room-joined', r); sock.emit('join-room', { roomId }) })

    const errProm = waitEvent(sock, 'ai:error', 3000)
    sock.emit('ai:ask', { question: 'What is a closure?', mode: 'coding', includeCode: false })
    const errEv = await errProm
    assert.equal(errEv.message, 'The AI service had a problem. Please try again.')
    assert.equal(mock.requests.length, 1, 'Must NOT call a second/fallback model when AI_ALLOW_FREE_FALLBACK is off')
    assert.equal(mock.requests[0].body.model, 'meta-llama/llama-3.3-70b-instruct')
    assert.equal(mock.requests[0].body.models, undefined, 'Must NOT send OPENROUTER_FAST_FREE_MODELS list by default')
  })

  it('V1 & V2: With AI_ALLOW_FREE_FALLBACK=1, privacy-info/notice reflect free fallback, fallback model answers & logs warning + modelUsed + fallbackUsed to teacher & admin views', async (t) => {
    const mock = await startMockOpenRouter({
      failFirstWith429: true,
      responseModel: 'google/gemma-4-26b-a4b-it:free',
    })
    t.after(() => mock.stop())

    const dbPath = createTempDbPath('collabos-v2-on')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      AI_PROVIDER: 'openrouter',
      OPENROUTER_API_KEY: FAKE_OR_KEY,
      AI_BASE_URL: mock.baseUrl,
      AI_MODEL: 'meta-llama/llama-3.3-70b-instruct',
      AI_ALLOW_FREE_FALLBACK: '1',
      AI_EMBED_PROVIDER: 'local-hash',
    })
    t.after(() => srv.stop())

    const priv = await (await fetch(`${srv.baseUrl}/api/ai/privacy-info`)).json()
    assert.equal(priv.freeFallbackEnabled, true)
    assert.notEqual(priv.noticeVersion, '2026-12', 'AI_NOTICE_VERSION must be bumped so users re-accept notice')

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv.baseUrl, adm, {
      username: 'ProfV2', email: 'profv2@test.local', role: 'teacher',
    })
    const stu = await setupUser(srv.baseUrl, adm, {
      username: 'StuV2', email: 'stuv2@test.local', role: 'student',
    })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'V2ClassRoom', mode: 'teaching' }),
    })).json()

    const sock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => sock.disconnect())
    await new Promise((r) => { sock.once('room-joined', r); sock.emit('join-room', { roomId }) })

    const doneProm = waitEvent(sock, 'ai:done', 3000)
    sock.emit('ai:ask', { question: 'Explain recursion simply', mode: 'coding', includeCode: false })
    const done = await doneProm
    assert.ok(done && !done.cancelled)

    assert.equal(mock.requests.length, 2, 'Should fall back to second model when AI_ALLOW_FREE_FALLBACK=1')
    assert.match(srv.getLogs(), /fallback/i, 'Server must log a warning when falling back to another model')

    // Teacher detail & overview show actual modelUsed and fallbackUsed
    const tOver = await (await fetch(`${srv.baseUrl}/api/teacher/overview`, {
      headers: { Cookie: prof.cookies.headerString },
    })).json()
    assert.ok(tOver.aiInsights?.topQuestions?.length >= 1)
    const detail = await (await fetch(
      `${srv.baseUrl}/api/teacher/ai-insights/detail?roomId=${encodeURIComponent(roomId)}&question=${encodeURIComponent('Explain recursion simply')}`,
      { headers: { Cookie: prof.cookies.headerString } }
    )).json()
    assert.equal(detail.entries?.[0]?.modelUsed, 'google/gemma-4-26b-a4b-it:free')
    assert.equal(detail.entries?.[0]?.fallbackUsed, true)

    // Admin overview includes AI usage / model attribution
    const admOver = await (await fetch(`${srv.baseUrl}/api/admin/overview`, {
      headers: { Cookie: adm.headerString },
    })).json()
    assert.ok(Array.isArray(admOver.aiLogs), 'Admin overview must include aiLogs usage view')
    assert.equal(admOver.aiLogs[0]?.modelUsed, 'google/gemma-4-26b-a4b-it:free')
    assert.equal(admOver.aiLogs[0]?.fallbackUsed, true)

    // Frontend consent & privacy page include required free-model disclosure text
    const privSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/pages/PrivacyPage.jsx'), 'utf8')
    const panelSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/components/AIHelpPanel.jsx'), 'utf8')
    const expectedText = 'Your questions and class notes may be processed by one of several third-party free models.'
    assert.ok(privSrc.includes(expectedText), 'PrivacyPage.jsx must include free-model disclosure')
    assert.ok(panelSrc.includes(expectedText), 'AIHelpPanel.jsx must include free-model disclosure')
  })
})

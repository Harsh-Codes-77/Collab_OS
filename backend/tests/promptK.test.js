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
const FAKE_API_KEY = 'sk-or-v1-test-prompt-k-key-0000000'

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

async function setupUser(baseUrl, adminCookies, { username, email, password = 'Password123!', role, acceptPrivacy = true }) {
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
  if (acceptPrivacy) {
    await fetch(`${baseUrl}/api/ai/privacy-accept`, {
      method: 'POST',
      headers: { Cookie: cookies.headerString, 'X-CSRF-Token': cookies.jar.collabos_csrf || '' },
    })
  }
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

function startControllableEmbedLlmServer() {
  let embedMode = 'ok'
  let dim = 4
  const llmRequests = []

  const srv = http.createServer(async (req, res) => {
    let raw = ''
    req.on('data', (d) => { raw += d })
    await new Promise((resolve) => req.on('end', resolve))
    let body = {}
    try { body = JSON.parse(raw || '{}') } catch {}

    if (req.url === '/embed') {
      if (embedMode === 'fail') {
        res.writeHead(503, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ error: 'Model weights unavailable' }))
      }
      const inputs = Array.isArray(body.inputs) ? body.inputs : [body.text || '']
      const vecs = inputs.map((txt) => {
        const v = new Array(dim).fill(0)
        if (/lowvec_only_fts_match/.test(String(txt))) {
          // Make document vector orthogonal to query vector so cosine similarity is 0 (< 0.25)
          v[0] = 1
        } else if (/query_for_lowvec/.test(String(txt))) {
          v[1] = 1
        } else {
          v[2] = 1
        }
        return v
      })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ vectors: vecs }))
    }

    if (req.url === '/v1/chat/completions') {
      llmRequests.push(body)
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Answer from [1] ok.' } }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 15, completion_tokens: 8 } })}\n\n`)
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
        setEmbedMode: (m) => { embedMode = m },
        setDim: (d) => { dim = d },
        stop: () => new Promise((r) => srv.close(() => r())),
      })
    })
  })
}

describe('Prompt K: Embedding integrity, Docker/Compose/Env validation, privacy consent, and fast hybrid retrieval', () => {
  it('K.1 & K.6: Never falls back silently on embed failure, answers "Class Memory is rebuilding", rebuilds mismatched embed_model chunks, and keeps FTS hits with low cosine similarity', async (t) => {
    const mocks = await startControllableEmbedLlmServer()
    t.after(() => mocks.stop())
    const dbPath = createTempDbPath('collabos-prompt-k-embed')
    t.after(() => cleanupDbFiles(dbPath))

    const srv1 = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      OPENROUTER_API_KEY: FAKE_API_KEY,
      AI_BASE_URL: `${mocks.baseUrl}/v1`,
      AI_EMBED_MOCK_URL: `${mocks.baseUrl}/embed`,
      AI_EMBED_MODEL: 'model-v1',
    })

    const adm = extractCookies(await fetch(`${srv1.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv1.baseUrl, adm, { username: 'ProfEmbK', email: 'profembk@test.local', role: 'teacher' })
    const stu = await setupUser(srv1.baseUrl, adm, { username: 'StuEmbK', email: 'stuembk@test.local', role: 'student' })
    const { roomId } = await (await fetch(`${srv1.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'EmbedRoomK', mode: 'teaching' }),
    })).json()

    const hostSock = await connectSocket(srv1.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv1.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    await Promise.all([
      new Promise((r) => { hostSock.once('room-joined', r); hostSock.emit('join-room', { roomId }) }),
      new Promise((r) => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) }),
    ])

    // 1. Fail embedder -> saving shared note MUST NOT write fake hash vectors; item becomes needs-reindex!
    mocks.setEmbedMode('fail')
    const noteEv = waitEvent(hostSock, 'notes:updated', 2000)
    hostSock.emit('notes:save', { id: 'note-fail-1', scope: 'shared', title: 'Rebuild Note', content: 'lowvec_only_fts_match_keyword important concept' })
    assert.ok(await noteEv)
    await new Promise((r) => setTimeout(r, 200))

    const dbFail = new Database(dbPath, { readonly: true })
    const itemFail = dbFail.prepare("SELECT status FROM kb_items WHERE room_id = ? AND source_id = 'note-fail-1'").get(roomId)
    const chunksFail = dbFail.prepare('SELECT id FROM kb_chunks WHERE room_id = ?').all(roomId)
    dbFail.close()
    assert.equal(itemFail?.status, 'needs-reindex', 'Failed embedder must mark item needs-reindex (no silent hash vectors)')
    assert.equal(chunksFail.length, 0)

    // Student asking while needs-reindex exists -> gets "Class Memory is rebuilding"
    const rebChunks = []
    stuSock.on('ai:chunk', (d) => rebChunks.push(d.delta))
    const rebDone = waitEvent(stuSock, 'ai:done', 2500)
    stuSock.emit('ai:ask', { question: 'What is lowvec_only_fts_match_keyword?', mode: 'class', includeCode: false })
    await rebDone
    stuSock.removeAllListeners('ai:chunk')
    assert.match(rebChunks.join(''), /rebuilding/i)

    // 2. Restore embedder -> Admin re-embeds (or model upgrade on restart) -> chunks written with embed_model='model-v1', embed_dim=4
    mocks.setEmbedMode('ok')
    const reembedRes = await fetch(`${srv1.baseUrl}/api/admin/kb/reembed`, {
      method: 'POST',
      headers: { Cookie: adm.headerString, 'X-CSRF-Token': adm.jar.collabos_csrf || '' },
    })
    assert.equal(reembedRes.status, 200)

    const dbOk1 = new Database(dbPath, { readonly: true })
    const c1 = dbOk1.prepare('SELECT embed_model, embed_dim, embedding FROM kb_chunks WHERE room_id = ?').get(roomId)
    dbOk1.close()
    assert.equal(c1?.embed_model, 'model-v1')
    assert.equal(c1?.embed_dim, 4)
    assert.equal(c1?.embedding.byteLength, 16)

    // Keyword FTS match with 0 cosine similarity still survives threshold!
    const ftsDone = waitEvent(stuSock, 'ai:done', 2500)
    stuSock.emit('ai:ask', { question: 'query_for_lowvec lowvec_only_fts_match_keyword', mode: 'class', includeCode: false })
    const ftsPayload = await ftsDone
    assert.ok((ftsPayload?.sources || []).length >= 1, 'FTS keyword match must stay even when cosine similarity is low')

    hostSock.disconnect()
    stuSock.disconnect()
    await srv1.stop()

    // 3. Restart server with AI_EMBED_MODEL='model-v2' & dim=6 -> startup rebuilds mismatched chunks automatically!
    mocks.setDim(6)
    const srv2 = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      OPENROUTER_API_KEY: FAKE_API_KEY,
      AI_BASE_URL: `${mocks.baseUrl}/v1`,
      AI_EMBED_MOCK_URL: `${mocks.baseUrl}/embed`,
      AI_EMBED_MODEL: 'model-v2',
    })
    t.after(() => srv2.stop())

    const dbOk2 = new Database(dbPath, { readonly: true })
    const c2 = dbOk2.prepare('SELECT embed_model, embed_dim, embedding FROM kb_chunks WHERE room_id = ?').get(roomId)
    dbOk2.close()
    assert.equal(c2?.embed_model, 'model-v2')
    assert.equal(c2?.embed_dim, 6)
    assert.equal(c2?.embedding.byteLength, 24)
  })

  it('K.2, K.3 & K.4: docker-compose.yml passes all AI env vars, Dockerfile preloads model, .env.example leaves AI_MODEL blank, and provider/model mismatch fails startup', async () => {
    const composeSrc = fs.readFileSync(path.join(ROOT_DIR, 'docker-compose.yml'), 'utf8')
    for (const v of [
      'AI_PROVIDER', 'OPENROUTER_API_KEY', 'AI_API_KEY', 'AI_BASE_URL',
      'ANTHROPIC_API_KEY', 'AI_MODEL', 'AI_EMBED_MODEL',
      'AI_DAILY_TOKEN_CAP', 'AI_USER_DAILY_TOKENS', 'AI_ROOM_DAILY_TOKENS',
      'AI_HOURLY_LIMIT', 'AI_DAILY_LIMIT',
    ]) {
      assert.match(composeSrc, new RegExp(`\\b${v}\\b`), `docker-compose.yml must pass ${v}`)
    }

    const dockerSrc = fs.readFileSync(path.join(ROOT_DIR, 'Dockerfile'), 'utf8')
    assert.match(dockerSrc, /TRANSFORMERS_CACHE/)
    assert.match(dockerSrc, /download-model\.js/)
    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'backend/scripts/download-model.js')), 'backend/scripts/download-model.js must exist')

    const envExample = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8')
    assert.match(envExample, /^AI_MODEL=\s*$/m, '.env.example must leave AI_MODEL empty')

    const llmSrc = fs.readFileSync(path.join(ROOT_DIR, 'backend/ai/llm.js'), 'utf8')
    assert.equal(llmSrc.includes('claude-3-5-haiku-latest'), false, 'Old Anthropic model slug must be updated')

    // Provider/model mismatch must refuse startup cleanly
    const badDb = createTempDbPath('collabos-prompt-k-mismatch')
    await assert.rejects(
      () => startTestServer({
        DB_PATH: badDb,
        JWT_SECRET: TEST_JWT_SECRET,
        ADMIN_PASSWORD: TEST_ADMIN_PASS,
        AI_PROVIDER: 'anthropic',
        ANTHROPIC_API_KEY: 'sk-ant-test-key',
        AI_MODEL: 'openrouter/free',
      }),
      /exited early|mismatch|provider/i
    )
    cleanupDbFiles(badDb)
  })

  it('K.5: Enforces per-user AI privacy acceptance before ai:ask, exposes dynamic providerName, and includes /privacy page + AI tab notice', async (t) => {
    const mocks = await startControllableEmbedLlmServer()
    t.after(() => mocks.stop())
    const dbPath = createTempDbPath('collabos-prompt-k-privacy')
    t.after(() => cleanupDbFiles(dbPath))

    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      OPENROUTER_API_KEY: FAKE_API_KEY,
      AI_BASE_URL: `${mocks.baseUrl}/v1`,
      AI_EMBED_MOCK_URL: `${mocks.baseUrl}/embed`,
      AI_EMBED_PROVIDER: 'local-hash',
    })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    // Student does NOT accept privacy notice initially
    const stu = await setupUser(srv.baseUrl, adm, {
      username: 'PrivStuK', email: 'privstuk@test.local', role: 'student', acceptPrivacy: false,
    })
    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adm.headerString, 'X-CSRF-Token': adm.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'PrivRoomK', mode: 'teaching' }),
    })).json()

    // Public privacy-info & room ai/status report dynamic providerName ('OpenRouter')
    const pInfo = await (await fetch(`${srv.baseUrl}/api/ai/privacy-info`)).json()
    assert.equal(pInfo.providerName, 'OpenRouter')
    assert.equal(pInfo.retentionDays, 90)

    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    t.after(() => stuSock.disconnect())
    await new Promise((r) => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) })

    const stBefore = await (await fetch(`${srv.baseUrl}/api/ai/status?roomId=${roomId}`, {
      headers: { Cookie: stu.cookies.headerString },
    })).json()
    assert.equal(stBefore.providerName, 'OpenRouter')
    assert.equal(Boolean(stBefore.privacyAccepted), false)

    // Unaccepted user calling ai:ask MUST be rejected
    const errP = waitEvent(stuSock, 'ai:error', 1500)
    stuSock.emit('ai:ask', { question: 'Can I ask before consenting?', mode: 'coding', includeCode: false })
    const errPayload = await errP
    assert.match(errPayload?.message || '', /privacy|consent|accept/i)
    assert.equal(mocks.llmRequests.length, 0)

    // Accept privacy notice -> timestamp stored in DB -> ai:ask succeeds!
    const accRes = await fetch(`${srv.baseUrl}/api/ai/privacy-accept`, {
      method: 'POST',
      headers: { Cookie: stu.cookies.headerString, 'X-CSRF-Token': stu.cookies.jar.collabos_csrf || '' },
    })
    assert.equal(accRes.status, 200)
    const accJson = await accRes.json()
    assert.ok(accJson.acceptedAt)

    const doneP = waitEvent(stuSock, 'ai:done', 2500)
    stuSock.emit('ai:ask', { question: 'Can I ask now?', mode: 'coding', includeCode: false })
    assert.ok(await doneP)

    // Frontend checks
    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'frontend/src/pages/PrivacyPage.jsx')), 'PrivacyPage.jsx must exist')
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/app/App.jsx'), 'utf8')
    assert.match(appSrc, /path="\/privacy"/)
    const aiPanelSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/components/AIHelpPanel.jsx'), 'utf8')
    assert.match(aiPanelSrc, /Allow AI for this class/)
    assert.match(aiPanelSrc, /privacy-accept/)
  })
})

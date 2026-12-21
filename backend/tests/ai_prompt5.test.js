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
const FAKE_OPENROUTER_KEY = 'sk-or-v1-test-ai5-teacher-insights-0000'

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

function startMockEmbedAndLlmServer() {
  function embedOne(text) {
    const s = String(text || '').toLowerCase()
    const v = [0, 0, 0.01]
    if (/(recursion|base case)/.test(s)) v[0] += 10
    if (/(red-black|avl|balancing)/.test(s)) v[1] += 10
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
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Recursion always stops at a base case [1].' } }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 15, completion_tokens: 9 } })}\n\n`)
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
        stop: () => new Promise((r) => srv.close(() => r())),
      })
    })
  })
}

describe('Prompt AI-5: Teacher insights, topic gaps, student usage, privacy & 90-day retention', () => {
  it('AI-5.1: Teacher overview returns top questions, "not covered" topic gaps, and per-student usage counts without exposing student names on questions until detail is opened', async (t) => {
    const mocks = await startMockEmbedAndLlmServer()
    t.after(() => mocks.stop())
    const dbPath = createTempDbPath('collabos-ai5-insights')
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
      username: 'ProfIns5', email: 'profins5@test.local', password: 'Password123!', role: 'teacher',
    })
    const otherProf = await setupUser(srv.baseUrl, adm, {
      username: 'ProfOther5', email: 'profother5@test.local', password: 'Password123!', role: 'teacher',
    })
    const stuA = await setupUser(srv.baseUrl, adm, {
      username: 'StuInsAlpha', email: 'stualpha@test.local', password: 'Password123!', role: 'student',
    })
    const stuB = await setupUser(srv.baseUrl, adm, {
      username: 'StuInsBeta', email: 'stubeta@test.local', password: 'Password123!', role: 'student',
    })

    const createRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'AlgorithmsAI5', mode: 'teaching' }),
    })
    const { roomId } = await createRes.json()

    const hostSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const sockA = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stuA.cookies.headerString } })
    const sockB = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stuB.cookies.headerString } })
    t.after(() => { hostSock.disconnect(); sockA.disconnect(); sockB.disconnect() })

    await Promise.all([
      new Promise((r) => { hostSock.once('room-joined', r); hostSock.emit('join-room', { roomId }) }),
      new Promise((r) => { sockA.once('room-joined', r); sockA.emit('join-room', { roomId }) }),
      new Promise((r) => { sockB.once('room-joined', r); sockB.emit('join-room', { roomId }) }),
    ])

    // Seed teacher material on recursion
    const noteDone = waitEvent(hostSock, 'notes:updated', 2500)
    hostSock.emit('notes:save', {
      id: 'note-rec-5',
      scope: 'shared',
      title: 'Recursion Notes',
      content: 'Every recursion function must define a base case so calls terminate.',
    })
    assert.ok(await noteDone)
    await new Promise((r) => setTimeout(r, 150))

    const askAndWait = (sock, payload) => {
      const done = waitEvent(sock, 'ai:done', 3000)
      sock.emit('ai:ask', payload)
      return done
    }

    // Both students ask about recursion (covered); StuInsAlpha also asks a topic gap & a coding question
    await askAndWait(sockA, { question: 'How does recursion work?', mode: 'class', includeCode: false })
    await askAndWait(sockB, { question: 'How does recursion work?', mode: 'class', includeCode: false })
    await askAndWait(sockA, { question: 'Explain Red-Black Trees balancing', mode: 'class', includeCode: false })
    await askAndWait(sockA, { question: 'How do JS closures work?', mode: 'coding', includeCode: false })

    // Fetch teacher overview
    const ovRes = await fetch(`${srv.baseUrl}/api/teacher/overview`, {
      headers: { Cookie: prof.cookies.headerString },
    })
    assert.equal(ovRes.status, 200)
    const ov = await ovRes.json()
    assert.ok(ov.aiInsights, 'Teacher overview must include aiInsights')

    const { topQuestions, topicGaps, studentUsage, retentionDays } = ov.aiInsights
    assert.equal(retentionDays, 90)
    assert.ok(Array.isArray(topQuestions) && topQuestions.length >= 2)
    assert.equal(topQuestions[0].question, 'How does recursion work?')
    assert.equal(topQuestions[0].count, 2)

    assert.ok(Array.isArray(topicGaps) && topicGaps.length === 1)
    assert.equal(topicGaps[0].question, 'Explain Red-Black Trees balancing')

    // Privacy: student names MUST NOT appear in topQuestions, topicGaps, or studentUsage ("Student 1", "Student 2")!
    const allInsightsJson = JSON.stringify({ topQuestions, topicGaps, studentUsage })
    assert.equal(allInsightsJson.includes('StuInsAlpha'), false, 'Student names must stay hidden in overview insights')
    assert.equal(allInsightsJson.includes('StuInsBeta'), false, 'Student names must stay hidden in overview insights')

    // Per-student anonymized usage counts
    assert.equal(studentUsage.length, 2)
    assert.deepEqual(studentUsage.map((u) => u.username), ['Student 1', 'Student 2'])
    assert.deepEqual(studentUsage.map((u) => u.questionCount).sort((a, b) => a - b), [1, 3])

    // Opening question detail reveals student attribution ONLY then
    const detailUrl = `${srv.baseUrl}/api/teacher/ai-insights/detail?roomId=${encodeURIComponent(roomId)}&question=${encodeURIComponent('How does recursion work?')}`
    const detRes = await fetch(detailUrl, { headers: { Cookie: prof.cookies.headerString } })
    assert.equal(detRes.status, 200)
    const detJson = await detRes.json()
    assert.equal(detJson.entries.length, 2)
    const detailNames = detJson.entries.map((e) => e.username).sort()
    assert.deepEqual(detailNames, ['StuInsAlpha', 'StuInsBeta'])

    // RBAC: another teacher cannot inspect ProfIns5's room detail; student cannot access teacher insights/delete
    const otherDet = await fetch(detailUrl, { headers: { Cookie: otherProf.cookies.headerString } })
    assert.equal(otherDet.status, 403)
    const stuOv = await fetch(`${srv.baseUrl}/api/teacher/overview`, { headers: { Cookie: stuA.cookies.headerString } })
    assert.equal(stuOv.status, 403)
    const stuDel = await fetch(`${srv.baseUrl}/api/teacher/ai-history`, {
      method: 'DELETE',
      headers: { Cookie: stuA.cookies.headerString, 'X-CSRF-Token': stuA.cookies.jar.collabos_csrf || '' },
    })
    assert.equal(stuDel.status, 403)
  })

  it('AI-5.2: Automatically purges AI history older than 90 days and supports teacher delete-history button', async (t) => {
    const mocks = await startMockEmbedAndLlmServer()
    t.after(() => mocks.stop())
    const dbPath = createTempDbPath('collabos-ai5-purge')
    t.after(() => cleanupDbFiles(dbPath))

    const srv1 = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      OPENROUTER_API_KEY: FAKE_OPENROUTER_KEY,
      AI_BASE_URL: `${mocks.baseUrl}/v1`,
      AI_EMBED_MOCK_URL: `${mocks.baseUrl}/embed`,
    })

    const adm = extractCookies(await fetch(`${srv1.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv1.baseUrl, adm, {
      username: 'ProfPurge5', email: 'profpurge5@test.local', password: 'Password123!', role: 'teacher',
    })
    const { roomId } = await (await fetch(`${srv1.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'PurgeRoom5', mode: 'teaching' }),
    })).json()
    await srv1.stop()

    // Seed old (91 days) and recent (2 days) entries in ai_question_logs & ai_usage
    const db = new Database(dbPath)
    db.prepare(`
      INSERT INTO ai_question_logs (id, room_id, user_id, username, mode, question, not_covered, created_at)
      VALUES ('old-log-1', ?, 'stu-1', 'OldStu', 'class', 'Old 91d question?', 1, datetime('now', '-91 days')),
             ('new-log-1', ?, 'stu-1', 'RecentStu', 'class', 'Recent 2d question?', 1, datetime('now', '-2 days'))
    `).run(roomId, roomId)
    db.prepare(`
      INSERT INTO ai_usage (id, user_id, room_id, tokens_in, tokens_out, created_at)
      VALUES ('old-usage-1', 'stu-1', ?, 10, 10, datetime('now', '-91 days')),
             ('new-usage-1', 'stu-1', ?, 10, 10, datetime('now', '-2 days'))
    `).run(roomId, roomId)
    db.close()

    // Restart server -> 90-day auto-purge must run and delete 91-day rows while keeping 2-day rows
    const srv2 = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      OPENROUTER_API_KEY: FAKE_OPENROUTER_KEY,
      AI_BASE_URL: `${mocks.baseUrl}/v1`,
      AI_EMBED_MOCK_URL: `${mocks.baseUrl}/embed`,
    })
    t.after(() => srv2.stop())

    const dbCheck = new Database(dbPath, { readonly: true })
    const remainingLogs = dbCheck.prepare('SELECT id FROM ai_question_logs WHERE room_id = ?').all(roomId).map((r) => r.id)
    const remainingUsage = dbCheck.prepare('SELECT id FROM ai_usage WHERE room_id = ?').all(roomId).map((r) => r.id)
    dbCheck.close()

    assert.deepEqual(remainingLogs, ['new-log-1'], '91-day-old question log must be automatically purged on cleanup/startup')
    assert.deepEqual(remainingUsage, ['new-usage-1'], '91-day-old ai_usage row must be automatically purged on cleanup/startup')

    // Re-login as teacher and test DELETE /api/teacher/ai-history
    const profLogin = extractCookies(await fetch(`${srv2.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'profpurge5@test.local', password: 'Password123!', portalRole: 'teacher' }),
    }))
    const delRes = await fetch(`${srv2.baseUrl}/api/teacher/ai-history`, {
      method: 'DELETE',
      headers: { Cookie: profLogin.headerString, 'X-CSRF-Token': profLogin.jar.collabos_csrf || '' },
    })
    assert.equal(delRes.status, 200)
    const delJson = await delRes.json()
    assert.equal(delJson.deleted, 1)

    const ovAfter = await (await fetch(`${srv2.baseUrl}/api/teacher/overview`, {
      headers: { Cookie: profLogin.headerString },
    })).json()
    assert.equal(ovAfter.aiInsights.topQuestions.length, 0)
    assert.equal(ovAfter.aiInsights.topicGaps.length, 0)
  })

  it('AI-5.3: Frontend TeacherPanel renders AI Insights card, topic gaps, detail modal, delete-history button & 90-day note', () => {
    const teacherSrc = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/pages/TeacherPanel.jsx'), 'utf8')
    assert.match(teacherSrc, /aiInsights/)
    assert.match(teacherSrc, /Top Questions/i)
    assert.match(teacherSrc, /Topic Gaps/i)
    assert.match(teacherSrc, /\/api\/teacher\/ai-insights\/detail/)
    assert.match(teacherSrc, /\/api\/teacher\/ai-history/)
    assert.match(teacherSrc, /retentionDays.*90|90\s*-?\s*days/i)
  })
})

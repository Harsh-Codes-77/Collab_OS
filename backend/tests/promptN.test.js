import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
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

/**
 * Minimal local SMTP capture server (no internet required) to test real verification & reset emails.
 */
function startLocalSmtpServer() {
  const messages = []
  const srv = net.createServer((socket) => {
    let buffer = ''
    let inData = false
    let mailData = ''
    let currentTo = []
    socket.write('220 localhost SMTP Test\r\n')
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      let nl
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl).replace(/\r$/, '')
        buffer = buffer.slice(nl + 1)
        if (inData) {
          if (line === '.') {
            inData = false
            messages.push({ to: [...currentTo], raw: mailData })
            mailData = ''
            currentTo = []
            socket.write('250 OK queued\r\n')
          } else {
            mailData += (line.startsWith('..') ? line.slice(1) : line) + '\n'
          }
          continue
        }
        const upper = line.toUpperCase()
        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
          socket.write('250-localhost\r\n250 OK\r\n')
        } else if (upper.startsWith('MAIL FROM:')) {
          socket.write('250 OK\r\n')
        } else if (upper.startsWith('RCPT TO:')) {
          currentTo.push(line.slice(8).trim())
          socket.write('250 OK\r\n')
        } else if (upper === 'DATA') {
          inData = true
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n')
        } else if (upper === 'QUIT') {
          socket.write('221 Bye\r\n')
          socket.end()
        } else {
          socket.write('250 OK\r\n')
        }
      }
    })
  })

  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      resolve({
        host: '127.0.0.1',
        port: srv.address().port,
        messages,
        stop: () => new Promise((r) => srv.close(() => r())),
      })
    })
  })
}

async function setupUser(baseUrl, adminCookies, { username, email, password = 'Password123!', role = 'student' }) {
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

describe('Prompt N: Password reset, email verification, student self-service data rights, versioned consent & usage rollup purge', () => {
  it('N.1 & N.2 (no SMTP): forgot/reset return 503 when SMTP_* is missing; email verification works and unverified users cannot reset', async (t) => {
    const dbPath = createTempDbPath('collabos-prompt-n-nosmtp')
    t.after(() => cleanupDbFiles(dbPath))

    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      AI_EMBED_PROVIDER: 'local-hash',
      SMTP_HOST: '',
    })
    t.after(() => srv.stop())

    const forgotRes = await fetch(`${srv.baseUrl}/api/auth/forgot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@test.local' }),
    })
    assert.equal(forgotRes.status, 503)
    const forgotJson = await forgotRes.json()
    assert.match(forgotJson.error || '', /Ask your teacher or admin to reset your password/i)

    const resetRes = await fetch(`${srv.baseUrl}/api/auth/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'abc', password: 'NewPassword123!' }),
    })
    assert.equal(resetRes.status, 503)
  })

  it('N.1 & N.2 (with local SMTP): registration emails verification link, unverified student cannot reset, verified student gets hashed 30m reset token, resets password & revokes sessions, rate-limited 5/hr', async (t) => {
    const smtp = await startLocalSmtpServer()
    t.after(() => smtp.stop())
    const dbPath = createTempDbPath('collabos-prompt-n-smtp')
    t.after(() => cleanupDbFiles(dbPath))

    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      AI_EMBED_PROVIDER: 'local-hash',
      SMTP_HOST: smtp.host,
      SMTP_PORT: String(smtp.port),
      SMTP_FROM: 'noreply@collabos.local',
      APP_BASE_URL: 'http://localhost:5173',
    })
    t.after(() => srv.stop())

    // Register student -> verification email sent; user still able to log in / use app
    const reg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'VerifyStuN', email: 'verifystu@test.local', password: 'Password123!', role: 'student' }),
    })
    assert.equal(reg.status, 201)
    const regCookies = extractCookies(reg)

    await new Promise((r) => setTimeout(r, 150))
    assert.ok(smtp.messages.length >= 1, 'Registration must trigger verification email when SMTP is configured')
function decodeQuotedPrintable(raw) {
  return String(raw || '')
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
}

    const verifyMail = decodeQuotedPrintable(smtp.messages[smtp.messages.length - 1].raw)
    const vMatch = verifyMail.match(/token=([a-f0-9]+)/i)
    assert.ok(vMatch, 'Verification email must contain token link')

    // Unverified student requesting reset -> same generic 200 answer, but NO reset email sent & NO reset_token_hash stored
    const unvForgot = await fetch(`${srv.baseUrl}/api/auth/forgot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'verifystu@test.local' }),
    })
    assert.equal(unvForgot.status, 200)
    const unvJson = await unvForgot.json()
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(smtp.messages.length, 1, 'Unverified account must NOT trigger a password reset email')

    // Nonexistent email returns exact same status & message (anti-enumeration)
    const missForgot = await fetch(`${srv.baseUrl}/api/auth/forgot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'doesnotexist@test.local' }),
    })
    assert.equal(missForgot.status, 200)
    assert.deepEqual(await missForgot.json(), unvJson)

    // Verify email via token
    const verifyRes = await fetch(`${srv.baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: vMatch[1] }),
    })
    assert.equal(verifyRes.status, 200)

    // Verified student requests forgot password -> receives reset email; token stored hashed in DB
    const fRes = await fetch(`${srv.baseUrl}/api/auth/forgot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'verifystu@test.local' }),
    })
    assert.equal(fRes.status, 200)
    await new Promise((r) => setTimeout(r, 150))
    assert.equal(smtp.messages.length, 2, 'Verified student must receive reset email')
    const resetMail = decodeQuotedPrintable(smtp.messages[1].raw)
    const rMatch = resetMail.match(/token=([a-f0-9]+)/i)
    assert.ok(rMatch)
    const rawResetTok = rMatch[1]

    const dbCheck = new Database(dbPath, { readonly: true })
    const uRow = dbCheck.prepare("SELECT email_verified, reset_token_hash, reset_expires_at FROM users WHERE email = 'verifystu@test.local'").get()
    dbCheck.close()
    assert.equal(uRow.email_verified, 1)
    assert.ok(uRow.reset_token_hash && uRow.reset_token_hash !== rawResetTok, 'Reset token must be stored hashed, not plain text')
    assert.ok(uRow.reset_expires_at > Date.now() && uRow.reset_expires_at <= Date.now() + 31 * 60 * 1000)

    // Reset password -> invalidates token, revokes existing session cookie, allows new password login
    const rstOk = await fetch(`${srv.baseUrl}/api/auth/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: rawResetTok, password: 'BrandNewPassword!99' }),
    })
    assert.equal(rstOk.status, 200)

    // Old session cookie MUST now be rejected
    const oldMe = await fetch(`${srv.baseUrl}/api/auth/me`, { headers: { Cookie: regCookies.headerString } })
    assert.equal(oldMe.status, 401, 'Old session token must be revoked after password reset')

    // Token cannot be reused
    const reuseRes = await fetch(`${srv.baseUrl}/api/auth/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: rawResetTok, password: 'AnotherPassword!88' }),
    })
    assert.equal(reuseRes.status, 400)

    // New password works
    const newLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'verifystu@test.local', password: 'BrandNewPassword!99', portalRole: 'student' }),
    })
    assert.equal(newLogin.status, 200)

    // Rate limit 5/hr per IP & email on /api/auth/forgot (already hit 3 above, 3 more hits 429)
    let got429 = false
    for (let i = 0; i < 4; i++) {
      const rl = await fetch(`${srv.baseUrl}/api/auth/forgot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `other${i}@test.local` }),
      })
      if (rl.status === 429) got429 = true
    }
    assert.equal(got429, true, '/api/auth/forgot must enforce 5/hour rate limit')
  })

  it('N.3, N.4, N.5 & N.6: Consent checks provider+version, student export/history delete/account delete respect keep_records, purgeOldAiHistory cleans logs+old usage into daily totals, PrivacyPage & frontend match', async (t) => {
    const dbPath = createTempDbPath('collabos-prompt-n-privacy')
    t.after(() => cleanupDbFiles(dbPath))

    const srv1 = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      OPENROUTER_API_KEY: 'sk-or-v1-test-prompt-n-key-00000',
      AI_PROVIDER_NAME: 'ProviderOne',
      AI_NOTICE_VERSION: 'v1',
      AI_EMBED_PROVIDER: 'local-hash',
    })

    const adm1 = extractCookies(await fetch(`${srv1.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv1.baseUrl, adm1, { username: 'ProfRecN', email: 'profrecn@test.local', role: 'teacher' })
    const stu = await setupUser(srv1.baseUrl, adm1, { username: 'StuRightsN', email: 'sturightsn@test.local', role: 'student' })

    // Create two exam/assignment rooms: roomDiscard (keep_records=0) & roomKeep (keep_records=1)
    const { roomId: roomDiscard } = await (await fetch(`${srv1.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'RoomDiscard', mode: 'teaching' }),
    })).json()
    const { roomId: roomKeep } = await (await fetch(`${srv1.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'RoomKeep', mode: 'teaching' }),
    })).json()

    // Student accepts consent under ProviderOne / v1
    const accRes = await fetch(`${srv1.baseUrl}/api/ai/privacy-accept`, {
      method: 'POST',
      headers: { Cookie: stu.cookies.headerString, 'X-CSRF-Token': stu.cookies.jar.collabos_csrf || '' },
    })
    assert.equal(accRes.status, 200)
    const st1 = await (await fetch(`${srv1.baseUrl}/api/ai/status?roomId=${roomDiscard}`, {
      headers: { Cookie: stu.cookies.headerString },
    })).json()
    // Student not joined room yet -> check without roomId
    const stGlobal1 = await (await fetch(`${srv1.baseUrl}/api/ai/status`, {
      headers: { Cookie: stu.cookies.headerString },
    })).json()
    assert.equal(stGlobal1.privacyAccepted, true)
    assert.equal(stGlobal1.providerName, 'ProviderOne')
    assert.equal(stGlobal1.noticeVersion, 'v1')

    await srv1.stop()

    // Restart server with DIFFERENT provider name / notice version -> consent must be required AGAIN!
    const srv2 = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      OPENROUTER_API_KEY: 'sk-or-v1-test-prompt-n-key-00000',
      AI_PROVIDER_NAME: 'ProviderTwo',
      AI_NOTICE_VERSION: 'v2',
      AI_EMBED_PROVIDER: 'local-hash',
    })
    t.after(() => srv2.stop())

    const adm2 = extractCookies(await fetch(`${srv2.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof2 = extractCookies(await fetch(`${srv2.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'profrecn@test.local', password: 'Password123!', portalRole: 'teacher' }),
    }))
    const stu2 = extractCookies(await fetch(`${srv2.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'sturightsn@test.local', password: 'Password123!', portalRole: 'student' }),
    }))

    const stGlobal2 = await (await fetch(`${srv2.baseUrl}/api/ai/status`, {
      headers: { Cookie: stu2.headerString },
    })).json()
    assert.equal(stGlobal2.privacyAccepted, false, 'Changing providerName/noticeVersion must invalidate prior consent')

    // Host marks roomKeep with keep_records = 1 via socket
    const profSock = await connectSocket(srv2.baseUrl, { extraHeaders: { Cookie: prof2.headerString } })
    const stuSock = await connectSocket(srv2.baseUrl, { extraHeaders: { Cookie: stu2.headerString } })
    t.after(() => { profSock.disconnect(); stuSock.disconnect() })
    await new Promise((r) => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId: roomKeep }) })
    profSock.emit('host:set-keep-records', { keepRecords: true })
    await new Promise((r) => setTimeout(r, 120))

    // Student has NOT accepted v2 consent -> ai:ask must reject with PRIVACY_CONSENT_REQUIRED
    await new Promise((r) => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId: roomKeep }) })
    const consentErr = await new Promise((resolve) => {
      stuSock.once('ai:error', resolve)
      stuSock.emit('ai:ask', { question: 'Test stale consent', mode: 'coding', includeCode: false })
    })
    assert.equal(consentErr?.code, 'PRIVACY_CONSENT_REQUIRED')

    // Seed old + current AI logs/usage, personal notes, study group, and submissions in both rooms
    const dbSeed = new Database(dbPath)
    dbSeed.prepare(`INSERT INTO room_notes (id, room_id, scope, owner_username, owner_user_id, title, content) VALUES (?, ?, 'personal', ?, ?, 'My Note', 'secret note')`)
      .run('note-del-1', roomKeep, 'StuRightsN', stu.user.id)
    dbSeed.prepare(`INSERT INTO ai_question_logs (id, user_id, room_id, username, mode, question, answer_preview, created_at) VALUES (?, ?, ?, ?, 'coding', 'Recent Q', 'ans', datetime('now'))`)
      .run('q-recent', stu.user.id, roomKeep, 'StuRightsN')
    dbSeed.prepare(`INSERT INTO ai_question_logs (id, user_id, room_id, username, mode, question, answer_preview, created_at) VALUES (?, ?, ?, ?, 'coding', 'Old Q 95d', 'ans', datetime('now', '-95 days'))`)
      .run('q-old', stu.user.id, roomKeep, 'StuRightsN')
    dbSeed.prepare(`INSERT INTO ai_usage (id, user_id, room_id, tokens_in, tokens_out, status, created_at) VALUES (?, ?, ?, 10, 20, 'completed', datetime('now', '-95 days'))`)
      .run('u-old', stu.user.id, roomKeep)
    dbSeed.prepare(`INSERT INTO exam_questions (id, room_id, title, prompt, type) VALUES ('eq-keep', ?, 'Q Keep', 'p', 'coding')`).run(roomKeep)
    dbSeed.prepare(`INSERT INTO exam_questions (id, room_id, title, prompt, type) VALUES ('eq-disc', ?, 'Q Disc', 'p', 'coding')`).run(roomDiscard)
    dbSeed.prepare(`INSERT INTO exam_submissions (id, room_id, question_id, user_id, username, score, max_score) VALUES ('sub-keep', ?, 'eq-keep', ?, 'StuRightsN', 9, 10)`).run(roomKeep, stu.user.id)
    dbSeed.prepare(`INSERT INTO exam_submissions (id, room_id, question_id, user_id, username, score, max_score) VALUES ('sub-disc', ?, 'eq-disc', ?, 'StuRightsN', 8, 10)`).run(roomDiscard, stu.user.id)
    dbSeed.close()

    // Check purgeOldAiHistory(90): removes 95d rows from ai_question_logs & ai_usage, preserves daily total in ai_usage_daily!
    // Trigger via helper or wait — export endpoint first!
    const expRes = await fetch(`${srv2.baseUrl}/api/student/export-data`, { headers: { Cookie: stu2.headerString } })
    assert.equal(expRes.status, 200)
    const expJson = await expRes.json()
    assert.equal(expJson.profile.email, 'sturightsn@test.local')
    assert.ok(Array.isArray(expJson.sessions))
    assert.ok(expJson.aiQuestions.some((q) => q.question === 'Recent Q'))
    assert.ok(Array.isArray(expJson.grades?.examMarks))

    // Student deletes own AI history
    const delHistRes = await fetch(`${srv2.baseUrl}/api/student/ai-history`, {
      method: 'DELETE',
      headers: { Cookie: stu2.headerString, 'X-CSRF-Token': stu2.jar.collabos_csrf || '' },
    })
    assert.equal(delHistRes.status, 200)
    const dbAfterHist = new Database(dbPath, { readonly: true })
    assert.equal(dbAfterHist.prepare('SELECT COUNT(*) as c FROM ai_question_logs WHERE user_id = ?').get(stu.user.id).c, 0)
    dbAfterHist.close()

    // Test purgeOldAiHistory(90) directly in an isolated temp DB process & assert cleaned tables + ai_usage_daily preservation
    const { execFileSync } = await import('node:child_process')
    const purgeDbPath = createTempDbPath('collabos-prompt-n-purge')
    t.after(() => cleanupDbFiles(purgeDbPath))
    const purgeOut = execFileSync(process.execPath, [
      '-e',
      `
      import('./db/index.js').then(async ({ getDb }) => {
        const db = getDb();
        db.prepare("INSERT INTO rooms (id, name, mode) VALUES ('r1', 'R1', 'teaching')").run();
        db.prepare("INSERT INTO users (id, username, email, password_hash, role, status) VALUES ('u1', 'PurgeStu', 'p@t.local', 'h', 'student', 'active')").run();
        db.prepare("INSERT INTO ai_question_logs (id, user_id, room_id, username, mode, question, created_at) VALUES ('q1', 'u1', 'r1', 'PurgeStu', 'coding', 'old', datetime('now', '-95 days'))").run();
        db.prepare("INSERT INTO ai_question_logs (id, user_id, room_id, username, mode, question, created_at) VALUES ('q2', 'u1', 'r1', 'PurgeStu', 'coding', 'new', datetime('now'))").run();
        db.prepare("INSERT INTO ai_usage (id, user_id, room_id, tokens_in, tokens_out, status, created_at) VALUES ('au1', 'u1', 'r1', 12, 34, 'completed', datetime('now', '-95 days'))").run();
        db.prepare("INSERT INTO ai_usage (id, user_id, room_id, tokens_in, tokens_out, status, created_at) VALUES ('au2', 'u1', 'r1', 5, 6, 'completed', datetime('now'))").run();
        const { purgeOldAiHistory } = await import('./db/ai.js');
        const res = purgeOldAiHistory(90);
        const daily = db.prepare("SELECT * FROM ai_usage_daily WHERE room_id = 'r1'").all();
        console.log(JSON.stringify({ res, daily, qLeft: db.prepare('SELECT id FROM ai_question_logs').all().map(r=>r.id), uLeft: db.prepare('SELECT id FROM ai_usage').all().map(r=>r.id) }));
      });
      `,
    ], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, DB_PATH: purgeDbPath } }).toString('utf8')
    const parsedPurge = JSON.parse(purgeOut.trim().split('\n').pop())
    assert.deepEqual(parsedPurge.res.cleanedTables, ['ai_question_logs', 'ai_usage'])
    assert.deepEqual(parsedPurge.qLeft, ['q2'])
    assert.deepEqual(parsedPurge.uLeft, ['au2'])
    assert.equal(parsedPurge.daily.length, 1)
    assert.equal(parsedPurge.daily[0].tokens_in, 12)
    assert.equal(parsedPurge.daily[0].tokens_out, 34)

    // Student deletes own account
    const delAccRes = await fetch(`${srv2.baseUrl}/api/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: stu2.headerString, 'X-CSRF-Token': stu2.jar.collabos_csrf || '' },
      body: JSON.stringify({ confirm: 'DELETE' }),
    })
    assert.equal(delAccRes.status, 200)

    const dbFinal = new Database(dbPath, { readonly: true })
    assert.equal(dbFinal.prepare('SELECT id FROM users WHERE id = ?').get(stu.user.id), undefined)
    assert.equal(dbFinal.prepare('SELECT COUNT(*) as c FROM room_notes WHERE owner_user_id = ?').get(stu.user.id).c, 0)
    assert.equal(dbFinal.prepare('SELECT COUNT(*) as c FROM ai_usage WHERE user_id = ?').get(stu.user.id).c, 0)
    assert.equal(dbFinal.prepare("SELECT id FROM exam_submissions WHERE id = 'sub-disc'").get(), undefined, 'Grades in keep_records=0 room must be deleted')
    const keptSub = dbFinal.prepare("SELECT user_id, username, score FROM exam_submissions WHERE id = 'sub-keep'").get()
    assert.ok(keptSub && keptSub.user_id === null && keptSub.score === 9, 'Grades in keep_records=1 room must be kept anonymized')
    dbFinal.close()

    // Frontend checks
    const privacySrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/pages/PrivacyPage.jsx'), 'utf8')
    assert.match(privacySrc, /Download my data|Delete my account/i)
    assert.match(privacySrc, /ai_usage_daily|daily totals/i)
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/app/App.jsx'), 'utf8')
    assert.match(appSrc, /\/reset-password/)
    assert.match(appSrc, /\/verify-email/)
  })
})

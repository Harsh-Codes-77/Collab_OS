import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import {
  startTestServer,
  createTempDbPath,
  cleanupDbFiles,
  BACKEND_DIR,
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

function decodeQuotedPrintable(raw) {
  return String(raw || '')
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
}

function startLocalSmtpServer({ dataDelayMs = 0 } = {}) {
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
            const captured = { to: [...currentTo], raw: mailData }
            mailData = ''
            currentTo = []
            if (dataDelayMs > 0) {
              setTimeout(() => {
                messages.push(captured)
                if (!socket.destroyed) socket.write('250 OK queued\r\n')
              }, dataDelayMs)
            } else {
              messages.push(captured)
              socket.write('250 OK queued\r\n')
            }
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

function spawnExpectExit(extraEnv) {
  return new Promise((resolve) => {
    const dbPath = createTempDbPath('collabos-r7-prod')
    const env = { ...process.env }
    for (const k of ['JWT_SECRET', 'ADMIN_PASSWORD', 'NODE_ENV', 'APP_BASE_URL']) delete env[k]
    Object.assign(env, { PORT: '0', DB_PATH: dbPath, COLLABOS_SKIP_DOTENV: '1', ...extraEnv })
    const child = spawn(process.execPath, ['server.js'], {
      cwd: BACKEND_DIR,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    child.stdout.on('data', (d) => { out += d.toString() })
    child.stderr.on('data', (d) => { out += d.toString() })
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch { /* ignore */ }
      cleanupDbFiles(dbPath)
      resolve({ timedOut: true, code: null, out })
    }, 8000)
    child.on('exit', (code) => {
      clearTimeout(timer)
      cleanupDbFiles(dbPath)
      resolve({ timedOut: false, code, out })
    })
  })
}

describe('Prompt R: Auth, password-on-delete, timing leak, split school-IP limiters, scanner-safe verification, unverified reset & config checks', () => {
  it('R1: DELETE /api/account requires current password, rejects wrong password, rate-limits attempts, and updates frontend delete modals', async (t) => {
    const dbPath = createTempDbPath('collabos-r1')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const reg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'DelAuthStu', email: 'delauth@test.local', password: 'RightPassword1!', role: 'student' }),
    })
    assert.equal(reg.status, 201)
    const { user } = await reg.json()
    const c = extractCookies(reg)

    // Missing password -> 400
    const noPw = await fetch(`${srv.baseUrl}/api/account`, {
      method: 'DELETE',
      headers: { Cookie: c.headerString, 'X-CSRF-Token': c.jar.collabos_csrf || '' },
    })
    assert.equal(noPw.status, 400, 'DELETE /api/account without password must be rejected')

    // Wrong password -> 403 (multiple bad tries eventually rate-limited at 5/hr)
    for (let i = 0; i < 4; i++) {
      const bad = await fetch(`${srv.baseUrl}/api/account`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Cookie: c.headerString,
          'X-CSRF-Token': c.jar.collabos_csrf || '',
        },
        body: JSON.stringify({ password: 'WrongPassword!' }),
      })
      assert.equal(bad.status, 403, 'DELETE /api/account with wrong password must return 403')
    }

    // 5th bad/valid within 1hr or 6th attempt hits 429
    const bad5 = await fetch(`${srv.baseUrl}/api/account`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Cookie: c.headerString,
        'X-CSRF-Token': c.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ password: 'WrongPassword!' }),
    })
    assert.ok([403, 429].includes(bad5.status))

    const rl = await fetch(`${srv.baseUrl}/api/account`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Cookie: c.headerString,
        'X-CSRF-Token': c.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ password: 'RightPassword1!' }),
    })
    assert.equal(rl.status, 429, '6th DELETE /api/account attempt must hit per-user rate limit')

    // Fresh account with correct password -> 200 deleted
    const reg2 = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'DelAuthStu2', email: 'delauth2@test.local', password: 'RightPassword2!', role: 'student' }),
    })
    const c2 = extractCookies(reg2)
    const ok = await fetch(`${srv.baseUrl}/api/account`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Cookie: c2.headerString,
        'X-CSRF-Token': c2.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ password: 'RightPassword2!' }),
    })
    assert.equal(ok.status, 200)

    const dbCheck = new Database(dbPath, { readonly: true })
    assert.ok(dbCheck.prepare('SELECT id FROM users WHERE id = ?').get(user.id), 'Rate-limited user must still exist')
    dbCheck.close()

    const stuSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/pages/StudentPanel.jsx'), 'utf8')
    const tchSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/pages/TeacherPanel.jsx'), 'utf8')
    assert.match(stuSrc, /type="password"[\s\S]{0,300}delete|deletePassword/i)
    assert.match(tchSrc, /type="password"[\s\S]{0,300}delete|deletePassword/i)
  })

  it('R2, R3, R4, R5: Constant-time /forgot with slow SMTP, school-IP split limiters, scanner-safe GET /verify-email & unverified password reset', async (t) => {
    const smtp = await startLocalSmtpServer({ dataDelayMs: 600 })
    t.after(() => smtp.stop())
    const dbPath = createTempDbPath('collabos-r2345')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      TRUST_PROXY: '1',
      SMTP_HOST: smtp.host,
      SMTP_PORT: String(smtp.port),
      SMTP_FROM: 'noreply@collabos.local',
      APP_BASE_URL: 'http://localhost:5173',
    })
    t.after(() => srv.stop())

    const schoolIp = '198.51.100.88'
    const reg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': schoolIp },
      body: JSON.stringify({ username: 'SchoolStu1', email: 'school1@test.local', password: 'Password123!', role: 'student' }),
    })
    assert.equal(reg.status, 201)
    const stuCookies = extractCookies(reg)

    // Wait for registration verification email to arrive (600ms delay)
    await new Promise((r) => setTimeout(r, 850))
    assert.equal(smtp.messages.length, 1)
    const verifyTok = decodeQuotedPrintable(smtp.messages[0].raw).match(/token=([a-f0-9]+)/i)[1]

    // R4: Scanner GET on /api/auth/verify-email MUST NOT burn token or verify user
    const scannerGet = await fetch(`${srv.baseUrl}/api/auth/verify-email?token=${encodeURIComponent(verifyTok)}`, {
      headers: { 'X-Forwarded-For': schoolIp },
    })
    assert.equal(scannerGet.status, 200)
    const dbMid = new Database(dbPath, { readonly: true })
    const rowAfterGet = dbMid.prepare("SELECT email_verified, email_verify_token_hash FROM users WHERE email = 'school1@test.local'").get()
    dbMid.close()
    assert.equal(rowAfterGet.email_verified, 0, 'GET /api/auth/verify-email must NOT mutate email_verified')
    assert.ok(rowAfterGet.email_verify_token_hash, 'GET /api/auth/verify-email must NOT consume the verification token')

    // VerifyEmailPage must require explicit button click instead of auto-POSTing in useEffect
    const verifyPageSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/pages/VerifyEmailPage.jsx'), 'utf8')
    assert.match(verifyPageSrc, /handleVerify|Confirm|Verify Email/i)
    const effectBlock = verifyPageSrc.match(/useEffect\s*\([\s\S]*?\n  \}, \[token\]\)/)?.[0] || ''
    assert.doesNotMatch(effectBlock, /method:\s*'POST'/)

    // Confirm POST /api/auth/verify-email still works cleanly after scanner GET
    const postVerify = await fetch(`${srv.baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': schoolIp },
      body: JSON.stringify({ token: verifyTok }),
    })
    assert.equal(postVerify.status, 200)

    // R5: Unverified active student can use /forgot + /reset AND becomes email_verified = 1
    const regUnv = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.89' },
      body: JSON.stringify({ username: 'UnvResetStu', email: 'unvreset@test.local', password: 'OldPassword1!', role: 'student' }),
    })
    assert.equal(regUnv.status, 201)
    await new Promise((r) => setTimeout(r, 850))
    const msgCountBeforeForgot = smtp.messages.length

    // R2: Compare response times between known account (triggers 600ms SMTP send) vs unknown email
    const t0 = performance.now()
    const fKnown = await fetch(`${srv.baseUrl}/api/auth/forgot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': schoolIp },
      body: JSON.stringify({ email: 'unvreset@test.local' }),
    })
    const dtKnown = performance.now() - t0
    assert.equal(fKnown.status, 200)

    const t1 = performance.now()
    const fUnknown = await fetch(`${srv.baseUrl}/api/auth/forgot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': schoolIp },
      body: JSON.stringify({ email: 'nobody-here@test.local' }),
    })
    const dtUnknown = performance.now() - t1
    assert.equal(fUnknown.status, 200)
    assert.ok(
      Math.abs(dtKnown - dtUnknown) < 100 && dtKnown < 250,
      `Forgot response timing must not wait for SMTP (known=${dtKnown.toFixed(1)}ms, unknown=${dtUnknown.toFixed(1)}ms)`,
    )

    // Still delivers the reset email asynchronously for the unverified student
    await new Promise((r) => setTimeout(r, 850))
    assert.equal(smtp.messages.length, msgCountBeforeForgot + 1, 'Unverified active student must receive reset email')
    const resetTok = decodeQuotedPrintable(smtp.messages[smtp.messages.length - 1].raw).match(/token=([a-f0-9]+)/i)[1]

    // R3: 10 other students behind the SAME school IP call /forgot -> NONE blocked; then /reset and /resend-verification stay unblocked
    for (let i = 0; i < 10; i++) {
      const fClass = await fetch(`${srv.baseUrl}/api/auth/forgot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': schoolIp },
        body: JSON.stringify({ email: `classmate${i}@school.edu` }),
      })
      assert.equal(fClass.status, 200, `Student #${i} behind same school IP must not be blocked (${fClass.status})`)
    }

    // Separate /reset bucket succeeds even after 12 /forgot calls from the same school IP
    const rstRes = await fetch(`${srv.baseUrl}/api/auth/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': schoolIp },
      body: JSON.stringify({ token: resetTok, password: 'NewRecoveredPassword!9' }),
    })
    assert.equal(rstRes.status, 200, 'Reset with valid token must not share /forgot IP bucket')

    const dbUnvAfter = new Database(dbPath, { readonly: true })
    assert.equal(dbUnvAfter.prepare("SELECT email_verified FROM users WHERE email = 'unvreset@test.local'").get()?.email_verified, 1)
    dbUnvAfter.close()

    // Separate /resend-verification bucket succeeds too
    const reg3 = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.90' },
      body: JSON.stringify({ username: 'ResendStu3', email: 'resend3@test.local', password: 'Password123!', role: 'student' }),
    })
    const c3 = extractCookies(reg3)
    const resendRes = await fetch(`${srv.baseUrl}/api/auth/resend-verification`, {
      method: 'POST',
      headers: { Cookie: c3.headerString, 'X-CSRF-Token': c3.jar.collabos_csrf || '', 'X-Forwarded-For': schoolIp },
    })
    assert.equal(resendRes.status, 200, 'Resend verification must use its own rate limit bucket')
  })

  it('R6, R7 & F1: Neutral register duplicate message, production requires APP_BASE_URL, and frontend config checks VITE_BACKEND_URL / Vite proxy', async (t) => {
    const dbPath = createTempDbPath('collabos-r6')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const rOk = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ExistCheck', email: 'existcheck@test.local', password: 'Password123!', role: 'student' }),
    })
    assert.equal(rOk.status, 201)

    const dupU = await (await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ExistCheck', email: 'other@test.local', password: 'Password123!', role: 'student' }),
    })).json()
    const dupE = await (await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'OtherName', email: 'existcheck@test.local', password: 'Password123!', role: 'student' }),
    })).json()
    assert.equal(dupU.error, dupE.error)
    assert.doesNotMatch(dupU.error || '', /already exists|taken/i, 'R6 error must not confirm whether username or email exists')

    // R7: Production refuses startup without valid APP_BASE_URL
    const missingBaseUrl = await spawnExpectExit({
      NODE_ENV: 'production',
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
    })
    assert.equal(missingBaseUrl.timedOut, false)
    assert.ok(missingBaseUrl.code !== 0 && missingBaseUrl.code !== null, 'Production must fail startup when APP_BASE_URL is missing')
    assert.match(missingBaseUrl.out, /APP_BASE_URL/i)

    // F1: Frontend helpers warn in production if VITE_BACKEND_URL is missing & Vite proxy targets port 5000
    const helpersSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/utils/helpers.js'), 'utf8')
    const viteSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/vite.config.js'), 'utf8')
    assert.match(helpersSrc, /import\.meta\.env\.PROD[\s\S]*VITE_BACKEND_URL/)
    assert.match(viteSrc, /5000/)
  })
})

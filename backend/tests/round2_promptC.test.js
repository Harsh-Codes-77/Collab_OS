import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'
import Database from 'better-sqlite3'
import { startTestServer, createTempDbPath, cleanupDbFiles, BACKEND_DIR } from './helpers/testServer.js'

const TEST_JWT_SECRET = 'super-secret-test-jwt-key-32-chars-minimum!'
const TEST_ADMIN_PASS = 'AuditAdminPass!2026'
const ROOT_DIR = path.resolve(BACKEND_DIR, '..')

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

async function registerAndLogin(baseUrl, { username, email, password = 'Password123!' }) {
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email, password, role: 'student' }),
  })
  assert.equal(reg.status, 201, `register failed: ${reg.status}`)
  const data = await reg.json()
  return { user: data.user, cookies: extractCookies(reg) }
}

describe('Round 2 Prompt C: TRUST_PROXY, split limiters with JSON 429, crypto group codes, user_id group memberships, registration hardening', () => {
  it('C.1 & C.6: TRUST_PROXY controls forwarded IP recognition, .env.example documents it, and register validates email/max-password/generic duplicates', async (t) => {
    const envEx = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8')
    assert.match(envEx, /TRUST_PROXY/, '.env.example must document TRUST_PROXY')

    const dbPath = createTempDbPath('collabos-r2-pc16')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      TRUST_PROXY: '1',
    })
    t.after(() => srv.stop())

    // Bad email formats -> rejected
    for (const badEmail of ['notanemail', 'foo@bar', '@example.com', 'a b@example.com']) {
      const res = await fetch(`${srv.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.1' },
        body: JSON.stringify({ username: 'ValidUser1', email: badEmail, password: 'Password123!' }),
      })
      assert.equal(res.status, 400, `Email ${badEmail} must be rejected`)
    }

    // Over 128-char password -> rejected
    const longPwRes = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.2' },
      body: JSON.stringify({ username: 'ValidUser2', email: 'vu2@example.com', password: 'A'.repeat(129) }),
    })
    assert.equal(longPwRes.status, 400, 'Password > 128 chars must be rejected')

    // Valid registration
    const okRes = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.3' },
      body: JSON.stringify({ username: 'UniqueUserC', email: 'uniquec@example.com', password: 'Password123!' }),
    })
    assert.equal(okRes.status, 201)

    // Taken username vs taken email must return identical generic error message
    const dupUser = await (await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.4' },
      body: JSON.stringify({ username: 'UniqueUserC', email: 'otherc@example.com', password: 'Password123!' }),
    })).json()
    const dupEmail = await (await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.5' },
      body: JSON.stringify({ username: 'BrandNewName', email: 'uniquec@example.com', password: 'Password123!' }),
    })).json()
    assert.equal(dupUser.error, dupEmail.error, 'Duplicate username and duplicate email must return same generic error')

    // Confirm register limit (5/hr per IP) uses X-Forwarded-For when TRUST_PROXY=1
    for (let i = 0; i < 5; i++) {
      await fetch(`${srv.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.50' },
        body: JSON.stringify({ username: `R_${i}`, email: `r${i}@example.com`, password: 'Password123!' }),
      })
    }
    const r6SameProxyIp = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.50' },
      body: JSON.stringify({ username: 'R_5', email: 'r5@example.com', password: 'Password123!' }),
    })
    assert.equal(r6SameProxyIp.status, 429, '6th registration from same forwarded IP must return 429')
    const r6Body = await r6SameProxyIp.json()
    assert.ok(typeof r6Body.error === 'string' && r6Body.error.length > 0)
    assert.ok(Number.isFinite(r6Body.retryAfterSeconds) && r6Body.retryAfterSeconds > 0)

    const rOtherProxyIp = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.51' },
      body: JSON.stringify({ username: 'R_Other', email: 'rother@example.com', password: 'Password123!' }),
    })
    assert.equal(rOtherProxyIp.status, 201, 'Different forwarded IP must not be blocked when TRUST_PROXY=1')
  })

  it('C.2 & C.3: Split limiters (login, guest, groups/join, general user-keyed >=600/min) return JSON { error, retryAfterSeconds }', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-pc23')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      TRUST_PROXY: '1',
    })
    t.after(() => srv.stop())

    // 1. Login: 10 per 15 min per IP + identifier (different identifier stays allowed)
    for (let i = 0; i < 10; i++) {
      const r = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.10' },
        body: JSON.stringify({ identifier: 'alpha@example.com', password: 'WrongPassword!' }),
      })
      assert.equal(r.status, 401)
    }
    const login11 = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.10' },
      body: JSON.stringify({ identifier: 'alpha@example.com', password: 'WrongPassword!' }),
    })
    assert.equal(login11.status, 429, '11th login attempt for same IP+identifier must return 429')
    const login11Json = await login11.json()
    assert.ok(typeof login11Json.error === 'string' && Number(login11Json.retryAfterSeconds) > 0)

    const otherIdent = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.10' },
      body: JSON.stringify({ identifier: 'beta@example.com', password: 'WrongPassword!' }),
    })
    assert.equal(otherIdent.status, 401, 'Different identifier on same IP must not be locked by alpha limit')

    // 2. Guest auth + guest POST /api/rooms: 10 per 10 min per IP
    for (let i = 0; i < 6; i++) {
      const gr = await fetch(`${srv.baseUrl}/api/auth/guest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.20' },
        body: JSON.stringify({ username: `GuestC_${i}` }),
      })
      assert.equal(gr.status, 200)
    }
    for (let i = 0; i < 4; i++) {
      const rr = await fetch(`${srv.baseUrl}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.20' },
        body: JSON.stringify({ name: `GRoom_${i}`, mode: 'pairing', username: 'GuestRoomMaker' }),
      })
      assert.equal(rr.status, 200)
    }
    const guest11 = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.20' },
      body: JSON.stringify({ name: 'GRoom_11', mode: 'pairing', username: 'GuestRoomMaker' }),
    })
    assert.equal(guest11.status, 429, '11th guest auth/room creation must return 429 JSON')
    const guest11Json = await guest11.json()
    assert.ok(typeof guest11Json.error === 'string' && Number(guest11Json.retryAfterSeconds) > 0)

    // 3. Groups/join: 10 per 15 min per user; second user on SAME IP is not affected
    const stu1 = await registerAndLogin(srv.baseUrl, { username: 'SquadUser1', email: 'sq1@example.com' })
    const stu2 = await registerAndLogin(srv.baseUrl, { username: 'SquadUser2', email: 'sq2@example.com' })

    for (let i = 0; i < 10; i++) {
      const j = await fetch(`${srv.baseUrl}/api/groups/join`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: stu1.cookies.headerString,
          'X-CSRF-Token': stu1.cookies.jar.collabos_csrf || '',
          'X-Forwarded-For': '203.0.113.30',
        },
        body: JSON.stringify({ inviteCode: `BAD-CODE-${i}` }),
      })
      assert.equal(j.status, 404)
    }
    const join11 = await fetch(`${srv.baseUrl}/api/groups/join`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: stu1.cookies.headerString,
        'X-CSRF-Token': stu1.cookies.jar.collabos_csrf || '',
        'X-Forwarded-For': '203.0.113.30',
      },
      body: JSON.stringify({ inviteCode: 'BAD-CODE-11' }),
    })
    assert.equal(join11.status, 429, '11th groups/join by stu1 must return 429 JSON')
    const join11Json = await join11.json()
    assert.ok(typeof join11Json.error === 'string' && Number(join11Json.retryAfterSeconds) > 0)

    const stu2Join = await fetch(`${srv.baseUrl}/api/groups/join`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: stu2.cookies.headerString,
        'X-CSRF-Token': stu2.cookies.jar.collabos_csrf || '',
        'X-Forwarded-For': '203.0.113.30',
      },
      body: JSON.stringify({ inviteCode: 'BAD-CODE-OTHER' }),
    })
    assert.equal(stu2Join.status, 404, 'Different logged-in user on same school IP must not share groups/join bucket')

    // 4. General API: >= 600/min & keyed by user ID when logged in (not blocked at old 120/min IP limit)
    for (let batch = 0; batch < 12; batch++) {
      const results = await Promise.all(
        Array.from({ length: 50 }, () =>
          fetch(`${srv.baseUrl}/api/auth/me`, {
            headers: { Cookie: stu1.cookies.headerString, 'X-Forwarded-For': '203.0.113.30' },
          })
        )
      )
      assert.ok(results.every(r => r.status === 200), `All 600 requests for stu1 should succeed (batch ${batch})`)
    }
    const stu1_601 = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Cookie: stu1.cookies.headerString, 'X-Forwarded-For': '203.0.113.30' },
    })
    assert.equal(stu1_601.status, 429, '601st general API request for stu1 should return 429')
    const stu1Json = await stu1_601.json()
    assert.ok(typeof stu1Json.error === 'string' && Number(stu1Json.retryAfterSeconds) > 0)

    // Meanwhile stu2 on the EXACT SAME classroom IP still gets 200!
    const stu2After = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Cookie: stu2.cookies.headerString, 'X-Forwarded-For': '203.0.113.30' },
    })
    assert.equal(stu2After.status, 200, 'Classroom traffic on same IP must be keyed per user ID, not IP alone')
  })

  it('C.4 & C.5: Crypto invite codes (>=8 chars) keep legacy codes working; group memberships use user_id and clean up on user delete', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-pc45')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv.stop())

    const adminLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    })
    const adminCookies = extractCookies(adminLogin)

    const alice = await registerAndLogin(srv.baseUrl, { username: 'AliceSquad', email: 'alicesq@example.com' })
    const bob = await registerAndLogin(srv.baseUrl, { username: 'BobSquad', email: 'bobsq@example.com' })

    // Create group -> invite code must have >= 8 random chars (e.g. SQD-XXXXXXXX+)
    const crRes = await fetch(`${srv.baseUrl}/api/groups`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: alice.cookies.headerString,
        'X-CSRF-Token': alice.cookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'CryptoSquad' }),
    })
    assert.equal(crRes.status, 201)
    const { group } = await crRes.json()
    const suffix = group.invite_code.replace(/^SQD-/, '')
    assert.ok(suffix.length >= 8, `Expected invite code random suffix >= 8 chars, got ${group.invite_code}`)

    // Legacy short code updated directly in DB continues working
    const db = new Database(dbPath)
    db.prepare('UPDATE study_groups SET invite_code = ? WHERE id = ?').run('SQD-OLD1', group.id)
    const cols = db.prepare('PRAGMA table_info(study_group_members)').all().map(c => c.name)
    assert.ok(cols.includes('user_id'), 'study_group_members must have user_id column')
    db.close()

    const bobJoinRes = await fetch(`${srv.baseUrl}/api/groups/join`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: bob.cookies.headerString,
        'X-CSRF-Token': bob.cookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ inviteCode: 'SQD-OLD1' }),
    })
    assert.equal(bobJoinRes.status, 200, 'Legacy short invite code must continue working')

    // Admin deletes Bob -> remove memberships & retire username so "BobSquad" cannot be re-registered to inherit old groups
    const delBob = await fetch(`${srv.baseUrl}/api/admin/users/${bob.user.id}`, {
      method: 'DELETE',
      headers: { Cookie: adminCookies.headerString, 'X-CSRF-Token': adminCookies.jar.collabos_csrf || '' },
    })
    assert.equal(delBob.status, 200)

    const dbCheck = new Database(dbPath, { readonly: true })
    assert.equal(dbCheck.prepare('SELECT COUNT(*) as c FROM study_group_members WHERE user_id = ? OR lower(username) = lower(?)').get(bob.user.id, 'BobSquad').c, 0)
    dbCheck.close()

    const reuseRes = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'BobSquad', email: 'newbob@example.com', password: 'Password123!', role: 'student' }),
    })
    assert.equal(reuseRes.status, 400, 'Deleted username must be retired and blocked from re-registration')

    const freshBob = await registerAndLogin(srv.baseUrl, { username: 'BobSquadNew', email: 'newbob@example.com' })
    const gList = await (await fetch(`${srv.baseUrl}/api/groups`, {
      headers: { Cookie: freshBob.cookies.headerString },
    })).json()
    assert.equal(gList.groups.length, 0, 'New user must not inherit old squad memberships')

    const addProbDenied = await fetch(`${srv.baseUrl}/api/groups/${group.id}/problems`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: freshBob.cookies.headerString,
        'X-CSRF-Token': freshBob.cookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ title: 'Sneaky Problem' }),
    })
    assert.equal(addProbDenied.status, 403, 'New user must not have group access')
  })
})

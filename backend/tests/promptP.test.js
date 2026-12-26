import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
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

async function loginAdmin(baseUrl) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
  })
  assert.equal(res.status, 200)
  return extractCookies(res)
}

describe('Prompt P: Nightly VACUUM INTO backups (keep 14), Admin Audit Log & Restore verification', () => {
  it('P.1: POST /api/admin/backup creates VACUUM INTO collabos-YYYY-MM-DD.db snapshot, prunes beyond 14, and AdminPanel/README include Backup now + offsite backup docs', async (t) => {
    const dbPath = createTempDbPath('collabos-prompt-p-bak')
    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'collabos-bak-dir-'))
    t.after(() => {
      cleanupDbFiles(dbPath)
      fs.rmSync(backupDir, { recursive: true, force: true })
    })

    // Seed 15 older daily backup files to verify keep-14 pruning
    for (let i = 1; i <= 15; i++) {
      const day = String(i).padStart(2, '0')
      const fname = path.join(backupDir, `collabos-2025-01-${day}.db`)
      fs.writeFileSync(fname, `dummy-${i}`)
      const mtime = new Date(Date.UTC(2025, 0, i, 2, 0, 0))
      fs.utimesSync(fname, mtime, mtime)
    }

    const srv = await startTestServer({
      DB_PATH: dbPath,
      DB_BACKUP_DIR: backupDir,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      AI_EMBED_PROVIDER: 'local-hash',
    })
    t.after(() => srv.stop())

    const adm = await loginAdmin(srv.baseUrl)
    // Non-admin must be rejected
    const unauthBak = await fetch(`${srv.baseUrl}/api/admin/backup`, { method: 'POST' })
    assert.ok(unauthBak.status === 401 || unauthBak.status === 403)

    const bakRes = await fetch(`${srv.baseUrl}/api/admin/backup`, {
      method: 'POST',
      headers: {
        Cookie: adm.headerString,
        'X-CSRF-Token': adm.jar.collabos_csrf || '',
      },
    })
    assert.equal(bakRes.status, 200, 'Admin Backup now endpoint must return 200')
    const bakJson = await bakRes.json()
    assert.match(bakJson.filename || '', /^collabos-\d{4}-\d{2}-\d{2}\.db$/)

    const fullBakPath = path.join(backupDir, bakJson.filename)
    assert.equal(fs.existsSync(fullBakPath), true, 'Backup file must exist in backup directory')

    // Verify backup is a valid SQLite DB produced cleanly via VACUUM INTO
    const bakDb = new Database(fullBakPath, { readonly: true })
    const integrity = bakDb.prepare('PRAGMA integrity_check').get()
    const adminRow = bakDb.prepare("SELECT username FROM users WHERE role = 'admin'").get()
    bakDb.close()
    assert.equal(integrity.integrity_check, 'ok')
    assert.equal(adminRow?.username, 'Admin')

    // Verify pruning kept at most 14 backups and dropped the oldest seeded ones
    const remaining = fs.readdirSync(backupDir).filter((f) => /^collabos-.*\.db$/.test(f))
    assert.equal(remaining.length, 14, `Expected 14 retained backups after pruning, got ${remaining.length}`)
    assert.equal(remaining.includes('collabos-2025-01-01.db'), false, 'Oldest backup should be pruned')
    assert.equal(remaining.includes(bakJson.filename), true, 'Newest backup must be retained')

    // Frontend AdminPanel & README verification
    const adminUi = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/pages/AdminPanel.jsx'), 'utf8')
    assert.match(adminUi, /Backup now/i, 'AdminPanel must have a Backup now button')

    const readme = fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8')
    assert.match(readme, /VACUUM INTO/i, 'README must document VACUUM INTO backup mechanism')
    assert.match(readme, /same disk is not enough/i, 'README must warn that same-disk backup is not enough and explain offsite copy')
  })

  it('P.2: admin_audit_logs records user approve/suspend/role/delete, room delete, grade override, AI settings changes, and kb delete, and exposes them in overview & UI', async (t) => {
    const dbPath = createTempDbPath('collabos-prompt-p-audit')
    t.after(() => cleanupDbFiles(dbPath))

    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      AI_EMBED_PROVIDER: 'local-hash',
    })
    t.after(() => srv.stop())

    const adm = await loginAdmin(srv.baseUrl)
    const admHeaders = {
      'Content-Type': 'application/json',
      Cookie: adm.headerString,
      'X-CSRF-Token': adm.jar.collabos_csrf || '',
    }

    // 1. Register pending teacher + student + disposable user
    const regT = await (await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ProfAuditP', email: 'profauditp@test.local', password: 'Password123!', role: 'teacher' }),
    })).json()
    const regS = await (await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'StuAuditP', email: 'stuauditp@test.local', password: 'Password123!', role: 'student' }),
    })).json()
    const regTemp = await (await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'DelAuditP', email: 'delauditp@test.local', password: 'Password123!', role: 'student' }),
    })).json()

    // Approve teacher, role-change student -> teacher, suspend student, delete DelAuditP
    assert.equal((await fetch(`${srv.baseUrl}/api/admin/users/${regT.user.id}`, {
      method: 'PATCH', headers: admHeaders, body: JSON.stringify({ status: 'active' }),
    })).status, 200)
    assert.equal((await fetch(`${srv.baseUrl}/api/admin/users/${regS.user.id}`, {
      method: 'PATCH', headers: admHeaders, body: JSON.stringify({ role: 'teacher', status: 'suspended' }),
    })).status, 200)
    assert.equal((await fetch(`${srv.baseUrl}/api/admin/users/${regTemp.user.id}`, {
      method: 'DELETE', headers: admHeaders,
    })).status, 200)

    // Login teacher to create room, change AI settings, upload/delete KB item
    const profLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'profauditp@test.local', password: 'Password123!', portalRole: 'teacher' }),
    })
    const profCookies = extractCookies(profLogin)
    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: profCookies.headerString,
        'X-CSRF-Token': profCookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'AuditRoomP', mode: 'teaching' }),
    })).json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: profCookies.headerString } })
    t.after(() => profSock.disconnect())
    await new Promise((r) => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) })

    // AI settings changes + KB note creation/delete
    profSock.emit('ai:set-policy', { enabled: true, hintsOnly: true })
    profSock.emit('kb:set-learn', { enabled: true })
    profSock.emit('notes:save', { scope: 'shared', title: 'Audit Note', content: 'Audit content for deletion test.' })
    await new Promise((r) => setTimeout(r, 250))

    const kbList = await (await fetch(`${srv.baseUrl}/api/rooms/${roomId}/kb`, {
      headers: { Cookie: profCookies.headerString },
    })).json()
    assert.ok((kbList.items || []).length >= 1, 'Expected shared note in KB list')
    const itemId = kbList.items[0].id
    assert.equal((await fetch(`${srv.baseUrl}/api/rooms/${roomId}/kb/${itemId}`, {
      method: 'DELETE',
      headers: { Cookie: profCookies.headerString, 'X-CSRF-Token': profCookies.jar.collabos_csrf || '' },
    })).status, 200)

    // Grade override (seed a submission row directly so override has a real submission)
    await fetch(`${srv.baseUrl}/api/admin/rooms/${roomId}`, { method: 'GET' }).catch(() => {})
    profSock.emit('exam:upsert-question', {
      title: 'Q1', type: 'mcq', points: 10, options: ['A', 'B'], correctOption: 0,
    })
    await new Promise((r) => setTimeout(r, 150))
    const dbDirect = new Database(dbPath)
    const qRow = dbDirect.prepare('SELECT id FROM exam_questions WHERE room_id = ? LIMIT 1').get(roomId)
    const subId = 'sub-audit-p-1'
    dbDirect.prepare(`
      INSERT INTO exam_submissions (id, room_id, question_id, user_id, username, score, max_score, passed_tests, total_tests, attempt_number)
      VALUES (?, ?, ?, ?, 'StuAuditP', 5, 10, 1, 2, 1)
    `).run(subId, roomId, qRow.id, regS.user.id)
    dbDirect.close()

    const ovRes = await fetch(`${srv.baseUrl}/api/admin/marks/override`, {
      method: 'POST',
      headers: admHeaders,
      body: JSON.stringify({ roomId, targetType: 'exam', submissionId: subId, newScore: 9.5, reason: 'Recheck approved' }),
    })
    assert.equal(ovRes.status, 200)

    // Delete room as admin
    assert.equal((await fetch(`${srv.baseUrl}/api/admin/rooms/${roomId}`, {
      method: 'DELETE',
      headers: admHeaders,
    })).status, 200)

    const ov = await (await fetch(`${srv.baseUrl}/api/admin/overview`, {
      headers: { Cookie: adm.headerString },
    })).json()
    assert.ok(Array.isArray(ov.adminAuditLogs), 'Admin overview must return adminAuditLogs array')
    const whats = new Set(ov.adminAuditLogs.map((l) => l.what))
    for (const expected of [
      'user:approve',
      'user:role-change',
      'user:suspend',
      'user:delete',
      'ai:settings-change',
      'kb:delete',
      'grade:override',
      'room:delete',
    ]) {
      assert.ok(whats.has(expected), `Missing audit log action "${expected}" in admin_audit_logs (got: ${[...whats].join(', ')})`)
    }
    const sample = ov.adminAuditLogs[0]
    assert.ok(sample.who && sample.what && (sample.when_iso || sample.when_at) && sample.target)

    const adminUi = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/pages/AdminPanel.jsx'), 'utf8')
    assert.match(adminUi, /adminAuditLogs/)
  })

  it('P.3: Restore test — create data, backup, wipe DB, restore from backup, and verify full data recovery', async (t) => {
    const dbPath = createTempDbPath('collabos-prompt-p-restore')
    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'collabos-restore-dir-'))
    t.after(() => {
      cleanupDbFiles(dbPath)
      fs.rmSync(backupDir, { recursive: true, force: true })
    })

    // 1. Start server, create a teacher + room
    const srv1 = await startTestServer({
      DB_PATH: dbPath,
      DB_BACKUP_DIR: backupDir,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      AI_EMBED_PROVIDER: 'local-hash',
    })
    const adm = await loginAdmin(srv1.baseUrl)
    const reg = await (await fetch(`${srv1.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'RestoreUserP', email: 'restore@test.local', password: 'Password123!', role: 'student' }),
    })).json()
    const stuLogin = extractCookies(await fetch(`${srv1.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'restore@test.local', password: 'Password123!', portalRole: 'student' }),
    }))
    const { roomId } = await (await fetch(`${srv1.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stuLogin.headerString, 'X-CSRF-Token': stuLogin.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'CriticalRestoreRoom', mode: 'pairing' }),
    })).json()

    // 2. Take backup
    const bakJson = await (await fetch(`${srv1.baseUrl}/api/admin/backup`, {
      method: 'POST',
      headers: { Cookie: adm.headerString, 'X-CSRF-Token': adm.jar.collabos_csrf || '' },
    })).json()
    const backupPath = path.join(backupDir, bakJson.filename)
    await srv1.stop()

    // 3. Wipe the live DB files completely
    cleanupDbFiles(dbPath)
    assert.equal(fs.existsSync(dbPath), false, 'Live DB must be wiped before restore')

    // 4. Restore from backup using backup helper
    const { restoreDatabaseFromBackup } = await import('../db/backup.js')
    await restoreDatabaseFromBackup(backupPath, dbPath)
    assert.equal(fs.existsSync(dbPath), true, 'Restored DB file must exist')

    // 5. Boot fresh server against restored DB and verify created user & room exist
    const srv2 = await startTestServer({
      DB_PATH: dbPath,
      DB_BACKUP_DIR: backupDir,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      AI_EMBED_PROVIDER: 'local-hash',
    })
    t.after(() => srv2.stop())

    const adm2 = await loginAdmin(srv2.baseUrl)
    const ov2 = await (await fetch(`${srv2.baseUrl}/api/admin/overview`, {
      headers: { Cookie: adm2.headerString },
    })).json()
    assert.ok(ov2.users.some((u) => u.id === reg.user.id && u.username === 'RestoreUserP'), 'Restored DB must recover user')
    assert.ok(ov2.rooms.some((r) => r.id === roomId && r.name === 'CriticalRestoreRoom'), 'Restored DB must recover room')
  })
})

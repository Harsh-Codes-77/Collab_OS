import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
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

async function loginAdmin(baseUrl) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
  })
  assert.equal(res.status, 200)
  return extractCookies(res)
}

describe('Prompt T: Backup file/dir permissions (0600/0700), off-disk copy dir, live-DB restore lock guard & failure surfacing', () => {
  it('T1 & T2: Backup directory is chmod 0700, backup files are chmod 0600, BACKUP_COPY_DIR receives pruned 0600 copy & same-disk warning works', async (t) => {
    const dbPath = createTempDbPath('collabos-t12-db')
    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'collabos-t12-bak-'))
    const copyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'collabos-t12-copy-'))
    // Pre-create with permissive mode 0o755 to prove backup enforces 0o700
    fs.chmodSync(backupDir, 0o755)
    fs.chmodSync(copyDir, 0o755)
    t.after(() => {
      cleanupDbFiles(dbPath)
      fs.rmSync(backupDir, { recursive: true, force: true })
      fs.rmSync(copyDir, { recursive: true, force: true })
    })

    // Seed old copies in copyDir to verify retention pruning on copyDir as well
    for (let i = 1; i <= 4; i++) {
      const f = path.join(copyDir, `collabos-2024-01-0${i}.db`)
      fs.writeFileSync(f, `old-${i}`)
      const mtime = new Date(Date.UTC(2024, 0, i, 2, 0, 0))
      fs.utimesSync(f, mtime, mtime)
    }

    const srv = await startTestServer({
      DB_PATH: dbPath,
      DB_BACKUP_DIR: backupDir,
      BACKUP_COPY_DIR: copyDir,
      DB_BACKUP_KEEP: '3',
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
    })
    t.after(() => srv.stop())

    const adm = await loginAdmin(srv.baseUrl)
    const bakRes = await fetch(`${srv.baseUrl}/api/admin/backup`, {
      method: 'POST',
      headers: { Cookie: adm.headerString, 'X-CSRF-Token': adm.jar.collabos_csrf || '' },
    })
    assert.equal(bakRes.status, 200)
    const bakJson = await bakRes.json()

    const primaryFile = path.join(backupDir, bakJson.filename)
    const copiedFile = path.join(copyDir, bakJson.filename)
    assert.equal(fs.existsSync(primaryFile), true)
    assert.equal(fs.existsSync(copiedFile), true, 'BACKUP_COPY_DIR must receive a copy of the snapshot')

    // T1: strict 0700 dir and 0600 file permissions
    assert.equal(fs.statSync(backupDir).mode & 0o777, 0o700, 'Backup dir must have mode 0700')
    assert.equal(fs.statSync(primaryFile).mode & 0o777, 0o600, 'Primary backup file must have mode 0600')
    assert.equal(fs.statSync(copyDir).mode & 0o777, 0o700, 'Backup copy dir must have mode 0700')
    assert.equal(fs.statSync(copiedFile).mode & 0o777, 0o600, 'Copied backup file must have mode 0600')

    // Verify integrity of copied DB & retention pruning in copyDir
    const copyDb = new Database(copiedFile, { readonly: true })
    assert.equal(copyDb.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok')
    copyDb.close()
    assert.equal(fs.readdirSync(copyDir).filter((f) => /^collabos-.*\.db$/.test(f)).length, 3, 'copyDir must also prune to DB_BACKUP_KEEP')

    // T2: GET /api/admin/backups reports copyDir + same-device warning (since tmpdir & dbPath share /tmp in test)
    const listJson = await (await fetch(`${srv.baseUrl}/api/admin/backups`, {
      headers: { Cookie: adm.headerString },
    })).json()
    assert.equal(listJson.backupCopyDir, path.resolve(copyDir))
    assert.ok(typeof listJson.sameDiskWarning === 'string' && listJson.sameDiskWarning.length > 0, 'Must surface sameDiskWarning when backup & DB share device')

    const envEx = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8')
    const readme = fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8')
    assert.match(envEx, /BACKUP_COPY_DIR/)
    assert.match(readme, /BACKUP_COPY_DIR/)
  })

  it('T3: Restore refuses to overwrite an active running server DB, succeeds offline with 0600 mode, and restores user/room data', async (t) => {
    const dbPath = createTempDbPath('collabos-t3-db')
    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'collabos-t3-bak-'))
    t.after(() => {
      cleanupDbFiles(dbPath)
      fs.rmSync(backupDir, { recursive: true, force: true })
    })

    const srv1 = await startTestServer({
      DB_PATH: dbPath,
      DB_BACKUP_DIR: backupDir,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
    })
    t.after(() => srv1.stop())

    const reg = await (await fetch(`${srv1.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'RestoreUserT3', email: 'restoret3@test.local', password: 'Password123!', role: 'student' }),
    })).json()
    const adm1 = await loginAdmin(srv1.baseUrl)
    const bak = await (await fetch(`${srv1.baseUrl}/api/admin/backup`, {
      method: 'POST',
      headers: { Cookie: adm1.headerString, 'X-CSRF-Token': adm1.jar.collabos_csrf || '' },
    })).json()
    const backupFile = path.join(backupDir, bak.filename)

    // Attempt restore from another process while srv1 is LIVE -> MUST refuse!
    let liveErr = null
    try {
      execFileSync(
        process.execPath,
        ['-e', `import('./db/backup.js').then(({ restoreDatabaseFromBackup }) => restoreDatabaseFromBackup(process.argv[1], process.argv[2]))`, backupFile, dbPath],
        { cwd: BACKEND_DIR, encoding: 'utf8', stdio: 'pipe' },
      )
    } catch (err) {
      liveErr = String(err.stderr || err.stdout || err.message || '')
    }
    assert.ok(liveErr && /running|in use|stop/i.test(liveErr), `Expected restore to refuse active DB lock, got: ${liveErr}`)

    // Stop server, wipe live DB, run offline restore CLI/helper -> succeeds with 0600 permissions
    await srv1.stop()
    cleanupDbFiles(dbPath)
    assert.equal(fs.existsSync(dbPath), false)

    execFileSync(
      process.execPath,
      ['scripts/restore-backup.js', backupFile, dbPath],
      { cwd: BACKEND_DIR, encoding: 'utf8', stdio: 'pipe' },
    )
    assert.equal(fs.existsSync(dbPath), true)
    assert.equal(fs.statSync(dbPath).mode & 0o777, 0o600, 'Restored DB file must have mode 0600')

    // Boot fresh server and verify restored state
    const srv2 = await startTestServer({
      DB_PATH: dbPath,
      DB_BACKUP_DIR: backupDir,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
    })
    t.after(() => srv2.stop())

    const adm2 = await loginAdmin(srv2.baseUrl)
    const ov2 = await (await fetch(`${srv2.baseUrl}/api/admin/overview`, {
      headers: { Cookie: adm2.headerString },
    })).json()
    assert.ok(ov2.users.some((u) => u.id === reg.user.id && u.username === 'RestoreUserT3'))
  })

  it('T4: Backup failure sets lastError & consecutiveFailures on GET /api/admin/backups and AdminPanel renders backup status', async (t) => {
    const dbPath = createTempDbPath('collabos-t4-db')
    // Pass a regular file as DB_BACKUP_DIR so backup creation fails reliably
    const blockingFile = path.join(os.tmpdir(), `collabos-not-a-dir-${Date.now()}`)
    fs.writeFileSync(blockingFile, 'blocker')
    t.after(() => {
      cleanupDbFiles(dbPath)
      try { fs.unlinkSync(blockingFile) } catch {}
    })

    const srv = await startTestServer({
      DB_PATH: dbPath,
      DB_BACKUP_DIR: blockingFile,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
    })
    t.after(() => srv.stop())

    const adm = await loginAdmin(srv.baseUrl)
    const failRes = await fetch(`${srv.baseUrl}/api/admin/backup`, {
      method: 'POST',
      headers: { Cookie: adm.headerString, 'X-CSRF-Token': adm.jar.collabos_csrf || '' },
    })
    assert.equal(failRes.status, 500)

    const statusJson = await (await fetch(`${srv.baseUrl}/api/admin/backups`, {
      headers: { Cookie: adm.headerString },
    })).json()
    assert.ok(typeof statusJson.lastError === 'string' && statusJson.lastError.length > 0, 'GET /api/admin/backups must surface lastError')
    assert.ok(statusJson.consecutiveFailures >= 1)

    const adminUi = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/pages/AdminPanel.jsx'), 'utf8')
    assert.match(adminUi, /\/api\/admin\/backups|lastError|sameDiskWarning/)
  })
})

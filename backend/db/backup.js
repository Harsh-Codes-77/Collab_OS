import fs from 'fs'
import path from 'path'
import Database from 'better-sqlite3'
import { v4 as uuidv4 } from 'uuid'
import { getDb, closeDb, DB_PATH } from './index.js'

const DEFAULT_BACKUP_DIR = '/data/backups'
const DEFAULT_RETENTION_COUNT = 14

const backupState = {
  lastSuccessAt: null,
  lastFilename: null,
  lastCopyPath: null,
  lastError: null,
  lastErrorAt: null,
  consecutiveFailures: 0,
}

export function getBackupRetentionCount() {
  return Math.max(1, parseInt(process.env.DB_BACKUP_KEEP || String(DEFAULT_RETENTION_COUNT), 10) || DEFAULT_RETENTION_COUNT)
}

export function getBackupDir() {
  const raw = (process.env.DB_BACKUP_DIR || '').trim()
  return path.resolve(raw || DEFAULT_BACKUP_DIR)
}

export function getBackupCopyDir() {
  const raw = (process.env.BACKUP_COPY_DIR || process.env.DB_BACKUP_COPY_DIR || '').trim()
  return raw ? path.resolve(raw) : ''
}

export function formatBackupDate(date = new Date()) {
  return date.toISOString().slice(0, 10)
}

function ensureSecureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 })
  fs.chmodSync(dirPath, 0o700)
}

function findExistingAncestor(targetPath) {
  let cur = path.resolve(String(targetPath || '.'))
  while (cur && !fs.existsSync(cur)) {
    const parent = path.dirname(cur)
    if (parent === cur) break
    cur = parent
  }
  return cur
}

export function checkSameDiskWarning(backupDir = getBackupDir(), copyDir = getBackupCopyDir(), targetDbPath = DB_PATH) {
  try {
    const dbAnc = findExistingAncestor(path.dirname(path.resolve(targetDbPath)))
    const dbDev = fs.statSync(dbAnc).dev
    const primaryAnc = findExistingAncestor(backupDir)
    const primarySame = fs.statSync(primaryAnc).dev === dbDev

    if (!copyDir) {
      if (primarySame) {
        return 'DB_BACKUP_DIR is on the same filesystem as DB_PATH and BACKUP_COPY_DIR is not configured. Copy backups off-disk.'
      }
      return null
    }

    const copyAnc = findExistingAncestor(copyDir)
    const copySame = fs.statSync(copyAnc).dev === dbDev
    if (primarySame && copySame) {
      return 'Both DB_BACKUP_DIR and BACKUP_COPY_DIR appear to reside on the same filesystem as DB_PATH.'
    }
    return null
  } catch {
    return null
  }
}

export function listBackups(backupDir = getBackupDir()) {
  try {
    if (!fs.existsSync(backupDir) || !fs.statSync(backupDir).isDirectory()) return []
    const entries = fs.readdirSync(backupDir, { withFileTypes: true })
    const items = []
    for (const entry of entries) {
      if (!entry.isFile() || !/^collabos-.*\.db$/.test(entry.name)) continue
      const fullPath = path.join(backupDir, entry.name)
      try {
        const stat = fs.statSync(fullPath)
        items.push({
          filename: entry.name,
          sizeBytes: stat.size,
          mode: stat.mode & 0o777,
          mtimeMs: stat.mtimeMs,
          createdAt: stat.mtime.toISOString(),
        })
      } catch {}
    }
    items.sort((a, b) => {
      if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs
      return b.filename.localeCompare(a.filename)
    })
    return items
  } catch {
    return []
  }
}

export function pruneOldBackups(backupDir = getBackupDir(), keep = getBackupRetentionCount()) {
  const maxKeep = Math.max(1, Math.floor(Number(keep) || getBackupRetentionCount()))
  const backups = listBackups(backupDir)
  let prunedCount = 0
  for (const old of backups.slice(maxKeep)) {
    try {
      fs.unlinkSync(path.join(backupDir, old.filename))
      prunedCount++
    } catch {}
  }
  return prunedCount
}

export function getBackupStatus() {
  const backupDir = getBackupDir()
  const backupCopyDir = getBackupCopyDir() || null
  return {
    backupDir,
    backupCopyDir,
    retentionCount: getBackupRetentionCount(),
    backups: listBackups(backupDir),
    sameDiskWarning: checkSameDiskWarning(backupDir, backupCopyDir || '', DB_PATH),
    ...backupState,
  }
}

/**
 * Create a self-contained SQLite backup via VACUUM INTO (never copying the live WAL file),
 * lock permissions to 0700 (dir) and 0600 (file), optionally copy to BACKUP_COPY_DIR, and prune old snapshots.
 */
export function createBackupSnapshot({
  backupDir = getBackupDir(),
  copyDir = getBackupCopyDir(),
  keep = getBackupRetentionCount(),
  date = new Date(),
} = {}) {
  const filename = `collabos-${formatBackupDate(date)}.db`
  const finalPath = path.join(backupDir, filename)
  const tmpPath = path.join(backupDir, `.tmp-${filename}.${uuidv4()}`)

  try {
    ensureSecureDir(backupDir)

    const db = getDb()
    const escapedTmp = tmpPath.replace(/'/g, "''")
    try {
      db.exec(`VACUUM INTO '${escapedTmp}'`)
      fs.chmodSync(tmpPath, 0o600)
      fs.renameSync(tmpPath, finalPath)
      fs.chmodSync(finalPath, 0o600)
    } catch (err) {
      try { fs.unlinkSync(tmpPath) } catch {}
      throw err
    }

    const prunedCount = pruneOldBackups(backupDir, keep)
    const stat = fs.statSync(finalPath)
    const retainedCount = listBackups(backupDir).length

    let copyPath = null
    if (copyDir) {
      ensureSecureDir(copyDir)
      copyPath = path.join(copyDir, filename)
      const copyTmp = path.join(copyDir, `.tmp-${filename}.${uuidv4()}`)
      try {
        fs.copyFileSync(finalPath, copyTmp)
        fs.chmodSync(copyTmp, 0o600)
        fs.renameSync(copyTmp, copyPath)
        fs.chmodSync(copyPath, 0o600)
      } catch (err) {
        try { fs.unlinkSync(copyTmp) } catch {}
        throw err
      }
      pruneOldBackups(copyDir, keep)
    }

    const sameDiskWarning = checkSameDiskWarning(backupDir, copyDir, DB_PATH)
    const nowIso = new Date().toISOString()
    backupState.lastSuccessAt = nowIso
    backupState.lastFilename = filename
    backupState.lastCopyPath = copyPath
    backupState.lastError = null
    backupState.lastErrorAt = null
    backupState.consecutiveFailures = 0

    return {
      filename,
      path: finalPath,
      copyPath,
      sizeBytes: stat.size,
      retainedCount,
      prunedCount,
      sameDiskWarning,
      createdAt: nowIso,
    }
  } catch (err) {
    backupState.lastError = String(err?.message || err)
    backupState.lastErrorAt = new Date().toISOString()
    backupState.consecutiveFailures += 1
    throw err
  }
}

export function getDbLockPath(targetDbPath = DB_PATH) {
  return `${path.resolve(String(targetDbPath || DB_PATH))}.server.lock`
}

export function acquireDbServerLock(targetDbPath = DB_PATH, meta = {}) {
  const lockPath = getDbLockPath(targetDbPath)
  fs.mkdirSync(path.dirname(lockPath), { recursive: true })
  fs.writeFileSync(
    lockPath,
    JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), ...meta }),
    { mode: 0o600 },
  )
  return lockPath
}

export function releaseDbServerLock(targetDbPath = DB_PATH) {
  const lockPath = getDbLockPath(targetDbPath)
  try {
    if (!fs.existsSync(lockPath)) return
    const raw = fs.readFileSync(lockPath, 'utf8')
    const parsed = JSON.parse(raw)
    if (Number(parsed?.pid) === process.pid) {
      fs.unlinkSync(lockPath)
    }
  } catch {
    try { fs.unlinkSync(lockPath) } catch {}
  }
}

export function isDbServerLockActive(targetDbPath = DB_PATH) {
  const lockPath = getDbLockPath(targetDbPath)
  if (!fs.existsSync(lockPath)) return false
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8'))
    const pid = Number(parsed?.pid)
    if (!Number.isInteger(pid) || pid <= 0) return false
    process.kill(pid, 0)
    return true
  } catch (err) {
    if (err?.code === 'EPERM') return true
    return false
  }
}

/**
 * Verify a backup file's integrity, ensure no running server holds the live DB, and restore atomically with 0600 mode.
 */
export function restoreDatabaseFromBackup(backupFilePath, targetDbPath = DB_PATH) {
  const resolvedBackup = path.resolve(String(backupFilePath || ''))
  const resolvedTarget = path.resolve(String(targetDbPath || ''))
  if (!resolvedBackup || !fs.existsSync(resolvedBackup)) {
    throw new Error('Backup file does not exist')
  }
  if (resolvedBackup === resolvedTarget) {
    throw new Error('Backup source path and target database path must be different')
  }
  if (isDbServerLockActive(resolvedTarget)) {
    throw new Error('Refusing restore: database is currently in use by a running CollabOS server. Stop the server first.')
  }

  const checkDb = new Database(resolvedBackup, { readonly: true })
  let integrity = null
  try {
    integrity = checkDb.prepare('PRAGMA integrity_check').get()
  } finally {
    checkDb.close()
  }
  if (integrity?.integrity_check !== 'ok') {
    throw new Error('Backup integrity check failed')
  }

  closeDb()
  fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true })
  const stagedTarget = `${resolvedTarget}.restore-${uuidv4()}`
  try {
    fs.copyFileSync(resolvedBackup, stagedTarget)
    fs.chmodSync(stagedTarget, 0o600)
    for (const suffix of ['-wal', '-shm']) {
      try { fs.unlinkSync(`${resolvedTarget}${suffix}`) } catch {}
    }
    fs.renameSync(stagedTarget, resolvedTarget)
    fs.chmodSync(resolvedTarget, 0o600)
  } catch (err) {
    try { fs.unlinkSync(stagedTarget) } catch {}
    throw err
  }

  return {
    restored: true,
    backupFilePath: resolvedBackup,
    targetDbPath: resolvedTarget,
  }
}

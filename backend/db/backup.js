import fs from 'fs'
import path from 'path'
import Database from 'better-sqlite3'
import { v4 as uuidv4 } from 'uuid'
import { getDb, closeDb, DB_PATH } from './index.js'

const DEFAULT_BACKUP_DIR = '/data/backups'
const DEFAULT_RETENTION_COUNT = 14

export function getBackupRetentionCount() {
  return Math.max(1, parseInt(process.env.DB_BACKUP_KEEP || String(DEFAULT_RETENTION_COUNT), 10) || DEFAULT_RETENTION_COUNT)
}

export function getBackupDir() {
  const raw = (process.env.DB_BACKUP_DIR || '').trim()
  return path.resolve(raw || DEFAULT_BACKUP_DIR)
}

export function formatBackupDate(date = new Date()) {
  return date.toISOString().slice(0, 10)
}

export function listBackups(backupDir = getBackupDir()) {
  if (!fs.existsSync(backupDir)) return []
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

/**
 * Create a self-contained SQLite backup via VACUUM INTO (never copying the live WAL file),
 * write atomically to /data/backups/collabos-YYYY-MM-DD.db, and prune old backups.
 */
export function createBackupSnapshot({ backupDir = getBackupDir(), keep = getBackupRetentionCount(), date = new Date() } = {}) {
  fs.mkdirSync(backupDir, { recursive: true })
  const filename = `collabos-${formatBackupDate(date)}.db`
  const finalPath = path.join(backupDir, filename)
  const tmpPath = path.join(backupDir, `.tmp-${filename}.${uuidv4()}`)

  const db = getDb()
  const escapedTmp = tmpPath.replace(/'/g, "''")
  try {
    db.exec(`VACUUM INTO '${escapedTmp}'`)
    fs.renameSync(tmpPath, finalPath)
  } catch (err) {
    try { fs.unlinkSync(tmpPath) } catch {}
    throw err
  }

  const prunedCount = pruneOldBackups(backupDir, keep)
  const stat = fs.statSync(finalPath)
  const retainedCount = listBackups(backupDir).length

  return {
    filename,
    path: finalPath,
    sizeBytes: stat.size,
    retainedCount,
    prunedCount,
    createdAt: new Date().toISOString(),
  }
}

/**
 * Verify a backup file's integrity and restore it over targetDbPath.
 */
export function restoreDatabaseFromBackup(backupFilePath, targetDbPath = DB_PATH) {
  const resolvedBackup = path.resolve(String(backupFilePath || ''))
  const resolvedTarget = path.resolve(String(targetDbPath || ''))
  if (!resolvedBackup || !fs.existsSync(resolvedBackup)) {
    throw new Error('Backup file does not exist')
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
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(`${resolvedTarget}${suffix}`) } catch {}
  }
  fs.copyFileSync(resolvedBackup, resolvedTarget)

  return {
    restored: true,
    backupFilePath: resolvedBackup,
    targetDbPath: resolvedTarget,
  }
}

import { restoreDatabaseFromBackup, getDbLockPath } from '../db/backup.js'
import { DB_PATH } from '../db/index.js'

const [backupFile, targetDb = DB_PATH] = process.argv.slice(2)

if (!backupFile || backupFile === '--help' || backupFile === '-h') {
  console.error('Usage: node scripts/restore-backup.js <backup-file.db> [target-db-path]')
  process.exit(1)
}

try {
  const result = restoreDatabaseFromBackup(backupFile, targetDb)
  console.log(JSON.stringify(result))
} catch (err) {
  console.error(`Restore failed (lock checked: ${getDbLockPath(targetDb)}):`, err?.message || err)
  process.exit(1)
}

import { getDb } from './index.js'

/**
 * Save a Yjs encoded state update for a room.
 */
export function saveSnapshot(roomId, snapshotBuffer) {
  const db = getDb()
  db.prepare(`
    INSERT INTO yjs_snapshots (room_id, snapshot, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(room_id) DO UPDATE SET
      snapshot = excluded.snapshot,
      updated_at = CURRENT_TIMESTAMP
  `).run(roomId, snapshotBuffer)
}

/**
 * Load a Yjs encoded state update for a room.
 * @returns {Buffer|null}
 */
export function loadSnapshot(roomId) {
  const db = getDb()
  const row = db.prepare('SELECT snapshot FROM yjs_snapshots WHERE room_id = ?').get(roomId)
  return row ? row.snapshot : null
}

/**
 * Delete a Yjs snapshot for a room.
 */
export function deleteSnapshot(roomId) {
  const db = getDb()
  db.prepare('DELETE FROM yjs_snapshots WHERE room_id = ?').run(roomId)
}

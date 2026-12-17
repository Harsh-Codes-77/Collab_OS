import { getDb } from './index.js'

/**
 * Save a chat message.
 */
export function saveMessage(roomId, username, message, userColor = null) {
  const db = getDb()
  const result = db.prepare(`
    INSERT INTO chat_messages (room_id, username, message, user_color)
    VALUES (?, ?, ?, ?)
  `).run(roomId, username, message, userColor)
  return result.lastInsertRowid
}

/**
 * Load chat history for a room (most recent N messages).
 */
export function loadMessages(roomId, limit = 100) {
  const db = getDb()
  return db.prepare(`
    SELECT id, username, message, user_color, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at
    FROM (
      SELECT * FROM chat_messages
      WHERE room_id = ?
      ORDER BY id DESC
      LIMIT ?
    )
    ORDER BY id ASC
  `).all(roomId, limit)
}

/**
 * Save a checkpoint.
 */
export function saveCheckpoint(id, roomId, snapshotBuffer, label = null, author = null) {
  const db = getDb()
  db.prepare(`
    INSERT INTO checkpoints (id, room_id, snapshot, label, author)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, roomId, snapshotBuffer, label, author)
}

/**
 * Load checkpoints for a room.
 */
export function loadCheckpoints(roomId) {
  const db = getDb()
  return db.prepare(`
    SELECT id, label, author, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at
    FROM checkpoints
    WHERE room_id = ?
    ORDER BY rowid DESC
  `).all(roomId)
}

/**
 * Load a specific checkpoint snapshot scoped to its room.
 */
export function loadCheckpointSnapshot(id, roomId) {
  const db = getDb()
  const row = db.prepare('SELECT snapshot FROM checkpoints WHERE id = ? AND room_id = ?').get(id, roomId)
  return row ? row.snapshot : null
}

/**
 * Get the most recent checkpoint snapshot buffer for a room.
 */
export function getLatestCheckpointSnapshot(roomId) {
  const db = getDb()
  const row = db.prepare('SELECT snapshot FROM checkpoints WHERE room_id = ? ORDER BY rowid DESC LIMIT 1').get(roomId)
  return row ? row.snapshot : null
}

/**
 * Keep only the most recent N auto-save checkpoints per room.
 */
export function pruneAutoCheckpoints(roomId, keep = 50) {
  const db = getDb()
  db.prepare(`
    DELETE FROM checkpoints
    WHERE room_id = ? AND author = 'system' AND label = 'Auto-save'
      AND id NOT IN (
        SELECT id FROM checkpoints
        WHERE room_id = ? AND author = 'system' AND label = 'Auto-save'
        ORDER BY rowid DESC
        LIMIT ?
      )
  `).run(roomId, roomId, Math.max(1, keep))
}

/**
 * Save an auto-save checkpoint only if the snapshot differs from the latest one,
 * then prune older auto-saves to keep at most 50.
 */
export function saveAutoCheckpointIfChanged(id, roomId, snapshotBuffer, keep = 50) {
  const latest = getLatestCheckpointSnapshot(roomId)
  if (latest && Buffer.compare(Buffer.from(latest), Buffer.from(snapshotBuffer)) === 0) {
    return false
  }
  saveCheckpoint(id, roomId, snapshotBuffer, 'Auto-save', 'system')
  pruneAutoCheckpoints(roomId, keep)
  return true
}

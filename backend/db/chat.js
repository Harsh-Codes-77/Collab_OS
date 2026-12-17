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

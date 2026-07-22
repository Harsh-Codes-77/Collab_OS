import { getDb } from './index.js'

export function upsertRoom(id, data = {}) {
  const db = getDb()
  const existing = db.prepare('SELECT id FROM rooms WHERE id = ?').get(id)

  if (existing) {
    db.prepare('UPDATE rooms SET last_active = CURRENT_TIMESTAMP WHERE id = ?').run(id)
    return existing
  }

  const stmt = db.prepare(`
    INSERT INTO rooms (id, name, password_hash, max_participants, default_language, host_session_id, settings)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  stmt.run(
    id,
    data.name || id,
    data.password_hash || null,
    data.max_participants || 10,
    data.default_language || 'javascript',
    data.host_session_id || null,
    JSON.stringify(data.settings || {})
  )
  return { id, ...data }
}

export function getRoom(id) {
  const db = getDb()
  return db.prepare('SELECT * FROM rooms WHERE id = ?').get(id)
}

export function updateRoomActivity(id) {
  const db = getDb()
  db.prepare('UPDATE rooms SET last_active = CURRENT_TIMESTAMP WHERE id = ?').run(id)
}

export function updateRoom(id, data) {
  const db = getDb()
  const fields = []
  const values = []

  if (data.name !== undefined) { fields.push('name = ?'); values.push(data.name) }
  if (data.password_hash !== undefined) { fields.push('password_hash = ?'); values.push(data.password_hash) }
  if (data.max_participants !== undefined) { fields.push('max_participants = ?'); values.push(data.max_participants) }
  if (data.host_session_id !== undefined) { fields.push('host_session_id = ?'); values.push(data.host_session_id) }
  if (data.settings !== undefined) { fields.push('settings = ?'); values.push(JSON.stringify(data.settings)) }

  if (fields.length === 0) return
  values.push(id)
  db.prepare(`UPDATE rooms SET ${fields.join(', ')} WHERE id = ?`).run(...values)
}

export function deleteRoom(id) {
  const db = getDb()
  db.prepare('DELETE FROM rooms WHERE id = ?').run(id)
}

export function cleanupExpiredRooms(daysInactive = 30) {
  const db = getDb()
  const cutoff = new Date(Date.now() - daysInactive * 24 * 60 * 60 * 1000).toISOString()
  const result = db.prepare('DELETE FROM rooms WHERE last_active < ?').run(cutoff)
  return result.changes
}

export function upsertRoomParticipant(roomId, username, role = 'participant') {
  const db = getDb()
  const stmt = db.prepare(`
    INSERT INTO room_participants (room_id, username, role, last_joined)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(room_id, username) DO UPDATE SET
      role = (CASE WHEN excluded.role = 'host' THEN 'host' ELSE room_participants.role END),
      last_joined = CURRENT_TIMESTAMP
  `)
  stmt.run(roomId, username, role)
}

export function getUserSessions(username) {
  const db = getDb()
  const stmt = db.prepare(`
    SELECT rp.room_id as id, r.name, r.created_at, r.last_active, rp.role, rp.last_joined,
           (SELECT COUNT(DISTINCT username) FROM room_participants WHERE room_id = r.id) as participant_count
    FROM room_participants rp
    JOIN rooms r ON rp.room_id = r.id
    WHERE rp.username = ?
    ORDER BY rp.last_joined DESC
  `)
  return stmt.all(username)
}

export function getRoomHost(roomId) {
  const db = getDb()
  return db.prepare(`SELECT username FROM room_participants WHERE room_id = ? AND role = 'host'`).get(roomId)
}

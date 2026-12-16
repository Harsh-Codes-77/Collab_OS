import { getDb } from './index.js'

export function upsertRoom(id, data = {}) {
  const db = getDb()
  const existing = db.prepare('SELECT * FROM rooms WHERE id = ?').get(id)

  if (existing) {
    db.prepare('UPDATE rooms SET last_active = CURRENT_TIMESTAMP WHERE id = ?').run(id)
    return existing
  }

  const stmt = db.prepare(`
    INSERT INTO rooms (id, name, password_hash, max_participants, default_language, host_session_id, mode, public_embed, settings)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  stmt.run(
    id,
    data.name || id,
    data.password_hash || null,
    data.max_participants || 10,
    data.default_language || 'javascript',
    data.host_session_id || null,
    data.mode || 'pairing',
    data.public_embed ? 1 : 0,
    JSON.stringify(data.settings || {})
  )
  return getRoom(id)
}

export function getRoom(id) {
  const db = getDb()
  return db.prepare(`
    SELECT *,
      strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at_iso,
      strftime('%Y-%m-%dT%H:%M:%SZ', last_active) as last_active_iso
    FROM rooms WHERE id = ?
  `).get(id)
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
  if (data.default_language !== undefined) { fields.push('default_language = ?'); values.push(data.default_language) }
  if (data.host_session_id !== undefined) { fields.push('host_session_id = ?'); values.push(data.host_session_id) }
  if (data.mode !== undefined) { fields.push('mode = ?'); values.push(data.mode) }
  if (data.public_embed !== undefined) { fields.push('public_embed = ?'); values.push(data.public_embed ? 1 : 0) }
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
  const days = Math.max(1, parseInt(daysInactive, 10) || 30)
  const result = db.prepare(`DELETE FROM rooms WHERE last_active < datetime('now', ?)`).run(`-${days} days`)
  return result.changes
}

export function upsertRoomParticipant(roomId, username, role = 'participant', sessionToken = null) {
  const db = getDb()
  const stmt = db.prepare(`
    INSERT INTO room_participants (room_id, username, role, session_token, last_joined)
    VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(room_id, username) DO UPDATE SET
      role = (CASE WHEN excluded.role = 'host' THEN 'host' ELSE room_participants.role END),
      session_token = COALESCE(excluded.session_token, room_participants.session_token),
      last_joined = CURRENT_TIMESTAMP
  `)
  stmt.run(roomId, username, role, sessionToken)
}

export function transferRoomHost(roomId, newHostUsername, newHostSessionToken = null) {
  const db = getDb()
  const tx = db.transaction(() => {
    db.prepare(`UPDATE room_participants SET role = 'participant' WHERE room_id = ? AND role = 'host'`).run(roomId)
    db.prepare(`
      INSERT INTO room_participants (room_id, username, role, session_token, last_joined)
      VALUES (?, ?, 'host', ?, CURRENT_TIMESTAMP)
      ON CONFLICT(room_id, username) DO UPDATE SET
        role = 'host',
        session_token = COALESCE(excluded.session_token, room_participants.session_token)
    `).run(roomId, newHostUsername, newHostSessionToken)
    if (newHostSessionToken) {
      db.prepare(`UPDATE rooms SET host_session_id = ? WHERE id = ?`).run(newHostSessionToken, roomId)
    }
  })
  tx()
}

export function removeRoomParticipant(roomId, username) {
  const db = getDb()
  db.prepare('DELETE FROM room_participants WHERE room_id = ? AND username = ?').run(roomId, username)
}

export function getUserSessions(username) {
  const db = getDb()
  const stmt = db.prepare(`
    SELECT rp.room_id as id, r.name,
           r.mode,
           CASE WHEN r.password_hash IS NOT NULL THEN 1 ELSE 0 END as has_password,
           strftime('%Y-%m-%dT%H:%M:%SZ', r.created_at) as created_at,
           strftime('%Y-%m-%dT%H:%M:%SZ', r.last_active) as last_active,
           rp.role,
           strftime('%Y-%m-%dT%H:%M:%SZ', rp.last_joined) as last_joined,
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
  const room = db.prepare('SELECT host_session_id FROM rooms WHERE id = ?').get(roomId)
  const participant = db.prepare(`SELECT username, session_token FROM room_participants WHERE room_id = ? AND role = 'host'`).get(roomId)
  if (!room && !participant) return null
  return {
    username: participant?.username || null,
    host_session_id: room?.host_session_id || participant?.session_token || null,
  }
}

export function claimRoomHost(roomId, username, sessionToken) {
  const db = getDb()
  const tx = db.transaction(() => {
    db.prepare(`UPDATE rooms SET host_session_id = ? WHERE id = ?`).run(sessionToken || null, roomId)
    upsertRoomParticipant(roomId, username, 'host', sessionToken)
  })
  tx()
}

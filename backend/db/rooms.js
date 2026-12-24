import { getDb } from './index.js'

export function upsertRoom(id, data = {}) {
  const db = getDb()
  const existing = db.prepare('SELECT * FROM rooms WHERE id = ?').get(id)

  if (existing) {
    db.prepare('UPDATE rooms SET last_active = CURRENT_TIMESTAMP WHERE id = ?').run(id)
    return existing
  }

  const stmt = db.prepare(`
    INSERT INTO rooms (id, name, password_hash, max_participants, default_language, host_session_id, owner_user_id, mode, public_embed, require_login, ai_enabled, ai_hints_only, ai_learn_enabled, settings)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  stmt.run(
    id,
    data.name || id,
    data.password_hash || null,
    data.max_participants || 10,
    data.default_language || 'javascript',
    data.host_session_id || null,
    data.owner_user_id || null,
    data.mode || 'pairing',
    data.public_embed ? 1 : 0,
    data.require_login ? 1 : 0,
    data.ai_enabled === undefined ? 1 : (data.ai_enabled ? 1 : 0),
    data.ai_hints_only ? 1 : 0,
    data.ai_learn_enabled === undefined ? 1 : (data.ai_learn_enabled ? 1 : 0),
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
    FROM rooms WHERE id = ? AND deleted_at IS NULL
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
  if (data.owner_user_id !== undefined) { fields.push('owner_user_id = ?'); values.push(data.owner_user_id) }
  if (data.mode !== undefined) { fields.push('mode = ?'); values.push(data.mode) }
  if (data.public_embed !== undefined) { fields.push('public_embed = ?'); values.push(data.public_embed ? 1 : 0) }
  if (data.require_login !== undefined) { fields.push('require_login = ?'); values.push(data.require_login ? 1 : 0) }
  if (data.ai_enabled !== undefined) { fields.push('ai_enabled = ?'); values.push(data.ai_enabled ? 1 : 0) }
  if (data.ai_hints_only !== undefined) { fields.push('ai_hints_only = ?'); values.push(data.ai_hints_only ? 1 : 0) }
  if (data.ai_learn_enabled !== undefined) { fields.push('ai_learn_enabled = ?'); values.push(data.ai_learn_enabled ? 1 : 0) }
  if (data.ai_code_index_enabled !== undefined) { fields.push('ai_code_index_enabled = ?'); values.push(data.ai_code_index_enabled ? 1 : 0) }
  if (data.ai_code_excluded_files !== undefined) {
    const val = Array.isArray(data.ai_code_excluded_files) ? JSON.stringify(data.ai_code_excluded_files) : String(data.ai_code_excluded_files || '[]')
    fields.push('ai_code_excluded_files = ?')
    values.push(val)
  }
  if (data.keep_records !== undefined) { fields.push('keep_records = ?'); values.push(data.keep_records ? 1 : 0) }
  if (data.settings !== undefined) { fields.push('settings = ?'); values.push(JSON.stringify(data.settings)) }

  if (fields.length === 0) return
  values.push(id)
  db.prepare(`UPDATE rooms SET ${fields.join(', ')} WHERE id = ?`).run(...values)
}

export function deleteRoom(id) {
  const db = getDb()
  db.prepare('UPDATE rooms SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL').run(id)
}

export function cleanupExpiredRooms(daysInactive = 30) {
  const db = getDb()
  const days = Math.max(1, parseInt(daysInactive, 10) || 30)
  // Soft-delete idle rooms only if they have no exam or assignment data
  const result = db.prepare(`
    UPDATE rooms
    SET deleted_at = CURRENT_TIMESTAMP
    WHERE deleted_at IS NULL
      AND last_active < datetime('now', ?)
      AND mode != 'exam'
      AND NOT EXISTS (SELECT 1 FROM exam_questions eq WHERE eq.room_id = rooms.id)
      AND NOT EXISTS (SELECT 1 FROM exam_submissions es WHERE es.room_id = rooms.id)
      AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.room_id = rooms.id)
      AND NOT EXISTS (SELECT 1 FROM assignment_submissions asub WHERE asub.room_id = rooms.id)
  `).run(`-${days} days`)
  return result.changes
}

export function upsertRoomParticipant(roomId, userId, username, role = 'participant') {
  const db = getDb()
  if (!userId) return
  const existing = db.prepare('SELECT room_id, role FROM room_participants WHERE room_id = ? AND user_id = ?').get(roomId, userId)
  if (existing) {
    const nextRole = role === 'host' ? 'host' : existing.role
    db.prepare(`
      UPDATE room_participants
      SET username = ?, role = ?, last_joined = CURRENT_TIMESTAMP
      WHERE room_id = ? AND user_id = ?
    `).run(username, nextRole, roomId, userId)
    return
  }

  db.prepare(`
    INSERT INTO room_participants (room_id, username, user_id, role, last_joined)
    VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(room_id, username) DO UPDATE SET
      user_id = excluded.user_id,
      role = (CASE WHEN excluded.role = 'host' THEN 'host' ELSE room_participants.role END),
      last_joined = CURRENT_TIMESTAMP
  `).run(roomId, username, userId, role)
}

export function transferRoomHost(roomId, newHostUserId, newHostUsername) {
  const db = getDb()
  const tx = db.transaction(() => {
    db.prepare(`UPDATE room_participants SET role = 'participant' WHERE room_id = ? AND role = 'host'`).run(roomId)
    upsertRoomParticipant(roomId, newHostUserId, newHostUsername, 'host')
    db.prepare(`UPDATE rooms SET owner_user_id = ? WHERE id = ?`).run(newHostUserId, roomId)
  })
  tx()
}

export function removeRoomParticipant(roomId, userIdOrUsername) {
  const db = getDb()
  db.prepare('DELETE FROM room_participants WHERE room_id = ? AND (user_id = ? OR username = ?)').run(roomId, userIdOrUsername, userIdOrUsername)
}

export function getUserSessions(userId) {
  const db = getDb()
  const stmt = db.prepare(`
    SELECT rp.room_id as id, r.name,
           r.mode,
           CASE WHEN r.password_hash IS NOT NULL THEN 1 ELSE 0 END as has_password,
           strftime('%Y-%m-%dT%H:%M:%SZ', r.created_at) as created_at,
           strftime('%Y-%m-%dT%H:%M:%SZ', r.last_active) as last_active,
           CASE WHEN r.owner_user_id = ? THEN 'host' ELSE rp.role END as role,
           strftime('%Y-%m-%dT%H:%M:%SZ', rp.last_joined) as last_joined,
           (SELECT COUNT(DISTINCT COALESCE(user_id, username)) FROM room_participants WHERE room_id = r.id) as participant_count
    FROM room_participants rp
    JOIN rooms r ON rp.room_id = r.id
    WHERE rp.user_id = ? AND r.deleted_at IS NULL
    ORDER BY rp.last_joined DESC
  `)
  return stmt.all(userId, userId)
}

export function getRoomHost(roomId) {
  const db = getDb()
  const room = db.prepare('SELECT owner_user_id FROM rooms WHERE id = ?').get(roomId)
  if (!room) return null
  const participant = room.owner_user_id
    ? db.prepare(`SELECT username, user_id FROM room_participants WHERE room_id = ? AND user_id = ?`).get(roomId, room.owner_user_id)
    : db.prepare(`SELECT username, user_id FROM room_participants WHERE room_id = ? AND role = 'host'`).get(roomId)
  const ownerUser = room.owner_user_id
    ? db.prepare(`SELECT username FROM users WHERE id = ?`).get(room.owner_user_id)
    : null
  return {
    owner_user_id: room.owner_user_id || participant?.user_id || null,
    username: ownerUser?.username || participant?.username || null,
  }
}

export function claimRoomHost(roomId, ownerUserId, username) {
  const db = getDb()
  const tx = db.transaction(() => {
    db.prepare(`UPDATE rooms SET owner_user_id = ? WHERE id = ?`).run(ownerUserId || null, roomId)
    if (ownerUserId && username) {
      upsertRoomParticipant(roomId, ownerUserId, username, 'host')
    }
  })
  tx()
}

export function addRoomBan(roomId, userId, bannedBy = null) {
  if (!roomId || !userId) return
  const db = getDb()
  db.prepare(`
    INSERT INTO room_bans (room_id, user_id, banned_by)
    VALUES (?, ?, ?)
    ON CONFLICT(room_id, user_id) DO UPDATE SET
      banned_by = COALESCE(excluded.banned_by, room_bans.banned_by)
  `).run(roomId, userId, bannedBy)
}

export function isUserBanned(roomId, userId) {
  if (!roomId || !userId) return false
  const db = getDb()
  const row = db.prepare('SELECT 1 FROM room_bans WHERE room_id = ? AND user_id = ? LIMIT 1').get(roomId, userId)
  if (row) return true
  const kicked = db.prepare('SELECT is_kicked FROM room_member_state WHERE room_id = ? AND user_id = ? LIMIT 1').get(roomId, userId)
  return !!kicked?.is_kicked
}

export function getRoomMemberState(roomId, userId) {
  if (!roomId || !userId) {
    return { isKicked: false, isReadOnly: false, hasTeachingWrite: false, isPasswordAuthorized: false }
  }
  const db = getDb()
  const row = db.prepare(`
    SELECT is_kicked, is_readonly, has_teaching_write, password_authorized_until
    FROM room_member_state
    WHERE room_id = ? AND user_id = ?
    LIMIT 1
  `).get(roomId, userId)
  if (!row) {
    return { isKicked: false, isReadOnly: false, hasTeachingWrite: false, isPasswordAuthorized: false }
  }
  return {
    isKicked: !!row.is_kicked,
    isReadOnly: !!row.is_readonly,
    hasTeachingWrite: !!row.has_teaching_write,
    isPasswordAuthorized: Number(row.password_authorized_until || 0) > Date.now(),
  }
}

export function setRoomMemberKicked(roomId, userId, kicked = true) {
  if (!roomId || !userId) return
  const db = getDb()
  db.prepare(`
    INSERT INTO room_member_state (room_id, user_id, is_kicked, password_authorized_until, updated_at)
    VALUES (?, ?, ?, 0, CURRENT_TIMESTAMP)
    ON CONFLICT(room_id, user_id) DO UPDATE SET
      is_kicked = excluded.is_kicked,
      password_authorized_until = CASE WHEN excluded.is_kicked = 1 THEN 0 ELSE room_member_state.password_authorized_until END,
      updated_at = CURRENT_TIMESTAMP
  `).run(roomId, userId, kicked ? 1 : 0)
}

export function setRoomMemberReadOnly(roomId, userId, readOnly = true) {
  if (!roomId || !userId) return
  const db = getDb()
  db.prepare(`
    INSERT INTO room_member_state (room_id, user_id, is_readonly, updated_at)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(room_id, user_id) DO UPDATE SET
      is_readonly = excluded.is_readonly,
      updated_at = CURRENT_TIMESTAMP
  `).run(roomId, userId, readOnly ? 1 : 0)
}

export function setRoomMemberTeachingWrite(roomId, userId, grant = true) {
  if (!roomId || !userId) return
  const db = getDb()
  db.prepare(`
    INSERT INTO room_member_state (room_id, user_id, has_teaching_write, updated_at)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(room_id, user_id) DO UPDATE SET
      has_teaching_write = excluded.has_teaching_write,
      updated_at = CURRENT_TIMESTAMP
  `).run(roomId, userId, grant ? 1 : 0)
}

export function setRoomPasswordAuthorized(roomId, userId, ttlMs = 7 * 24 * 60 * 60 * 1000) {
  if (!roomId || !userId) return
  const until = Date.now() + Math.max(60_000, Number(ttlMs) || 7 * 24 * 60 * 60 * 1000)
  const db = getDb()
  db.prepare(`
    INSERT INTO room_member_state (room_id, user_id, password_authorized_until, updated_at)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(room_id, user_id) DO UPDATE SET
      password_authorized_until = excluded.password_authorized_until,
      updated_at = CURRENT_TIMESTAMP
  `).run(roomId, userId, until)
}

export function clearRoomMemberState(roomId) {
  if (!roomId) return
  const db = getDb()
  db.prepare('DELETE FROM room_member_state WHERE room_id = ?').run(roomId)
}

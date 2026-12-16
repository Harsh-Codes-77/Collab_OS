import { getDb } from './index.js'

export function listNotes(roomId, username, isHost) {
  const db = getDb()
  const shared = db.prepare(`
    SELECT id, room_id, scope, owner_username, title, content, updated_by, source_filename,
           strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at,
           strftime('%Y-%m-%dT%H:%M:%SZ', updated_at) as updated_at
    FROM room_notes
    WHERE room_id = ? AND scope = 'shared'
    ORDER BY updated_at DESC
  `).all(roomId)

  const personal = username ? db.prepare(`
    SELECT id, room_id, scope, owner_username, title, content, updated_by, source_filename,
           strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at,
           strftime('%Y-%m-%dT%H:%M:%SZ', updated_at) as updated_at
    FROM room_notes
    WHERE room_id = ? AND scope = 'personal' AND owner_username = ?
    ORDER BY updated_at DESC
  `).all(roomId, username) : []

  const hostPrivate = isHost ? db.prepare(`
    SELECT id, room_id, scope, owner_username, title, content, updated_by, source_filename,
           strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at,
           strftime('%Y-%m-%dT%H:%M:%SZ', updated_at) as updated_at
    FROM room_notes
    WHERE room_id = ? AND scope = 'host_private'
    ORDER BY updated_at DESC
  `).all(roomId) : []

  return { shared, personal, hostPrivate }
}

export function upsertNote({ id, roomId, scope, ownerUsername, title, content, updatedBy, sourceFilename = null }) {
  const db = getDb()
  db.prepare(`
    INSERT INTO room_notes (id, room_id, scope, owner_username, title, content, updated_by, source_filename, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      content = excluded.content,
      updated_by = excluded.updated_by,
      source_filename = COALESCE(excluded.source_filename, room_notes.source_filename),
      updated_at = CURRENT_TIMESTAMP
  `).run(id, roomId, scope, ownerUsername || null, title || 'Untitled Note', content || '', updatedBy || null, sourceFilename)

  return db.prepare(`
    SELECT id, room_id, scope, owner_username, title, content, updated_by, source_filename,
           strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at,
           strftime('%Y-%m-%dT%H:%M:%SZ', updated_at) as updated_at
    FROM room_notes WHERE id = ?
  `).get(id)
}

export function getNoteById(id) {
  const db = getDb()
  return db.prepare('SELECT * FROM room_notes WHERE id = ?').get(id)
}

export function deleteNoteById(id, roomId) {
  const db = getDb()
  const res = db.prepare('DELETE FROM room_notes WHERE id = ? AND room_id = ?').run(id, roomId)
  return res.changes > 0
}

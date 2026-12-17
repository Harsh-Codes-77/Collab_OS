import { v4 as uuidv4 } from 'uuid'
import { getDb } from './index.js'
import { upsertRoom } from './rooms.js'

function genInviteCode() {
  return 'SQD-' + Math.random().toString(36).substring(2, 6).toUpperCase()
}

export function createStudyGroup({ name, description = '', username, userId = null }) {
  const db = getDb()
  const cleanName = String(name || '').trim()
  if (!cleanName) throw new Error('Group name is required')

  const id = uuidv4()
  const inviteCode = genInviteCode()
  const roomId = `squad-${Math.random().toString(36).substring(2, 8)}`

  // Create dedicated collaborative friends room in SQLite
  upsertRoom(roomId, {
    name: `${cleanName} — Shared Screen`,
    mode: 'friends',
    owner_user_id: userId || null,
    max_participants: 25,
    default_language: 'javascript',
  })

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO study_groups (id, name, description, invite_code, room_id, created_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, cleanName.slice(0, 80), String(description || '').slice(0, 500), inviteCode, roomId, username)

    db.prepare(`
      INSERT INTO study_group_members (group_id, username, role)
      VALUES (?, ?, 'leader')
    `).run(id, username)
  })
  tx()

  return getStudyGroupById(id)
}

export function joinStudyGroupByCode({ inviteCode, username }) {
  const db = getDb()
  const cleanCode = String(inviteCode || '').trim().toUpperCase()
  const group = db.prepare('SELECT * FROM study_groups WHERE invite_code = ?').get(cleanCode)
  if (!group) throw new Error('Invalid squad invite code')

  db.prepare(`
    INSERT OR IGNORE INTO study_group_members (group_id, username, role)
    VALUES (?, ?, 'member')
  `).run(group.id, username)

  return getStudyGroupById(group.id)
}

export function listUserStudyGroups(username) {
  const db = getDb()
  const groups = db.prepare(`
    SELECT sg.*, strftime('%Y-%m-%dT%H:%M:%SZ', sg.created_at) as created_at_iso
    FROM study_groups sg
    JOIN study_group_members sgm ON sgm.group_id = sg.id
    WHERE sgm.username = ?
    ORDER BY sg.created_at DESC
  `).all(username)

  return groups.map(g => hydrateGroup(db, g))
}

export function getStudyGroupById(groupId) {
  const db = getDb()
  const g = db.prepare(`SELECT *, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at_iso FROM study_groups WHERE id = ?`).get(groupId)
  return g ? hydrateGroup(db, g) : null
}

export function getStudyGroupByRoomId(roomId) {
  const db = getDb()
  const g = db.prepare(`SELECT *, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at_iso FROM study_groups WHERE room_id = ?`).get(roomId)
  return g ? hydrateGroup(db, g) : null
}

export function isGroupMember(groupId, username) {
  if (!groupId || !username) return false
  const db = getDb()
  const row = db.prepare('SELECT 1 FROM study_group_members WHERE group_id = ? AND lower(username) = lower(?)').get(groupId, username)
  return !!row
}

export function addGroupProblem({ groupId, title, prompt, language, starterCode, assignedTo, username }) {
  const db = getDb()
  const id = uuidv4()
  db.prepare(`
    INSERT INTO study_group_problems (id, group_id, title, prompt, language, starter_code, status, assigned_to, added_by)
    VALUES (?, ?, ?, ?, ?, ?, 'todo', ?, ?)
  `).run(
    id,
    groupId,
    String(title || 'Practice Problem').slice(0, 120),
    String(prompt || '').slice(0, 5000),
    language || 'javascript',
    String(starterCode || '').slice(0, 20000),
    String(assignedTo || '').slice(0, 50),
    username
  )
  return getStudyGroupById(groupId)
}

export function updateGroupProblem({ groupId, problemId, status, assignedTo }) {
  const db = getDb()
  const fields = []
  const values = []
  if (status && ['todo', 'solving', 'solved'].includes(status)) {
    fields.push('status = ?')
    values.push(status)
  }
  if (assignedTo !== undefined) {
    fields.push('assigned_to = ?')
    values.push(String(assignedTo || '').slice(0, 50))
  }
  if (fields.length > 0) {
    values.push(problemId, groupId)
    db.prepare(`UPDATE study_group_problems SET ${fields.join(', ')} WHERE id = ? AND group_id = ?`).run(...values)
  }
  return getStudyGroupById(groupId)
}

export function deleteGroupProblem({ groupId, problemId }) {
  const db = getDb()
  db.prepare('DELETE FROM study_group_problems WHERE id = ? AND group_id = ?').run(problemId, groupId)
  return getStudyGroupById(groupId)
}

function hydrateGroup(db, g) {
  const members = db.prepare(`
    SELECT username, role, strftime('%Y-%m-%dT%H:%M:%SZ', joined_at) as joined_at
    FROM study_group_members WHERE group_id = ?
    ORDER BY joined_at ASC
  `).all(g.id)

  const problems = db.prepare(`
    SELECT *, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at_iso
    FROM study_group_problems WHERE group_id = ?
    ORDER BY created_at DESC
  `).all(g.id)

  return { ...g, created_at: g.created_at_iso, members, problems }
}

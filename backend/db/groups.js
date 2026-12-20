import crypto from 'crypto'
import { v4 as uuidv4 } from 'uuid'
import { getDb } from './index.js'
import { upsertRoom } from './rooms.js'

function genInviteCode(db) {
  for (let i = 0; i < 10; i++) {
    const token = crypto.randomBytes(5).toString('hex').toUpperCase()
    const code = `SQD-${token}`
    const exists = db.prepare('SELECT 1 FROM study_groups WHERE invite_code = ? LIMIT 1').get(code)
    if (!exists) return code
  }
  return `SQD-${crypto.randomBytes(8).toString('hex').toUpperCase()}`
}

export function createStudyGroup({ name, description = '', username, userId = null }) {
  const db = getDb()
  const cleanName = String(name || '').trim()
  if (!cleanName) throw new Error('Group name is required')
  const resolvedUserId = userId || db.prepare('SELECT id FROM users WHERE lower(username) = lower(?) LIMIT 1').get(username)?.id || null

  const id = uuidv4()
  const inviteCode = genInviteCode(db)
  const roomId = `squad-${crypto.randomBytes(4).toString('hex')}`

  // Create dedicated collaborative friends room in SQLite
  upsertRoom(roomId, {
    name: `${cleanName} — Shared Screen`,
    mode: 'friends',
    owner_user_id: resolvedUserId,
    max_participants: 25,
    default_language: 'javascript',
  })

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO study_groups (id, name, description, invite_code, room_id, created_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, cleanName.slice(0, 80), String(description || '').slice(0, 500), inviteCode, roomId, username)

    db.prepare(`
      INSERT INTO study_group_members (group_id, username, user_id, role)
      VALUES (?, ?, ?, 'leader')
    `).run(id, username, resolvedUserId)
  })
  tx()

  return getStudyGroupById(id)
}

export function joinStudyGroupByCode({ inviteCode, username, userId = null }) {
  const db = getDb()
  const cleanCode = String(inviteCode || '').trim().toUpperCase()
  const group = db.prepare('SELECT * FROM study_groups WHERE invite_code = ?').get(cleanCode)
  if (!group) throw new Error('Invalid squad invite code')

  const resolvedUserId = userId || db.prepare('SELECT id FROM users WHERE lower(username) = lower(?) LIMIT 1').get(username)?.id || null
  db.prepare(`
    INSERT INTO study_group_members (group_id, username, user_id, role)
    VALUES (?, ?, ?, 'member')
    ON CONFLICT(group_id, username) DO UPDATE SET
      user_id = COALESCE(excluded.user_id, study_group_members.user_id)
  `).run(group.id, username, resolvedUserId)

  return getStudyGroupById(group.id)
}

export function listUserStudyGroups(userIdOrUsername) {
  if (!userIdOrUsername) return []
  const db = getDb()
  const groups = db.prepare(`
    SELECT sg.*, strftime('%Y-%m-%dT%H:%M:%SZ', sg.created_at) as created_at_iso
    FROM study_groups sg
    JOIN study_group_members sgm ON sgm.group_id = sg.id
    WHERE sgm.user_id = ?
    ORDER BY sg.created_at DESC
  `).all(userIdOrUsername)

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

export function isGroupMember(groupId, userId) {
  if (!groupId || !userId) return false
  const db = getDb()
  const row = db.prepare('SELECT 1 FROM study_group_members WHERE group_id = ? AND user_id = ? LIMIT 1').get(groupId, userId)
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

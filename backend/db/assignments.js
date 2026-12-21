import { getDb } from './index.js'
import { clampDecimalScore } from './exam.js'
import { v4 as uuidv4 } from 'uuid'

export function listAssignments(roomId, userId = null, isHost = false) {
  const db = getDb()
  const items = db.prepare(`
    SELECT *, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at_iso
    FROM assignments
    WHERE room_id = ?
    ORDER BY created_at DESC
  `).all(roomId).map(a => ({ ...a, created_at: a.created_at_iso, allowLate: !!a.allow_late }))

  const submissions = isHost
    ? db.prepare(`
        SELECT *,
               strftime('%Y-%m-%dT%H:%M:%SZ', submitted_at) as submitted_at_iso,
               strftime('%Y-%m-%dT%H:%M:%SZ', graded_at) as graded_at_iso
        FROM assignment_submissions
        WHERE room_id = ?
        ORDER BY submitted_at DESC
      `).all(roomId).map(s => ({
        ...s,
        submitted_at: s.submitted_at_iso,
        graded_at: s.graded_at_iso,
        files: safeParseJson(s.files_json, []),
      }))
    : (userId
        ? db.prepare(`
            SELECT *,
                   strftime('%Y-%m-%dT%H:%M:%SZ', submitted_at) as submitted_at_iso,
                   strftime('%Y-%m-%dT%H:%M:%SZ', graded_at) as graded_at_iso
            FROM assignment_submissions
            WHERE room_id = ? AND user_id = ?
          `).all(roomId, userId).map(s => ({
            ...s,
            submitted_at: s.submitted_at_iso,
            graded_at: s.graded_at_iso,
            files: safeParseJson(s.files_json, []),
          }))
        : [])

  return { assignments: items, submissions }
}

function parseIsoDueAt(dueAt) {
  const raw = String(dueAt ?? '').trim()
  if (!raw) return ''
  if (!/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(raw)) {
    throw new Error('Invalid due date: expected ISO 8601 format (e.g. YYYY-MM-DD or YYYY-MM-DDTHH:mm:ssZ)')
  }
  const ms = Date.parse(raw)
  if (!Number.isFinite(ms)) {
    throw new Error('Invalid due date: expected valid ISO 8601 date')
  }
  const d = new Date(ms)
  if (raw.length === 10) {
    const [y, m, day] = raw.split('-').map(Number)
    if (d.getUTCFullYear() !== y || d.getUTCMonth() + 1 !== m || d.getUTCDate() !== day) {
      throw new Error('Invalid due date: calendar date does not exist')
    }
  }
  return d.toISOString()
}

export function upsertAssignment(roomId, data) {
  const db = getDb()
  const existing = data.id ? db.prepare('SELECT room_id FROM assignments WHERE id = ?').get(data.id) : null
  const id = (!data.id || (existing && existing.room_id !== roomId)) ? uuidv4() : data.id
  const cleanDueAt = parseIsoDueAt(data.dueAt)
  const allowLate = data.allowLate ? 1 : 0
  const includeAttachmentInKb = data.includeAttachmentInKb ? 1 : 0

  db.prepare(`
    INSERT INTO assignments (id, room_id, title, description, language, starter_code, attachment_name, attachment_text, max_points, due_at, allow_late, include_attachment_in_kb, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      description = excluded.description,
      language = excluded.language,
      starter_code = excluded.starter_code,
      attachment_name = CASE WHEN excluded.attachment_name != '' THEN excluded.attachment_name ELSE assignments.attachment_name END,
      attachment_text = CASE WHEN excluded.attachment_text != '' THEN excluded.attachment_text ELSE assignments.attachment_text END,
      max_points = excluded.max_points,
      due_at = excluded.due_at,
      allow_late = excluded.allow_late,
      include_attachment_in_kb = excluded.include_attachment_in_kb
  `).run(
    id,
    roomId,
    (data.title || 'Untitled Assignment').slice(0, 150),
    String(data.description || '').slice(0, 50000),
    data.language || 'javascript',
    String(data.starterCode || '').slice(0, 50000),
    String(data.attachmentName || '').slice(0, 200),
    String(data.attachmentText || '').slice(0, 50000),
    Math.max(1, parseInt(data.maxPoints, 10) || 100),
    cleanDueAt,
    allowLate,
    includeAttachmentInKb,
    String(data.createdBy || '').slice(0, 60)
  )

  const row = db.prepare(`SELECT *, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at_iso FROM assignments WHERE id = ?`).get(id)
  return row ? { ...row, allowLate: !!row.allow_late } : null
}

export function deleteAssignment(roomId, assignmentId) {
  const db = getDb()
  const res = db.prepare('DELETE FROM assignments WHERE id = ? AND room_id = ?').run(assignmentId, roomId)
  return res.changes > 0
}

export function submitAssignment({ roomId, assignmentId, userId, username, files, notes }) {
  const db = getDb()
  const assignment = db.prepare('SELECT * FROM assignments WHERE id = ? AND room_id = ?').get(assignmentId, roomId)
  if (!assignment) return null

  if (assignment.due_at && String(assignment.due_at).trim() && !assignment.allow_late) {
    const dueMs = Date.parse(assignment.due_at)
    if (Number.isFinite(dueMs) && Date.now() > dueMs) {
      return { blocked: true, error: 'Assignment due date has passed and late submissions are not allowed.' }
    }
  }

  const existing = db.prepare('SELECT * FROM assignment_submissions WHERE room_id = ? AND assignment_id = ? AND user_id = ?').get(roomId, assignmentId, userId)
  if (existing) {
    if (existing.status === 'graded') {
      return { blocked: true, error: 'Assignment is already graded and locked. Ask the host to reopen it before resubmitting.' }
    }
    db.prepare(`
      UPDATE assignment_submissions
      SET username = ?, files_json = ?, notes = ?, status = 'submitted', submitted_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(username, JSON.stringify(files || []), String(notes || '').slice(0, 5000), existing.id)
    return db.prepare('SELECT * FROM assignment_submissions WHERE id = ?').get(existing.id)
  }

  const id = uuidv4()
  db.prepare(`
    INSERT INTO assignment_submissions (id, room_id, assignment_id, user_id, username, files_json, notes, max_points, status, submitted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'submitted', CURRENT_TIMESTAMP)
  `).run(
    id,
    roomId,
    assignmentId,
    userId,
    username,
    JSON.stringify(files || []),
    String(notes || '').slice(0, 5000),
    assignment.max_points || 100
  )

  return db.prepare('SELECT * FROM assignment_submissions WHERE id = ?').get(id)
}

export function reopenAssignmentSubmission({ roomId, submissionId }) {
  const db = getDb()
  const res = db.prepare(`
    UPDATE assignment_submissions
    SET status = 'reopened'
    WHERE id = ? AND room_id = ? AND status = 'graded'
  `).run(submissionId, roomId)
  if (res.changes === 0) return null
  return db.prepare('SELECT * FROM assignment_submissions WHERE id = ?').get(submissionId)
}

export function gradeAssignmentSubmission({ roomId, submissionId, score, feedback, gradedBy }) {
  const db = getDb()
  const sub = db.prepare('SELECT * FROM assignment_submissions WHERE id = ? AND room_id = ?').get(submissionId, roomId)
  if (!sub) return null

  const clampedScore = clampDecimalScore(score, sub.max_points || 100)
  db.prepare(`
    UPDATE assignment_submissions
    SET score = ?, feedback = ?, status = 'graded', graded_by = ?, graded_at = CURRENT_TIMESTAMP
    WHERE id = ? AND room_id = ?
  `).run(clampedScore, String(feedback || '').slice(0, 5000), gradedBy || 'Host', submissionId, roomId)

  return db.prepare('SELECT * FROM assignment_submissions WHERE id = ?').get(submissionId)
}

function safeParseJson(str, fallback) {
  try { return JSON.parse(str) } catch { return fallback }
}

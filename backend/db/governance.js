import { v4 as uuidv4 } from 'uuid'
import { getDb } from './index.js'
import { clampDecimalScore, formatStudentExamSubmission } from './exam.js'
import { getTeacherAiInsights } from './ai.js'

export function createGradeChangeRequest({ roomId, targetType, submissionId, requestedScore, reason, requestedBy }) {
  const db = getDb()
  if (!['exam', 'assignment'].includes(targetType)) throw new Error('Invalid targetType')
  if (!reason || !String(reason).trim()) throw new Error('Justification reason is required')

  let studentUsername = ''
  let currentScore = 0
  let maxScore = 100

  if (targetType === 'exam') {
    const sub = db.prepare('SELECT * FROM exam_submissions WHERE id = ? AND room_id = ?').get(submissionId, roomId)
    if (!sub) throw new Error('Exam submission not found')
    studentUsername = sub.username
    currentScore = sub.score ?? 0
    maxScore = sub.max_score ?? 100
  } else {
    const sub = db.prepare('SELECT * FROM assignment_submissions WHERE id = ? AND room_id = ?').get(submissionId, roomId)
    if (!sub) throw new Error('Assignment submission not found')
    studentUsername = sub.username
    currentScore = sub.score ?? 0
    maxScore = sub.max_points ?? 100
  }

  const safeRequested = clampDecimalScore(requestedScore, maxScore)
  const id = uuidv4()
  db.prepare(`
    INSERT INTO grade_change_requests (id, room_id, target_type, submission_id, student_username, current_score, requested_score, max_score, reason, requested_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, roomId, targetType, submissionId, studentUsername, currentScore, safeRequested, maxScore, String(reason).trim().slice(0, 1000), requestedBy)

  return db.prepare(`SELECT *, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at_iso FROM grade_change_requests WHERE id = ?`).get(id)
}

export function recordAdminAudit({ who, actorUserId = '', actorRole = 'admin', what, target, details = '' }) {
  const db = getDb()
  db.prepare(`
    INSERT INTO admin_audit_logs (who, actor_user_id, actor_role, what, target, details)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    String(who || 'system').slice(0, 100),
    String(actorUserId || '').slice(0, 100),
    String(actorRole || 'admin').slice(0, 40),
    String(what || '').slice(0, 80),
    String(target || '').slice(0, 200),
    String(details || '').slice(0, 1000)
  )
}

export function overrideGradeAsAdmin({ roomId, targetType, submissionId, newScore, reason, adminUsername, adminUserId = '' }) {
  const db = getDb()
  if (!reason || !String(reason).trim()) throw new Error('Audit reason is required')

  let studentUsername = ''
  let oldScore = 0
  let maxScore = 100

  const tx = db.transaction(() => {
    if (targetType === 'exam') {
      const sub = db.prepare('SELECT * FROM exam_submissions WHERE id = ? AND room_id = ?').get(submissionId, roomId)
      if (!sub) throw new Error('Exam submission not found')
      studentUsername = sub.username
      oldScore = sub.score ?? 0
      maxScore = sub.max_score ?? 100
      const clamped = clampDecimalScore(newScore, maxScore)
      db.prepare('UPDATE exam_submissions SET score = ?, is_admin_override = 1 WHERE id = ?').run(clamped, submissionId)
      logAudit(db, { roomId, targetType, submissionId, studentUsername, oldScore, newScore: clamped, actorUsername: adminUsername, actorRole: 'admin', reason })
      recordAdminAudit({
        who: adminUsername,
        actorUserId: adminUserId,
        actorRole: 'admin',
        what: 'grade:override',
        target: `exam_submission:${submissionId} (${studentUsername})`,
        details: `${oldScore} -> ${clamped} (${String(reason).trim().slice(0, 200)})`,
      })
      return clamped
    } else {
      const sub = db.prepare('SELECT * FROM assignment_submissions WHERE id = ? AND room_id = ?').get(submissionId, roomId)
      if (!sub) throw new Error('Assignment submission not found')
      studentUsername = sub.username
      oldScore = sub.score ?? 0
      maxScore = sub.max_points ?? 100
      const clamped = clampDecimalScore(newScore, maxScore)
      db.prepare(`UPDATE assignment_submissions SET score = ?, status = 'graded', graded_by = ?, graded_at = CURRENT_TIMESTAMP WHERE id = ?`).run(clamped, `${adminUsername} (Admin Override)`, submissionId)
      logAudit(db, { roomId, targetType, submissionId, studentUsername, oldScore, newScore: clamped, actorUsername: adminUsername, actorRole: 'admin', reason })
      recordAdminAudit({
        who: adminUsername,
        actorUserId: adminUserId,
        actorRole: 'admin',
        what: 'grade:override',
        target: `assignment_submission:${submissionId} (${studentUsername})`,
        details: `${oldScore} -> ${clamped} (${String(reason).trim().slice(0, 200)})`,
      })
      return clamped
    }
  })

  const finalScore = tx()
  return { submissionId, finalScore }
}

export function resolveGradeChangeRequest({ requestId, approve, resolutionNote, adminUsername }) {
  const db = getDb()
  const reqRow = db.prepare('SELECT * FROM grade_change_requests WHERE id = ?').get(requestId)
  if (!reqRow) throw new Error('Request not found')
  if (reqRow.status !== 'pending') throw new Error('Request already resolved')

  const tx = db.transaction(() => {
    if (approve) {
      overrideGradeAsAdmin({
        roomId: reqRow.room_id,
        targetType: reqRow.target_type,
        submissionId: reqRow.submission_id,
        newScore: reqRow.requested_score,
        reason: `Approved teacher request (${reqRow.requested_by}): ${reqRow.reason}${resolutionNote ? ` — ${resolutionNote}` : ''}`,
        adminUsername,
      })
    }
    db.prepare(`
      UPDATE grade_change_requests
      SET status = ?, resolved_by = ?, resolution_note = ?, resolved_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(approve ? 'approved' : 'rejected', adminUsername, String(resolutionNote || '').slice(0, 500), requestId)
  })
  tx()
  return db.prepare('SELECT * FROM grade_change_requests WHERE id = ?').get(requestId)
}

function logAudit(db, entry) {
  db.prepare(`
    INSERT INTO grade_audit_logs (room_id, target_type, submission_id, student_username, old_score, new_score, actor_username, actor_role, reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(entry.roomId, entry.targetType, entry.submissionId, entry.studentUsername, entry.oldScore, entry.newScore, entry.actorUsername, entry.actorRole, String(entry.reason).slice(0, 1000))
}

export function getAdminDashboardOverview() {
  const db = getDb()
  const stats = {
    totalUsers: db.prepare('SELECT COUNT(*) as c FROM users').get().c,
    teachers: db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'teacher'`).get().c,
    students: db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'student'`).get().c,
    totalRooms: db.prepare('SELECT COUNT(*) as c FROM rooms WHERE deleted_at IS NULL').get().c,
    examSubmissions: db.prepare('SELECT COUNT(*) as c FROM exam_submissions').get().c,
    assignmentSubmissions: db.prepare('SELECT COUNT(*) as c FROM assignment_submissions').get().c,
    proctorAlerts: db.prepare('SELECT COUNT(*) as c FROM exam_proctor_events').get().c,
    pendingGradeRequests: db.prepare(`SELECT COUNT(*) as c FROM grade_change_requests WHERE status = 'pending'`).get().c,
    studyGroups: db.prepare('SELECT COUNT(*) as c FROM study_groups').get().c,
  }

  const rooms = db.prepare(`
    SELECT r.id, r.name, r.mode, r.max_participants, r.public_embed,
           CASE WHEN r.password_hash IS NOT NULL THEN 1 ELSE 0 END as has_password,
           strftime('%Y-%m-%dT%H:%M:%SZ', r.created_at) as created_at,
           strftime('%Y-%m-%dT%H:%M:%SZ', r.last_active) as last_active,
           (SELECT COUNT(*) FROM room_participants WHERE room_id = r.id) as participant_count,
           (SELECT username FROM room_participants WHERE room_id = r.id AND role = 'host' LIMIT 1) as host_username
    FROM rooms r
    WHERE r.deleted_at IS NULL
    ORDER BY r.last_active DESC
    LIMIT 100
  `).all()

  const examMarks = db.prepare(`
    SELECT s.id, s.room_id, s.username as student_username, s.score, s.max_score, s.passed_tests, s.total_tests,
           q.title as item_title, q.type as item_type,
           strftime('%Y-%m-%dT%H:%M:%SZ', s.submitted_at) as submitted_at
    FROM exam_submissions s
    JOIN exam_questions q ON s.question_id = q.id
    ORDER BY s.submitted_at DESC
    LIMIT 150
  `).all()

  const assignmentMarks = db.prepare(`
    SELECT s.id, s.room_id, s.username as student_username, s.score, s.max_points as max_score, s.status, s.feedback, s.graded_by,
           a.title as item_title,
           strftime('%Y-%m-%dT%H:%M:%SZ', s.submitted_at) as submitted_at
    FROM assignment_submissions s
    JOIN assignments a ON s.assignment_id = a.id
    ORDER BY s.submitted_at DESC
    LIMIT 150
  `).all()

  const gradeRequests = db.prepare(`
    SELECT *, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at_iso,
           strftime('%Y-%m-%dT%H:%M:%SZ', resolved_at) as resolved_at_iso
    FROM grade_change_requests
    ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, created_at DESC
    LIMIT 100
  `).all()

  const auditLogs = db.prepare(`
    SELECT *, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at_iso
    FROM grade_audit_logs
    ORDER BY id DESC
    LIMIT 100
  `).all()

  const adminAuditLogs = db.prepare(`
    SELECT *, strftime('%Y-%m-%dT%H:%M:%SZ', when_at) as when_iso
    FROM admin_audit_logs
    ORDER BY id DESC
    LIMIT 200
  `).all()

  const aiLogs = db.prepare(`
    SELECT l.id, l.room_id as roomId, COALESCE(r.name, l.room_id) as roomName,
           COALESCE(u.username, l.username, 'User') as username,
           l.mode, l.not_covered as notCovered,
           COALESCE(l.model_used, '') as modelUsed,
           COALESCE(l.fallback_used, 0) as fallbackUsed,
           l.tokens_in as tokensIn, l.tokens_out as tokensOut,
           strftime('%Y-%m-%dT%H:%M:%SZ', l.created_at) as createdAt
    FROM ai_question_logs l
    LEFT JOIN rooms r ON r.id = l.room_id
    LEFT JOIN users u ON u.id = l.user_id
    ORDER BY l.created_at DESC
    LIMIT 100
  `).all().map((row) => ({ ...row, notCovered: !!row.notCovered, fallbackUsed: !!row.fallbackUsed }))

  return { stats, rooms, examMarks, assignmentMarks, gradeRequests, auditLogs, adminAuditLogs, aiLogs }
}

export function getTeacherDashboardOverview(userId, username) {
  const db = getDb()
  const rooms = db.prepare(`
    SELECT r.id, r.name, r.mode,
           strftime('%Y-%m-%dT%H:%M:%SZ', r.last_active) as last_active,
           (SELECT COUNT(*) FROM room_participants WHERE room_id = r.id) as participant_count,
           (SELECT COUNT(*) FROM exam_submissions WHERE room_id = r.id) as exam_sub_count,
           (SELECT COUNT(*) FROM assignment_submissions WHERE room_id = r.id) as assign_sub_count,
           (SELECT COUNT(*) FROM exam_proctor_events WHERE room_id = r.id) as proctor_count
    FROM rooms r
    WHERE r.owner_user_id = ? AND r.deleted_at IS NULL
    ORDER BY r.last_active DESC
  `).all(userId)

  const examMarks = db.prepare(`
    SELECT s.id, s.room_id, s.username as student_username, s.score, s.max_score, s.passed_tests, s.total_tests,
           q.title as item_title, q.type as item_type,
           strftime('%Y-%m-%dT%H:%M:%SZ', s.submitted_at) as submitted_at
    FROM exam_submissions s
    JOIN exam_questions q ON s.question_id = q.id
    JOIN rooms r ON r.id = s.room_id
    WHERE r.owner_user_id = ?
    ORDER BY s.submitted_at DESC
    LIMIT 100
  `).all(userId)

  const assignmentMarks = db.prepare(`
    SELECT s.id, s.room_id, s.username as student_username, s.score, s.max_points as max_score, s.status, s.feedback, s.graded_by,
           a.title as item_title,
           strftime('%Y-%m-%dT%H:%M:%SZ', s.submitted_at) as submitted_at
    FROM assignment_submissions s
    JOIN assignments a ON s.assignment_id = a.id
    JOIN rooms r ON r.id = s.room_id
    WHERE r.owner_user_id = ?
    ORDER BY s.submitted_at DESC
    LIMIT 100
  `).all(userId)

  const gradeRequests = db.prepare(`
    SELECT *, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at_iso
    FROM grade_change_requests
    WHERE requested_by = ?
    ORDER BY created_at DESC
    LIMIT 50
  `).all(username)

  const aiInsights = getTeacherAiInsights(userId)

  return { rooms, examMarks, assignmentMarks, gradeRequests, aiInsights }
}

export function getStudentDashboardOverview(userId) {
  const db = getDb()
  const rooms = db.prepare(`
    SELECT r.id, r.name, r.mode, rp.role,
           strftime('%Y-%m-%dT%H:%M:%SZ', rp.last_joined) as last_joined,
           strftime('%Y-%m-%dT%H:%M:%SZ', r.last_active) as last_active
    FROM room_participants rp
    JOIN rooms r ON rp.room_id = r.id
    WHERE rp.user_id = ? AND r.deleted_at IS NULL
    ORDER BY rp.last_joined DESC
  `).all(userId)

  const rawExamMarks = db.prepare(`
    SELECT s.id, s.room_id, s.question_id, s.score, s.max_score, s.passed_tests, s.total_tests, s.test_results,
           s.attempt_number, q.title as item_title, q.type as item_type, e.title as exam_title,
           COALESCE(e.results_released, 0) as results_released,
           strftime('%Y-%m-%dT%H:%M:%SZ', s.submitted_at) as submitted_at
    FROM exam_submissions s
    JOIN exam_questions q ON s.question_id = q.id
    LEFT JOIN exams e ON e.room_id = s.room_id
    WHERE s.user_id = ?
    ORDER BY s.submitted_at DESC
  `).all(userId)

  const examMarks = rawExamMarks.map((row) => {
    const formatted = formatStudentExamSubmission(row, {
      questionType: row.item_type,
      resultsReleased: !!row.results_released,
      isHost: false,
    })
    return {
      id: formatted.id,
      room_id: formatted.room_id,
      question_id: formatted.question_id,
      score: formatted.score,
      max_score: formatted.max_score,
      passed_tests: formatted.passed_tests,
      total_tests: formatted.total_tests,
      resultsPending: formatted.resultsPending,
      testResults: formatted.testResults,
      attempt_number: formatted.attempt_number,
      item_title: row.item_title,
      item_type: row.item_type,
      exam_title: row.exam_title,
      submitted_at: formatted.submitted_at,
    }
  })

  const assignmentMarks = db.prepare(`
    SELECT s.id, s.room_id, s.score, s.max_points as max_score, s.status, s.feedback,
           a.title as item_title, a.due_at,
           strftime('%Y-%m-%dT%H:%M:%SZ', s.submitted_at) as submitted_at
    FROM assignment_submissions s
    JOIN assignments a ON s.assignment_id = a.id
    WHERE s.user_id = ?
    ORDER BY s.submitted_at DESC
  `).all(userId)

  const availableAssignments = db.prepare(`
    SELECT a.id, a.room_id, a.title, a.max_points, a.due_at, a.language,
           r.name as room_name
    FROM assignments a
    JOIN room_participants rp ON rp.room_id = a.room_id
    JOIN rooms r ON r.id = a.room_id
    WHERE rp.user_id = ?
    ORDER BY a.created_at DESC
  `).all(userId)

  return { rooms, examMarks, assignmentMarks, availableAssignments }
}

export function exportStudentData(userId) {
  const db = getDb()
  const profile = db.prepare(`
    SELECT id, username, email, role, status,
           COALESCE(email_verified, 0) as emailVerified,
           strftime('%Y-%m-%dT%H:%M:%SZ', email_verified_at) as emailVerifiedAt,
           strftime('%Y-%m-%dT%H:%M:%SZ', ai_privacy_accepted_at) as aiPrivacyAcceptedAt,
           ai_privacy_provider as aiPrivacyProvider,
           ai_privacy_version as aiPrivacyVersion,
           strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as createdAt,
           strftime('%Y-%m-%dT%H:%M:%SZ', last_login) as lastLogin
    FROM users WHERE id = ?
  `).get(userId)

  const overview = getStudentDashboardOverview(userId)
  const aiQuestions = db.prepare(`
    SELECT id, room_id as roomId, mode, question, answer_preview as answerPreview,
           not_covered as notCovered, tokens_in as tokensIn, tokens_out as tokensOut,
           strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as createdAt
    FROM ai_question_logs
    WHERE user_id = ?
    ORDER BY created_at DESC
  `).all(userId)

  const groups = db.prepare(`
    SELECT g.id, g.name, g.room_id as roomId, m.role,
           strftime('%Y-%m-%dT%H:%M:%SZ', m.joined_at) as joinedAt
    FROM study_group_members m
    JOIN study_groups g ON g.id = m.group_id
    WHERE m.user_id = ?
  `).all(userId)

  const chatMessages = profile
    ? db.prepare(`
        SELECT id, room_id as roomId, message,
               strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as createdAt
        FROM chat_messages
        WHERE lower(username) = lower(?)
        ORDER BY id DESC
      `).all(profile.username)
    : []

  const checkpoints = profile
    ? db.prepare(`
        SELECT id, room_id as roomId, label,
               strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as createdAt
        FROM checkpoints
        WHERE lower(author) = lower(?)
        ORDER BY created_at DESC
      `).all(profile.username)
    : []

  const personalNotes = db.prepare(`
    SELECT id, room_id as roomId, scope, title, content,
           strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as createdAt,
           strftime('%Y-%m-%dT%H:%M:%SZ', updated_at) as updatedAt
    FROM room_notes
    WHERE owner_user_id = ? OR (scope = 'personal' AND lower(owner_username) = lower(?))
    ORDER BY updated_at DESC
  `).all(userId, profile?.username || '')

  const rawExamSubs = db.prepare(`
    SELECT s.id, s.room_id as roomId, s.question_id as questionId, q.title as questionTitle, q.type as questionType,
           s.answer_code as answerCode, s.selected_option as selectedOption, s.language,
           s.attempt_number as attemptNumber, s.score, s.max_score as maxScore,
           s.passed_tests as passedTests, s.total_tests as totalTests, s.test_results,
           COALESCE(e.results_released, 0) as results_released,
           strftime('%Y-%m-%dT%H:%M:%SZ', s.submitted_at) as submittedAt
    FROM exam_submissions s
    JOIN exam_questions q ON s.question_id = q.id
    LEFT JOIN exams e ON e.room_id = s.room_id
    WHERE s.user_id = ?
    ORDER BY s.submitted_at DESC
  `).all(userId)

  const examSubmissions = rawExamSubs.map((row) => {
    const formatted = formatStudentExamSubmission(row, {
      questionType: row.questionType,
      resultsReleased: !!row.results_released,
      isHost: false,
    })
    return {
      id: row.id,
      roomId: row.roomId,
      questionId: row.questionId,
      questionTitle: row.questionTitle,
      questionType: row.questionType,
      language: row.language,
      answerCode: row.answerCode,
      selectedOption: row.selectedOption,
      attemptNumber: row.attemptNumber,
      score: formatted.score,
      maxScore: row.maxScore,
      passedTests: formatted.passed_tests,
      totalTests: formatted.total_tests,
      resultsPending: formatted.resultsPending,
      submittedAt: row.submittedAt,
    }
  })

  const assignmentSubmissions = db.prepare(`
    SELECT s.id, s.room_id as roomId, s.assignment_id as assignmentId, a.title as assignmentTitle,
           s.files_json, s.notes, s.status, s.score, s.max_points as maxPoints, s.feedback,
           strftime('%Y-%m-%dT%H:%M:%SZ', s.submitted_at) as submittedAt,
           strftime('%Y-%m-%dT%H:%M:%SZ', s.graded_at) as gradedAt
    FROM assignment_submissions s
    JOIN assignments a ON a.id = s.assignment_id
    WHERE s.user_id = ?
    ORDER BY s.submitted_at DESC
  `).all(userId).map((row) => {
    let files = []
    try { files = JSON.parse(row.files_json || '[]') || [] } catch {}
    return {
      id: row.id,
      roomId: row.roomId,
      assignmentId: row.assignmentId,
      assignmentTitle: row.assignmentTitle,
      files,
      notes: row.notes,
      status: row.status,
      score: row.score,
      maxPoints: row.maxPoints,
      feedback: row.feedback,
      submittedAt: row.submittedAt,
      gradedAt: row.gradedAt,
    }
  })

  return {
    exportedAt: new Date().toISOString(),
    profile: profile ? { ...profile, emailVerified: Boolean(profile.emailVerified) } : null,
    sessions: overview.rooms,
    aiQuestions,
    grades: {
      examMarks: overview.examMarks,
      assignmentMarks: overview.assignmentMarks,
    },
    groups,
    chatMessages,
    checkpoints,
    personalNotes,
    examSubmissions,
    assignmentSubmissions,
  }
}

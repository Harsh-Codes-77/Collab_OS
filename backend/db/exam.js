import { getDb } from './index.js'
import { v4 as uuidv4 } from 'uuid'

export function ensureExam(roomId) {
  const db = getDb()
  let exam = db.prepare('SELECT * FROM exams WHERE room_id = ?').get(roomId)
  if (!exam) {
    db.prepare('INSERT OR IGNORE INTO exams (room_id) VALUES (?)').run(roomId)
    exam = db.prepare('SELECT * FROM exams WHERE room_id = ?').get(roomId)
  }
  return exam
}

export function getExamState(roomId, userId = null, isHost = false) {
  const db = getDb()
  const exam = ensureExam(roomId)
  const rawQuestions = db.prepare('SELECT * FROM exam_questions WHERE room_id = ? ORDER BY order_index ASC, created_at ASC').all(roomId)

  const questions = rawQuestions.map(q => {
    let testCases = []
    let options = []
    try { testCases = JSON.parse(q.test_cases || '[]') } catch {}
    try { options = JSON.parse(q.options || '[]') } catch {}

    // Hide hidden test cases and MCQ answers from non-hosts unless results released
    const revealAnswers = isHost || !!exam.results_released
    const sanitizedTests = revealAnswers
      ? testCases
      : testCases.map(tc => tc.isHidden
          ? { id: tc.id, isHidden: true, input: '[Hidden]', expectedOutput: '[Hidden]' }
          : tc)

    return {
      id: q.id,
      orderIndex: q.order_index,
      type: q.type,
      title: q.title,
      prompt: q.prompt,
      language: q.language,
      starterCode: q.starter_code,
      testCases: sanitizedTests,
      options,
      correctOption: revealAnswers ? q.correct_option : undefined,
      points: q.points,
    }
  })

  // Calculate live remaining ms
  let remainingMs = (exam.duration_minutes || 30) * 60 * 1000
  if (exam.status === 'active' && exam.started_at) {
    const baseMs = exam.paused_remaining_ms != null ? exam.paused_remaining_ms : remainingMs
    remainingMs = Math.max(0, baseMs - (Date.now() - exam.started_at))
  } else if (exam.status === 'paused' && exam.paused_remaining_ms != null) {
    remainingMs = Math.max(0, exam.paused_remaining_ms)
  } else if (exam.status === 'ended') {
    remainingMs = 0
  }

  const mySubmissions = userId ? db.prepare(`
    SELECT id, question_id, user_id, answer_code, language, selected_option, score, max_score, passed_tests, total_tests, test_results,
           strftime('%Y-%m-%dT%H:%M:%SZ', submitted_at) as submitted_at
    FROM exam_submissions
    WHERE room_id = ? AND user_id = ?
  `).all(roomId, userId).map(s => ({
    ...s,
    testResults: safeParseJson(s.test_results, []),
  })) : []

  const myProctorCount = userId ? db.prepare(`
    SELECT COUNT(*) as count FROM exam_proctor_events WHERE room_id = ? AND user_id = ?
  `).get(roomId, userId)?.count || 0 : 0

  return {
    exam: {
      roomId: exam.room_id,
      title: exam.title,
      description: exam.description,
      durationMinutes: exam.duration_minutes,
      status: exam.status,
      remainingMs,
      resultsReleased: !!exam.results_released,
      strictProctoring: !!exam.strict_proctoring,
    },
    questions,
    mySubmissions,
    myProctorCount,
  }
}

export function configureExam(roomId, data) {
  const db = getDb()
  ensureExam(roomId)
  db.prepare(`
    UPDATE exams
    SET title = COALESCE(?, title),
        description = COALESCE(?, description),
        duration_minutes = COALESCE(?, duration_minutes),
        strict_proctoring = COALESCE(?, strict_proctoring)
    WHERE room_id = ?
  `).run(
    data.title ?? null,
    data.description ?? null,
    data.durationMinutes != null ? Math.max(1, Math.min(300, parseInt(data.durationMinutes, 10) || 30)) : null,
    data.strictProctoring != null ? (data.strictProctoring ? 1 : 0) : null,
    roomId
  )
}

export function setExamLifecycle(roomId, action) {
  const db = getDb()
  const exam = ensureExam(roomId)
  const fullMs = (exam.duration_minutes || 30) * 60 * 1000

  if (action === 'start') {
    const baseMs = exam.status === 'paused' && exam.paused_remaining_ms != null ? exam.paused_remaining_ms : fullMs
    db.prepare(`UPDATE exams SET status = 'active', started_at = ?, paused_remaining_ms = ?, results_released = 0 WHERE room_id = ?`)
      .run(Date.now(), baseMs, roomId)
  } else if (action === 'pause') {
    const remaining = exam.started_at
      ? Math.max(0, (exam.paused_remaining_ms ?? fullMs) - (Date.now() - exam.started_at))
      : fullMs
    db.prepare(`UPDATE exams SET status = 'paused', started_at = NULL, paused_remaining_ms = ? WHERE room_id = ?`)
      .run(remaining, roomId)
  } else if (action === 'end') {
    db.prepare(`UPDATE exams SET status = 'ended', started_at = NULL, paused_remaining_ms = 0 WHERE room_id = ?`)
      .run(roomId)
  } else if (action === 'reset') {
    db.prepare(`UPDATE exams SET status = 'draft', started_at = NULL, paused_remaining_ms = NULL, results_released = 0 WHERE room_id = ?`)
      .run(roomId)
  } else if (action === 'release-results') {
    db.prepare(`UPDATE exams SET results_released = 1 WHERE room_id = ?`).run(roomId)
  }
}

export function upsertExamQuestion(roomId, q) {
  const db = getDb()
  ensureExam(roomId)
  const existingRow = q.id ? db.prepare('SELECT room_id FROM exam_questions WHERE id = ?').get(q.id) : null
  const safeId = (!q.id || (existingRow && existingRow.room_id !== roomId)) ? uuidv4() : q.id
  const existingCount = db.prepare('SELECT COUNT(*) as c FROM exam_questions WHERE room_id = ?').get(roomId).c
  db.prepare(`
    INSERT INTO exam_questions (id, room_id, order_index, type, title, prompt, language, starter_code, test_cases, options, correct_option, points)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      type = excluded.type,
      title = excluded.title,
      prompt = excluded.prompt,
      language = excluded.language,
      starter_code = excluded.starter_code,
      test_cases = excluded.test_cases,
      options = excluded.options,
      correct_option = excluded.correct_option,
      points = excluded.points
  `).run(
    safeId,
    roomId,
    q.orderIndex ?? existingCount,
    q.type || 'coding',
    q.title || 'Untitled Question',
    q.prompt || '',
    q.language || 'javascript',
    q.starterCode || '',
    JSON.stringify(q.testCases || []),
    JSON.stringify(q.options || []),
    q.correctOption ?? 0,
    Math.max(1, parseInt(q.points, 10) || 10)
  )
}

export function deleteExamQuestion(roomId, questionId) {
  const db = getDb()
  db.prepare('DELETE FROM exam_questions WHERE id = ? AND room_id = ?').run(questionId, roomId)
}

export function getRawExamQuestion(roomId, questionId) {
  const db = getDb()
  const q = db.prepare('SELECT * FROM exam_questions WHERE id = ? AND room_id = ?').get(questionId, roomId)
  if (!q) return null
  return {
    ...q,
    testCases: safeParseJson(q.test_cases, []),
    options: safeParseJson(q.options, []),
  }
}

export function saveExamSubmission(sub) {
  const db = getDb()
  const existing = db.prepare(`
    SELECT id FROM exam_submissions WHERE room_id = ? AND question_id = ? AND user_id = ?
  `).get(sub.roomId, sub.questionId, sub.userId)

  if (existing) {
    db.prepare(`
      UPDATE exam_submissions
      SET username = ?, answer_code = ?, language = ?, selected_option = ?, score = ?, max_score = ?, passed_tests = ?, total_tests = ?, test_results = ?, submitted_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(
      sub.username,
      sub.answerCode || '',
      sub.language || 'javascript',
      sub.selectedOption ?? null,
      sub.score || 0,
      sub.maxScore || 0,
      sub.passedTests || 0,
      sub.totalTests || 0,
      JSON.stringify(sub.testResults || []),
      existing.id
    )
    return
  }

  db.prepare(`
    INSERT INTO exam_submissions (id, room_id, question_id, user_id, username, answer_code, language, selected_option, score, max_score, passed_tests, total_tests, test_results, submitted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `).run(
    sub.id,
    sub.roomId,
    sub.questionId,
    sub.userId,
    sub.username,
    sub.answerCode || '',
    sub.language || 'javascript',
    sub.selectedOption ?? null,
    sub.score || 0,
    sub.maxScore || 0,
    sub.passedTests || 0,
    sub.totalTests || 0,
    JSON.stringify(sub.testResults || [])
  )
}

export function logProctorEvent(roomId, userId, username, eventType, details = '') {
  const db = getDb()
  ensureExam(roomId)
  db.prepare(`
    INSERT INTO exam_proctor_events (room_id, user_id, username, event_type, details)
    VALUES (?, ?, ?, ?, ?)
  `).run(roomId, userId || null, username, eventType, details)
}

export function getExamDashboardData(roomId) {
  const db = getDb()
  const submissions = db.prepare(`
    SELECT s.*, q.title as question_title, q.type as question_type,
           strftime('%Y-%m-%dT%H:%M:%SZ', s.submitted_at) as submitted_at_iso
    FROM exam_submissions s
    JOIN exam_questions q ON s.question_id = q.id
    WHERE s.room_id = ?
    ORDER BY s.submitted_at DESC
  `).all(roomId).map(s => ({
    ...s,
    submitted_at: s.submitted_at_iso,
    testResults: safeParseJson(s.test_results, []),
  }))

  const proctorEvents = db.prepare(`
    SELECT id, username, event_type, details, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at
    FROM exam_proctor_events
    WHERE room_id = ?
    ORDER BY id DESC
    LIMIT 200
  `).all(roomId)

  const participants = db.prepare(`
    SELECT username, role, strftime('%Y-%m-%dT%H:%M:%SZ', last_joined) as last_joined
    FROM room_participants
    WHERE room_id = ?
  `).all(roomId)

  return { submissions, proctorEvents, participants }
}

export function gradeExamSubmissionManual(roomId, submissionId, score) {
  const db = getDb()
  const sub = db.prepare('SELECT * FROM exam_submissions WHERE id = ? AND room_id = ?').get(submissionId, roomId)
  if (!sub) return null
  const clamped = Math.max(0, Math.min(sub.max_score || 100, parseInt(score, 10) || 0))
  db.prepare('UPDATE exam_submissions SET score = ? WHERE id = ? AND room_id = ?').run(clamped, submissionId, roomId)
  return db.prepare('SELECT * FROM exam_submissions WHERE id = ?').get(submissionId)
}

export function exportExamCsv(roomId) {
  const dash = getExamDashboardData(roomId)
  const proctorCounts = new Map()
  dash.proctorEvents.forEach(ev => {
    proctorCounts.set(ev.username, (proctorCounts.get(ev.username) || 0) + 1)
  })

  const csvCell = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`
  const lines = [['Candidate', 'Question', 'Type', 'Score', 'Max Score', 'Tests Passed', 'Total Tests', 'Proctor Alerts', 'Submitted At'].map(csvCell).join(',')]
  for (const s of dash.submissions) {
    lines.push([
      s.username,
      s.question_title,
      s.question_type,
      s.score,
      s.max_score,
      s.passed_tests,
      s.total_tests,
      proctorCounts.get(s.username) || 0,
      s.submitted_at,
    ].map(csvCell).join(','))
  }
  return lines.join('\n')
}

function safeParseJson(str, fallback) {
  try { return JSON.parse(str) } catch { return fallback }
}

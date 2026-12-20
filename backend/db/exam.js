import { getDb } from './index.js'
import { v4 as uuidv4 } from 'uuid'

export function clampDecimalScore(rawScore, maxScore = 100) {
  const n = Number(rawScore)
  const max = Number(maxScore) || 100
  if (!Number.isFinite(n)) return 0
  const clamped = Math.max(0, Math.min(max, n))
  return Math.round(clamped * 100) / 100
}

export function getEffectiveAttemptLimit(exam, questionType = 'coding') {
  if (exam?.attempt_limit != null && Number.isInteger(exam.attempt_limit) && exam.attempt_limit >= 1) {
    return exam.attempt_limit
  }
  return questionType === 'mcq' ? 1 : 3
}

export function getQuestionAttemptCount(roomId, questionId, userId) {
  const db = getDb()
  return db.prepare(`
    SELECT COUNT(*) as c FROM exam_submissions
    WHERE room_id = ? AND question_id = ? AND user_id = ?
  `).get(roomId, questionId, userId)?.c || 0
}

export function formatStudentExamSubmission(submissionRow, { questionType = 'coding', resultsReleased = false, isHost = false } = {}) {
  const rawResults = Array.isArray(submissionRow.testResults)
    ? submissionRow.testResults
    : safeParseJson(submissionRow.test_results, [])
  const hasHidden = rawResults.some(tr => tr?.isHidden)
  const hidePending = !isHost && !resultsReleased && (questionType === 'mcq' || hasHidden)

  if (hidePending) {
    return {
      ...submissionRow,
      score: null,
      passed_tests: null,
      total_tests: null,
      resultsPending: true,
      testResults: questionType === 'mcq'
        ? []
        : rawResults.map(tr =>
            tr?.isHidden
              ? { id: tr.id, passed: null, isHidden: true, input: '[Hidden]', expectedOutput: '[Hidden]', actualOutput: '[Pending]', stderr: '', executionTime: 0 }
              : tr
          ),
    }
  }

  return {
    ...submissionRow,
    resultsPending: false,
    testResults: rawResults.map(tr =>
      (!isHost && tr?.isHidden)
        ? { id: tr.id, passed: !!tr.passed, isHidden: true, input: '[Hidden]', expectedOutput: '[Hidden]', actualOutput: tr.passed ? '[Passed]' : '[Mismatch]', stderr: tr.stderr ? 'Runtime error' : '', executionTime: tr.executionTime || 0 }
        : tr
    ),
  }
}

export function ensureExam(roomId) {
  const db = getDb()
  let exam = db.prepare('SELECT * FROM exams WHERE room_id = ?').get(roomId)
  if (!exam) {
    db.prepare('INSERT OR IGNORE INTO exams (room_id) VALUES (?)').run(roomId)
    exam = db.prepare('SELECT * FROM exams WHERE room_id = ?').get(roomId)
  }
  return exam
}

export function getExamRemainingMs(exam) {
  if (!exam) return 0
  let remainingMs = (exam.duration_minutes || 30) * 60 * 1000
  if (exam.status === 'active' && exam.started_at) {
    const baseMs = exam.paused_remaining_ms != null ? exam.paused_remaining_ms : remainingMs
    remainingMs = Math.max(0, baseMs - (Date.now() - exam.started_at))
  } else if (exam.status === 'paused' && exam.paused_remaining_ms != null) {
    remainingMs = Math.max(0, exam.paused_remaining_ms)
  } else if (exam.status === 'ended') {
    remainingMs = 0
  }
  return remainingMs
}

export function isExamOpenForSubmission(roomId) {
  const exam = ensureExam(roomId)
  const remainingMs = getExamRemainingMs(exam)
  if (exam.status !== 'active') {
    return { open: false, reason: exam.status === 'draft' ? 'Exam has not started yet' : `Exam is ${exam.status}`, exam, remainingMs }
  }
  if (!exam.started_at || remainingMs <= 0) {
    return { open: false, reason: 'Exam time has expired; submissions are closed', exam, remainingMs: 0 }
  }
  return { open: true, exam, remainingMs }
}

export function getExamState(roomId, userId = null, isHost = false) {
  const db = getDb()
  const exam = ensureExam(roomId)
  const rawQuestions = db.prepare('SELECT * FROM exam_questions WHERE room_id = ? ORDER BY order_index ASC, created_at ASC').all(roomId)
  const qTypeById = new Map(rawQuestions.map(q => [q.id, q.type]))

  const canSeeQuestions = isHost || exam.status === 'active' || !!exam.results_released
  const questions = canSeeQuestions ? rawQuestions.map(q => {
    let testCases = []
    let options = []
    try { testCases = JSON.parse(q.test_cases || '[]') } catch {}
    try { options = JSON.parse(q.options || '[]') } catch {}

    // Never send hidden test cases to non-hosts (even after results release)
    const sanitizedTests = isHost
      ? testCases
      : testCases.map(tc => tc.isHidden
          ? { id: tc.id, isHidden: true, input: '[Hidden]', expectedOutput: '[Hidden]' }
          : tc)

    const revealMcqAnswers = isHost || !!exam.results_released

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
      correctOption: revealMcqAnswers ? q.correct_option : undefined,
      points: q.points,
    }
  }) : []

  const remainingMs = getExamRemainingMs(exam)

  const rawSubs = userId ? db.prepare(`
    SELECT id, question_id, user_id, answer_code, language, selected_option, score, max_score,
           passed_tests, total_tests, test_results, attempt_number, is_admin_override,
           strftime('%Y-%m-%dT%H:%M:%SZ', submitted_at) as submitted_at
    FROM exam_submissions
    WHERE room_id = ? AND user_id = ?
    ORDER BY attempt_number DESC, submitted_at DESC
  `).all(roomId, userId) : []

  const mySubmissions = rawSubs.map(s => formatStudentExamSubmission(s, {
    questionType: qTypeById.get(s.question_id) || 'coding',
    resultsReleased: !!exam.results_released,
    isHost,
  }))

  const myDrafts = userId ? db.prepare(`
    SELECT question_id, code, language, strftime('%Y-%m-%dT%H:%M:%SZ', updated_at) as updated_at
    FROM exam_drafts
    WHERE room_id = ? AND user_id = ?
  `).all(roomId, userId) : []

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
      attemptLimit: exam.attempt_limit ?? null,
      codingAttemptLimit: getEffectiveAttemptLimit(exam, 'coding'),
      mcqAttemptLimit: getEffectiveAttemptLimit(exam, 'mcq'),
    },
    questions,
    mySubmissions,
    myDrafts,
    myProctorCount,
  }
}

export function configureExam(roomId, data) {
  const db = getDb()
  const existing = ensureExam(roomId)

  let nextDuration = existing.duration_minutes || 30
  let nextPausedRemaining = existing.paused_remaining_ms
  if (data.durationMinutes != null) {
    nextDuration = Math.max(1, Math.min(300, parseInt(data.durationMinutes, 10) || 30))
    if (nextDuration !== existing.duration_minutes && (existing.status === 'active' || existing.status === 'paused')) {
      const oldFullMs = (existing.duration_minutes || 30) * 60 * 1000
      const newFullMs = nextDuration * 60 * 1000
      const deltaMs = newFullMs - oldFullMs
      const baseMs = existing.paused_remaining_ms != null ? existing.paused_remaining_ms : oldFullMs
      nextPausedRemaining = Math.max(0, Math.min(newFullMs, baseMs + deltaMs))
    }
  }

  let nextAttemptLimit = existing.attempt_limit
  if (data.attemptLimit !== undefined) {
    if (data.attemptLimit === null || data.attemptLimit === '') {
      nextAttemptLimit = null
    } else {
      const parsed = Number(data.attemptLimit)
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
        throw new Error('Attempt limit must be an integer between 1 and 50')
      }
      nextAttemptLimit = parsed
    }
  }

  db.prepare(`
    UPDATE exams
    SET title = COALESCE(?, title),
        description = COALESCE(?, description),
        duration_minutes = ?,
        paused_remaining_ms = ?,
        strict_proctoring = COALESCE(?, strict_proctoring),
        attempt_limit = ?
    WHERE room_id = ?
  `).run(
    data.title ?? null,
    data.description ?? null,
    nextDuration,
    nextPausedRemaining,
    data.strictProctoring != null ? (data.strictProctoring ? 1 : 0) : null,
    nextAttemptLimit,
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
  const qType = q.type || 'coding'
  const pts = q.points === undefined ? 10 : Number(q.points)
  if (!Number.isInteger(pts) || pts < 1 || pts > 1000) {
    throw new Error('Question points must be an integer >= 1')
  }

  const opts = Array.isArray(q.options) ? q.options : []
  let safeCorrectOption = 0
  if (qType === 'mcq') {
    const corr = q.correctOption ?? 0
    if (opts.length < 2 || !Number.isInteger(corr) || corr < 0 || corr >= opts.length) {
      throw new Error('MCQ must have at least 2 options and correctOption < options.length')
    }
    safeCorrectOption = corr
  } else {
    safeCorrectOption = Number.isInteger(q.correctOption) ? q.correctOption : 0
  }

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
    qType,
    q.title || 'Untitled Question',
    q.prompt || '',
    q.language || 'javascript',
    q.starterCode || '',
    JSON.stringify(q.testCases || []),
    JSON.stringify(opts),
    safeCorrectOption,
    pts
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

export function saveExamDraft({ roomId, questionId, userId, username, code, language }) {
  const db = getDb()
  db.prepare(`
    INSERT INTO exam_drafts (room_id, question_id, user_id, username, code, language, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(room_id, question_id, user_id) DO UPDATE SET
      username = excluded.username,
      code = excluded.code,
      language = excluded.language,
      updated_at = CURRENT_TIMESTAMP
  `).run(roomId, questionId, userId, username || '', String(code || '').slice(0, 50_000), language || 'javascript')
}

export function getExamDraft({ roomId, questionId, userId }) {
  const db = getDb()
  return db.prepare(`
    SELECT room_id, question_id, user_id, username, code, language,
           strftime('%Y-%m-%dT%H:%M:%SZ', updated_at) as updated_at
    FROM exam_drafts
    WHERE room_id = ? AND question_id = ? AND user_id = ?
  `).get(roomId, questionId, userId)
}

export function saveExamSubmission(sub) {
  const db = getDb()
  const prevMax = db.prepare(`
    SELECT COALESCE(MAX(attempt_number), 0) as m
    FROM exam_submissions
    WHERE room_id = ? AND question_id = ? AND user_id = ?
  `).get(sub.roomId, sub.questionId, sub.userId)?.m || 0
  const attemptNumber = prevMax + 1

  // Every submission is inserted as a brand-new row; existing & admin-overridden rows are never overwritten
  db.prepare(`
    INSERT INTO exam_submissions (
      id, room_id, question_id, user_id, username, answer_code, language, selected_option,
      score, max_score, passed_tests, total_tests, test_results, attempt_number, is_admin_override, submitted_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, CURRENT_TIMESTAMP)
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
    JSON.stringify(sub.testResults || []),
    attemptNumber
  )

  return { attemptNumber }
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
    ORDER BY s.is_admin_override DESC, s.attempt_number DESC, s.submitted_at DESC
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
    SELECT user_id, username, role, strftime('%Y-%m-%dT%H:%M:%SZ', last_joined) as last_joined
    FROM room_participants
    WHERE room_id = ?
  `).all(roomId)

  const drafts = db.prepare(`
    SELECT d.question_id, q.title as question_title, d.user_id, d.username, d.code, d.language,
           strftime('%Y-%m-%dT%H:%M:%SZ', d.updated_at) as updated_at
    FROM exam_drafts d
    JOIN exam_questions q ON d.question_id = q.id
    WHERE d.room_id = ?
    ORDER BY d.updated_at DESC
  `).all(roomId)

  return { submissions, proctorEvents, participants, drafts }
}

export function gradeExamSubmissionManual(roomId, submissionId, score) {
  const db = getDb()
  const sub = db.prepare('SELECT * FROM exam_submissions WHERE id = ? AND room_id = ?').get(submissionId, roomId)
  if (!sub) return null
  const clamped = clampDecimalScore(score, sub.max_score || 100)
  db.prepare('UPDATE exam_submissions SET score = ?, is_admin_override = 1 WHERE id = ? AND room_id = ?').run(clamped, submissionId, roomId)
  return db.prepare('SELECT * FROM exam_submissions WHERE id = ?').get(submissionId)
}

export function exportExamCsv(roomId) {
  const dash = getExamDashboardData(roomId)
  const proctorCounts = new Map()
  dash.proctorEvents.forEach(ev => {
    proctorCounts.set(ev.username, (proctorCounts.get(ev.username) || 0) + 1)
  })

  const csvCell = (val) => {
    const s = String(val ?? '')
    const sanitized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
    return `"${sanitized.replace(/"/g, '""')}"`
  }
  const lines = [['Candidate', 'Question', 'Type', 'Attempt', 'Score', 'Max Score', 'Tests Passed', 'Total Tests', 'Activity Signals', 'Submitted At'].map(csvCell).join(',')]
  for (const s of dash.submissions) {
    lines.push([
      s.username,
      s.question_title,
      s.question_type,
      s.attempt_number || 1,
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

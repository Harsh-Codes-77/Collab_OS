import { getDb } from './index.js'

export function sanitizeInterviewPrompt(prompt, includePrivate = false) {
  if (!prompt || includePrivate) return prompt
  const safeTests = Array.isArray(prompt.testCases)
    ? prompt.testCases.map(tc => tc?.isHidden
        ? { id: tc.id, isHidden: true, input: '[Hidden]', expectedOutput: '[Hidden]' }
        : tc)
    : []
  return { ...prompt, testCases: safeTests }
}

export function getInterviewState(roomId, includePrivate = false) {
  const db = getDb()
  let row = db.prepare('SELECT * FROM interview_evaluations WHERE room_id = ?').get(roomId)
  if (!row) {
    db.prepare('INSERT OR IGNORE INTO interview_evaluations (room_id) VALUES (?)').run(roomId)
    row = db.prepare('SELECT * FROM interview_evaluations WHERE room_id = ?').get(roomId)
  }

  let activePrompt = null
  if (row.active_prompt_json) {
    try { activePrompt = JSON.parse(row.active_prompt_json) } catch {}
  }

  // Compute live timer remaining
  let remaining = row.timer_remaining ?? row.timer_duration ?? 2700
  if (row.timer_running && row.timer_started_at) {
    const elapsedSec = Math.floor((Date.now() - row.timer_started_at) / 1000)
    remaining = Math.max(0, remaining - elapsedSec)
  }

  const publicState = {
    roomId,
    activePrompt: sanitizeInterviewPrompt(activePrompt, includePrivate),
    timerDuration: row.timer_duration ?? 2700,
    timerRemaining: remaining,
    timerRunning: !!row.timer_running,
  }

  if (!includePrivate) return publicState

  return {
    ...publicState,
    evaluation: {
      candidateName: row.candidate_name || '',
      problemSolving: row.problem_solving || 0,
      codeQuality: row.code_quality || 0,
      communication: row.communication || 0,
      edgeCases: row.edge_cases || 0,
      recommendation: row.recommendation || 'pending',
      notes: row.notes || '',
    },
  }
}

export function updateInterviewEvaluation(roomId, data) {
  const db = getDb()
  getInterviewState(roomId, false) // ensure row exists
  db.prepare(`
    UPDATE interview_evaluations
    SET candidate_name = COALESCE(?, candidate_name),
        problem_solving = COALESCE(?, problem_solving),
        code_quality = COALESCE(?, code_quality),
        communication = COALESCE(?, communication),
        edge_cases = COALESCE(?, edge_cases),
        recommendation = COALESCE(?, recommendation),
        notes = COALESCE(?, notes),
        updated_at = CURRENT_TIMESTAMP
    WHERE room_id = ?
  `).run(
    data.candidateName ?? null,
    data.problemSolving ?? null,
    data.codeQuality ?? null,
    data.communication ?? null,
    data.edgeCases ?? null,
    data.recommendation ?? null,
    data.notes ?? null,
    roomId
  )
  return getInterviewState(roomId, true)
}

export function setInterviewPrompt(roomId, promptObj) {
  const db = getDb()
  getInterviewState(roomId, false)
  db.prepare(`
    UPDATE interview_evaluations
    SET active_prompt_id = ?, active_prompt_json = ?, updated_at = CURRENT_TIMESTAMP
    WHERE room_id = ?
  `).run(promptObj?.id || null, promptObj ? JSON.stringify(promptObj) : null, roomId)
  return getInterviewState(roomId, false)
}

export function updateInterviewTimer(roomId, action, durationSec) {
  const db = getDb()
  const current = getInterviewState(roomId, false)
  let remaining = current.timerRemaining
  let running = current.timerRunning ? 1 : 0
  let startedAt = running ? Date.now() : null
  let duration = durationSec != null ? Math.max(60, parseInt(durationSec, 10) || 2700) : current.timerDuration

  if (action === 'start') {
    if (remaining <= 0) remaining = duration
    running = 1
    startedAt = Date.now()
  } else if (action === 'pause') {
    running = 0
    startedAt = null
  } else if (action === 'reset') {
    remaining = duration
    running = 0
    startedAt = null
  } else if (action === 'set-duration') {
    remaining = duration
    running = 0
    startedAt = null
  }

  db.prepare(`
    UPDATE interview_evaluations
    SET timer_duration = ?, timer_remaining = ?, timer_running = ?, timer_started_at = ?, updated_at = CURRENT_TIMESTAMP
    WHERE room_id = ?
  `).run(duration, remaining, running, startedAt, roomId)

  return getInterviewState(roomId, false)
}

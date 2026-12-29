import { v4 as uuidv4 } from 'uuid'
import { getDb } from './index.js'

const DEFAULT_HOURLY_LIMIT = 20
const DEFAULT_DAILY_LIMIT = 100
const DEFAULT_DAILY_TOKEN_CAP = 500_000
const DEFAULT_USER_DAILY_TOKENS = 200_000
const DEFAULT_ROOM_DAILY_TOKENS = 500_000

function parsePositiveIntEnv(name, fallback) {
  const raw = Number(process.env[name])
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback
}

function evaluateLimitsTx(db, userId, roomId = null) {
  const hourlyMax = parsePositiveIntEnv('AI_HOURLY_LIMIT', DEFAULT_HOURLY_LIMIT)
  const dailyMax = parsePositiveIntEnv('AI_DAILY_LIMIT', DEFAULT_DAILY_LIMIT)
  const dailyTokenCap = parsePositiveIntEnv('AI_DAILY_TOKEN_CAP', DEFAULT_DAILY_TOKEN_CAP)
  const userDailyTokenCap = parsePositiveIntEnv('AI_USER_DAILY_TOKENS', DEFAULT_USER_DAILY_TOKENS)
  const roomDailyTokenCap = parsePositiveIntEnv('AI_ROOM_DAILY_TOKENS', DEFAULT_ROOM_DAILY_TOKENS)

  const hourly = db.prepare(`
    SELECT COUNT(*) as cnt,
           MIN(strftime('%s', created_at)) as oldest_epoch
    FROM ai_usage
    WHERE user_id = ? AND created_at >= datetime('now', '-1 hour')
  `).get(userId)

  if ((hourly?.cnt || 0) >= hourlyMax) {
    const nowEpoch = Math.floor(Date.now() / 1000)
    const oldest = hourly?.oldest_epoch ? Number(hourly.oldest_epoch) : nowEpoch
    const retryAfterSeconds = Math.max(1, (oldest + 3600) - nowEpoch)
    return {
      allowed: false,
      retryAfterSeconds,
      reason: `Hourly AI question limit reached (${hourlyMax}/hour). Try again in ${retryAfterSeconds}s.`,
    }
  }

  const daily = db.prepare(`
    SELECT COUNT(*) as cnt,
           MIN(strftime('%s', created_at)) as oldest_epoch
    FROM ai_usage
    WHERE user_id = ? AND created_at >= datetime('now', '-24 hours')
  `).get(userId)

  if ((daily?.cnt || 0) >= dailyMax) {
    const nowEpoch = Math.floor(Date.now() / 1000)
    const oldest = daily?.oldest_epoch ? Number(daily.oldest_epoch) : nowEpoch
    const retryAfterSeconds = Math.max(1, (oldest + 86400) - nowEpoch)
    return {
      allowed: false,
      retryAfterSeconds,
      reason: `Daily AI question limit reached (${dailyMax}/day). Try again in ${retryAfterSeconds}s.`,
    }
  }

  const userTokens = db.prepare(`
    SELECT COALESCE(SUM(tokens_in + tokens_out), 0) as total_tokens,
           MIN(strftime('%s', created_at)) as oldest_epoch
    FROM ai_usage
    WHERE user_id = ? AND created_at >= datetime('now', '-24 hours')
  `).get(userId)

  if ((userTokens?.total_tokens || 0) >= userDailyTokenCap) {
    const nowEpoch = Math.floor(Date.now() / 1000)
    const oldest = userTokens?.oldest_epoch ? Number(userTokens.oldest_epoch) : nowEpoch
    const retryAfterSeconds = Math.max(60, (oldest + 86400) - nowEpoch)
    return {
      allowed: false,
      retryAfterSeconds,
      reason: `Your daily AI token limit (${userDailyTokenCap}) was reached. Try again in ${retryAfterSeconds}s.`,
    }
  }

  if (roomId) {
    const roomTokens = db.prepare(`
      SELECT COALESCE(SUM(tokens_in + tokens_out), 0) as total_tokens,
             MIN(strftime('%s', created_at)) as oldest_epoch
      FROM ai_usage
      WHERE room_id = ? AND created_at >= datetime('now', '-24 hours')
    `).get(roomId)

    if ((roomTokens?.total_tokens || 0) >= roomDailyTokenCap) {
      const nowEpoch = Math.floor(Date.now() / 1000)
      const oldest = roomTokens?.oldest_epoch ? Number(roomTokens.oldest_epoch) : nowEpoch
      const retryAfterSeconds = Math.max(60, (oldest + 86400) - nowEpoch)
      return {
        allowed: false,
        retryAfterSeconds,
        reason: `This room's daily AI token limit (${roomDailyTokenCap}) was reached. Try again in ${retryAfterSeconds}s.`,
      }
    }
  }

  const globalTokens = db.prepare(`
    SELECT COALESCE(SUM(tokens_in + tokens_out), 0) as total_tokens,
           MIN(strftime('%s', created_at)) as oldest_epoch
    FROM ai_usage
    WHERE created_at >= datetime('now', '-24 hours')
  `).get()

  if ((globalTokens?.total_tokens || 0) >= dailyTokenCap) {
    const nowEpoch = Math.floor(Date.now() / 1000)
    const oldest = globalTokens?.oldest_epoch ? Number(globalTokens.oldest_epoch) : nowEpoch
    const retryAfterSeconds = Math.max(60, (oldest + 86400) - nowEpoch)
    return {
      allowed: false,
      retryAfterSeconds,
      reason: `Daily AI token budget reached. Try again in ${retryAfterSeconds}s.`,
    }
  }

  return { allowed: true }
}

/**
 * Check per-user hourly/daily question limits and user/room/global daily token budgets.
 */
export function checkAiLimits(userId, roomId = null) {
  return evaluateLimitsTx(getDb(), userId, roomId)
}

/**
 * Atomically check AI limits (including in-flight reserved rows) and reserve a slot in one transaction.
 */
export function reserveAiUsage({ userId, roomId, estimatedTokensIn = 0, reservedTokensOut = 1024 }) {
  const db = getDb()
  const runReserve = db.transaction(() => {
    const check = evaluateLimitsTx(db, userId, roomId)
    if (!check.allowed) return check
    const reservationId = uuidv4()
    db.prepare(`
      INSERT INTO ai_usage (id, user_id, room_id, tokens_in, tokens_out, status)
      VALUES (?, ?, ?, ?, ?, 'reserved')
    `).run(
      reservationId,
      String(userId),
      String(roomId),
      Math.max(0, Math.floor(estimatedTokensIn)),
      Math.max(0, Math.floor(reservedTokensOut))
    )
    return { allowed: true, reservationId }
  })
  return runReserve.immediate()
}

/**
 * Finalize a reserved ai_usage row with actual tokens and terminal status (never delete it).
 */
export function finalizeAiUsage({ reservationId, status = 'completed', tokensIn = 0, tokensOut = 0 }) {
  if (!reservationId) return false
  const safeStatus = ['completed', 'cancelled', 'error'].includes(status) ? status : 'completed'
  const db = getDb()
  const info = db.prepare(`
    UPDATE ai_usage
    SET status = ?, tokens_in = ?, tokens_out = ?
    WHERE id = ?
  `).run(safeStatus, Math.max(0, Math.floor(tokensIn)), Math.max(0, Math.floor(tokensOut)), String(reservationId))
  return info.changes > 0
}

/**
 * Mark stale in-flight 'reserved' ai_usage rows (e.g. from a crash/restart) as 'error'
 * while preserving their estimated tokens so budgets stay accurate.
 */
export function cleanupStaleAiReservations(maxAgeMinutes = 2) {
  const db = getDb()
  const mins = Math.max(1, Math.floor(Number(maxAgeMinutes) || 2))
  const cutoff = `-${mins} minutes`
  const info = db.prepare(`
    UPDATE ai_usage
    SET status = 'error'
    WHERE status = 'reserved'
      AND created_at <= datetime('now', ?)
  `).run(cutoff)
  return info.changes || 0
}

/**
 * Record AI token usage directly when no prior reservation exists.
 */
export function recordAiUsage({ userId, roomId, tokensIn = 0, tokensOut = 0, status = 'completed' }) {
  const db = getDb()
  const id = uuidv4()
  db.prepare(`
    INSERT INTO ai_usage (id, user_id, room_id, tokens_in, tokens_out, status)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, String(userId), String(roomId), Math.max(0, Math.floor(tokensIn)), Math.max(0, Math.floor(tokensOut)), status)
  return id
}

/**
 * Record an AI question + topic gap classification for Teacher Insights (deduped 1/user/room/min, auto-purged after 90 days).
 */
export function recordAiQuestionLog({
  userId,
  roomId,
  username = '',
  mode = 'coding',
  question = '',
  answerPreview = '',
  notCovered = false,
  sourceIds = [],
  modelUsed = '',
  fallbackUsed = false,
  tokensIn = 0,
  tokensOut = 0,
}) {
  const cleanQuestion = String(question || '').trim().slice(0, 2000)
  if (!cleanQuestion || !userId || !roomId) return null
  const db = getDb()
  const recentDup = db.prepare(`
    SELECT 1 FROM ai_question_logs
    WHERE user_id = ? AND room_id = ? AND LOWER(TRIM(question)) = LOWER(TRIM(?))
      AND created_at >= datetime('now', '-1 minute')
    LIMIT 1
  `).get(String(userId), String(roomId), cleanQuestion)
  if (recentDup) return null

  const id = uuidv4()
  db.prepare(`
    INSERT INTO ai_question_logs (
      id, room_id, user_id, username, mode, question, answer_preview,
      not_covered, source_ids_json, model_used, fallback_used, tokens_in, tokens_out
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    String(roomId),
    String(userId),
    String(username || '').slice(0, 100),
    mode === 'class' ? 'class' : 'coding',
    cleanQuestion,
    String(answerPreview || '').slice(0, 500),
    notCovered ? 1 : 0,
    JSON.stringify(Array.isArray(sourceIds) ? sourceIds.slice(0, 20) : []),
    String(modelUsed || '').slice(0, 200),
    fallbackUsed ? 1 : 0,
    Math.max(0, Math.floor(tokensIn)),
    Math.max(0, Math.floor(tokensOut))
  )
  return id
}

/**
 * Aggregate Teacher AI Insights without student names on questions by default.
 */
export function getTeacherAiInsights(ownerUserId) {
  const db = getDb()
  const topQuestions = db.prepare(`
    SELECT MIN(l.question) as question,
           l.room_id as roomId,
           COALESCE(r.name, l.room_id) as roomName,
           COUNT(*) as count,
           MAX(l.not_covered) as hasGap,
           MAX(COALESCE(l.model_used, '')) as lastModelUsed,
           MAX(COALESCE(l.fallback_used, 0)) as fallbackUsed,
           MAX(strftime('%Y-%m-%dT%H:%M:%SZ', l.created_at)) as lastAskedAt
    FROM ai_question_logs l
    JOIN rooms r ON r.id = l.room_id
    WHERE r.owner_user_id = ?
      AND r.deleted_at IS NULL
      AND l.created_at >= datetime('now', '-7 days')
    GROUP BY l.room_id, LOWER(TRIM(l.question))
    ORDER BY count DESC, lastAskedAt DESC
    LIMIT 20
  `).all(ownerUserId).map((row) => ({
    question: row.question,
    roomId: row.roomId,
    roomName: row.roomName,
    count: Number(row.count || 0),
    hasGap: !!row.hasGap,
    modelUsed: row.lastModelUsed || '',
    fallbackUsed: !!row.fallbackUsed,
    lastAskedAt: row.lastAskedAt,
  }))

  const topicGaps = db.prepare(`
    SELECT MIN(l.question) as question,
           l.room_id as roomId,
           COALESCE(r.name, l.room_id) as roomName,
           COUNT(*) as count,
           MAX(strftime('%Y-%m-%dT%H:%M:%SZ', l.created_at)) as lastAskedAt
    FROM ai_question_logs l
    JOIN rooms r ON r.id = l.room_id
    WHERE r.owner_user_id = ?
      AND r.deleted_at IS NULL
      AND l.not_covered = 1
      AND l.created_at >= datetime('now', '-30 days')
    GROUP BY l.room_id, LOWER(TRIM(l.question))
    ORDER BY count DESC, lastAskedAt DESC
    LIMIT 20
  `).all(ownerUserId).map((row) => ({
    question: row.question,
    roomId: row.roomId,
    roomName: row.roomName,
    count: Number(row.count || 0),
    lastAskedAt: row.lastAskedAt,
  }))

  const studentUsage = db.prepare(`
    SELECT l.user_id as userId,
           COALESCE(u.username, l.username, 'Student') as username,
           COUNT(*) as questionCount,
           SUM(CASE WHEN l.mode = 'class' THEN 1 ELSE 0 END) as classQuestions,
           SUM(CASE WHEN l.mode = 'coding' THEN 1 ELSE 0 END) as codingQuestions,
           COALESCE(SUM(l.tokens_in + l.tokens_out), 0) as tokensTotal,
           MAX(strftime('%Y-%m-%dT%H:%M:%SZ', l.created_at)) as lastAskedAt
    FROM ai_question_logs l
    JOIN rooms r ON r.id = l.room_id
    LEFT JOIN users u ON u.id = l.user_id
    WHERE r.owner_user_id = ?
      AND r.deleted_at IS NULL
      AND l.user_id != r.owner_user_id
      AND COALESCE(u.role, 'student') = 'student'
    GROUP BY l.user_id
    ORDER BY questionCount DESC, lastAskedAt DESC
    LIMIT 100
  `).all(ownerUserId).map((row, idx) => ({
    userId: `student-${idx + 1}`,
    username: `Student ${idx + 1}`,
    questionCount: Number(row.questionCount || 0),
    classQuestions: Number(row.classQuestions || 0),
    codingQuestions: Number(row.codingQuestions || 0),
    tokensTotal: Number(row.tokensTotal || 0),
    lastAskedAt: row.lastAskedAt,
  }))

  return { topQuestions, topicGaps, studentUsage, retentionDays: 90 }
}

/**
 * Reveal student ask breakdown ONLY when the teacher opens question detail.
 */
export function getTeacherAiQuestionDetail({ ownerUserId, isAdmin = false, roomId = null, question }) {
  const db = getDb()
  if (roomId && !isAdmin) {
    const room = db.prepare('SELECT id, owner_user_id FROM rooms WHERE id = ? AND deleted_at IS NULL').get(roomId)
    if (!room || room.owner_user_id !== ownerUserId) {
      return { forbidden: true, entries: [] }
    }
  }

  const normalized = String(question || '').trim().toLowerCase()
  const params = [normalized]
  let filterSql = 'LOWER(TRIM(l.question)) = ? AND r.deleted_at IS NULL'
  if (!isAdmin) {
    filterSql += ' AND r.owner_user_id = ?'
    params.push(ownerUserId)
  }
  if (roomId) {
    filterSql += ' AND l.room_id = ?'
    params.push(roomId)
  }

  const entries = db.prepare(`
    SELECT l.id, l.room_id as roomId, COALESCE(r.name, l.room_id) as roomName,
           COALESCE(u.username, l.username, 'User') as username,
           l.mode, l.not_covered as notCovered, l.answer_preview as answerPreview,
           COALESCE(l.model_used, '') as modelUsed,
           COALESCE(l.fallback_used, 0) as fallbackUsed,
           strftime('%Y-%m-%dT%H:%M:%SZ', l.created_at) as createdAt
    FROM ai_question_logs l
    JOIN rooms r ON r.id = l.room_id
    LEFT JOIN users u ON u.id = l.user_id
    WHERE ${filterSql}
    ORDER BY l.created_at DESC
    LIMIT 50
  `).all(...params).map((row) => ({ ...row, notCovered: !!row.notCovered, fallbackUsed: !!row.fallbackUsed }))

  return { forbidden: false, entries }
}

/**
 * Delete stored AI question logs for rooms owned by the teacher (or a specific room).
 */
export function deleteTeacherAiHistory({ ownerUserId, isAdmin = false, roomId = null }) {
  const db = getDb()
  if (roomId) {
    const room = db.prepare('SELECT id, owner_user_id FROM rooms WHERE id = ? AND deleted_at IS NULL').get(roomId)
    if (!room || (!isAdmin && room.owner_user_id !== ownerUserId)) {
      return { forbidden: true, deleted: 0 }
    }
    const info = db.prepare('DELETE FROM ai_question_logs WHERE room_id = ?').run(roomId)
    return { forbidden: false, deleted: info.changes }
  }

  const info = db.prepare(`
    DELETE FROM ai_question_logs
    WHERE room_id IN (SELECT id FROM rooms WHERE owner_user_id = ?)
  `).run(ownerUserId)
  return { forbidden: false, deleted: info.changes }
}

/**
 * Delete stored AI question history for a specific user (self-service).
 * Preserves anonymized/24h rate counters while wiping question logs and old usage rows.
 */
export function deleteStudentAiHistory(userId) {
  if (!userId) return { deletedQuestions: 0, deletedUsage: 0 }
  const db = getDb()
  return db.transaction(() => {
    const qInfo = db.prepare('DELETE FROM ai_question_logs WHERE user_id = ?').run(userId)
    const uInfo = db.prepare("DELETE FROM ai_usage WHERE user_id = ? AND created_at < datetime('now', '-24 hours')").run(userId)
    return {
      deletedQuestions: qInfo.changes || 0,
      deletedUsage: uInfo.changes || 0,
    }
  })()
}

/**
 * Automatic 90-day retention purge: folds old ai_usage rows into ai_usage_daily
 * totals, then deletes expired rows from ai_question_logs and ai_usage.
 */
export function purgeOldAiHistory(days = 90) {
  const db = getDb()
  const safeDays = Math.max(1, Math.floor(Number(days) || 90))
  const modifier = `-${safeDays} days`
  return db.transaction(() => {
    db.prepare(`
      INSERT INTO ai_usage_daily (day, room_id, total_requests, tokens_in, tokens_out)
      SELECT strftime('%Y-%m-%d', created_at) as day,
             COALESCE(room_id, '') as room_id,
             COUNT(*) as total_requests,
             COALESCE(SUM(tokens_in), 0) as tokens_in,
             COALESCE(SUM(tokens_out), 0) as tokens_out
      FROM ai_usage
      WHERE created_at < datetime('now', ?)
      GROUP BY day, COALESCE(room_id, '')
      ON CONFLICT(day, room_id) DO UPDATE SET
        total_requests = ai_usage_daily.total_requests + excluded.total_requests,
        tokens_in = ai_usage_daily.tokens_in + excluded.tokens_in,
        tokens_out = ai_usage_daily.tokens_out + excluded.tokens_out
    `).run(modifier)

    const qInfo = db.prepare("DELETE FROM ai_question_logs WHERE created_at < datetime('now', ?)").run(modifier)
    const uInfo = db.prepare("DELETE FROM ai_usage WHERE created_at < datetime('now', ?)").run(modifier)
    return {
      deletedQuestions: qInfo.changes || 0,
      deletedUsage: uInfo.changes || 0,
      cleanedTables: ['ai_question_logs', 'ai_usage'],
    }
  })()
}

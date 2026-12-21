import { v4 as uuidv4 } from 'uuid'
import { getDb } from './index.js'

const DEFAULT_HOURLY_LIMIT = 20
const DEFAULT_DAILY_LIMIT = 100
const DEFAULT_DAILY_TOKEN_CAP = 500_000

/**
 * Check per-user hourly/daily question limits and global daily token budget.
 */
export function checkAiLimits(userId) {
  const db = getDb()
  const hourlyMax = Math.max(1, Number(process.env.AI_HOURLY_LIMIT) || DEFAULT_HOURLY_LIMIT)
  const dailyMax = Math.max(1, Number(process.env.AI_DAILY_LIMIT) || DEFAULT_DAILY_LIMIT)
  const rawTokenCap = Number(process.env.AI_DAILY_TOKEN_CAP)
  const dailyTokenCap = Number.isFinite(rawTokenCap) && rawTokenCap > 0
    ? Math.floor(rawTokenCap)
    : DEFAULT_DAILY_TOKEN_CAP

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
 * Record AI token usage for a completed (or cancelled partial) request.
 */
export function recordAiUsage({ userId, roomId, tokensIn = 0, tokensOut = 0 }) {
  const db = getDb()
  const id = uuidv4()
  db.prepare(`
    INSERT INTO ai_usage (id, user_id, room_id, tokens_in, tokens_out)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, String(userId), String(roomId), Math.max(0, Math.floor(tokensIn)), Math.max(0, Math.floor(tokensOut)))
  return id
}

/**
 * Record an AI question + topic gap classification for Teacher Insights (auto-purged after 90 days).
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
  tokensIn = 0,
  tokensOut = 0,
}) {
  const cleanQuestion = String(question || '').trim().slice(0, 2000)
  if (!cleanQuestion || !userId || !roomId) return null
  const db = getDb()
  const id = uuidv4()
  db.prepare(`
    INSERT INTO ai_question_logs (
      id, room_id, user_id, username, mode, question, answer_preview,
      not_covered, source_ids_json, tokens_in, tokens_out
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
  `).all(ownerUserId).map((row) => ({
    userId: row.userId,
    username: row.username,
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
           strftime('%Y-%m-%dT%H:%M:%SZ', l.created_at) as createdAt
    FROM ai_question_logs l
    JOIN rooms r ON r.id = l.room_id
    LEFT JOIN users u ON u.id = l.user_id
    WHERE ${filterSql}
    ORDER BY l.created_at DESC
    LIMIT 50
  `).all(...params).map((row) => ({ ...row, notCovered: !!row.notCovered }))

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
 * Automatic 90-day retention purge for AI question logs and usage records.
 */
export function purgeOldAiHistory(days = 90) {
  const db = getDb()
  const safeDays = Math.max(1, Math.floor(Number(days) || 90))
  const modifier = `-${safeDays} days`
  const qInfo = db.prepare('DELETE FROM ai_question_logs WHERE created_at < datetime(\'now\', ?)').run(modifier)
  const uInfo = db.prepare('DELETE FROM ai_usage WHERE created_at < datetime(\'now\', ?)').run(modifier)
  return {
    deletedQuestions: qInfo.changes || 0,
    deletedUsage: uInfo.changes || 0,
  }
}

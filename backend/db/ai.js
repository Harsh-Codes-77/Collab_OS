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

import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import bcrypt from 'bcrypt'
import jwt from 'jsonwebtoken'
import { v4 as uuidv4 } from 'uuid'
import { getDb, DB_PATH } from './index.js'
import { validateAiConfig } from '../ai/llm.js'

const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d'

let runtimeJwtSecret = null

function isPrivateOrLocalHost(hostname) {
  const h = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase()
  if (!h) return false
  if (h === 'localhost' || h === '::1') return true
  const ipv4 = h.startsWith('::ffff:') ? h.slice(7) : h
  const m = ipv4.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (m) {
    const [a, b, c, d] = m.slice(1).map(Number)
    if ([a, b, c, d].some((n) => n < 0 || n > 255)) return false
    if (a === 127 || a === 10) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 169 && b === 254) return true
    return false
  }
  if (h.includes(':') && (h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:'))) {
    return true
  }
  return false
}

export function validateProductionConfig() {
  const runnerUrl = (process.env.RUNNER_URL || '').trim()
  if (runnerUrl) {
    let parsed
    try {
      parsed = new URL(runnerUrl)
    } catch {
      throw new Error('FATAL: RUNNER_URL is not a valid URL.')
    }
    if (parsed.protocol === 'http:' && !isPrivateOrLocalHost(parsed.hostname)) {
      throw new Error('FATAL: Insecure RUNNER_URL: http:// is only allowed for localhost or private IPs. Use https:// otherwise.')
    }
  }

  if (process.env.NODE_ENV === 'production') {
    const jwtSecret = process.env.JWT_SECRET
    const adminPassword = process.env.ADMIN_PASSWORD
    const appBaseUrl = (process.env.APP_BASE_URL || '').trim()
    let parsedBase = null
    try {
      parsedBase = new URL(appBaseUrl)
    } catch {
      parsedBase = null
    }
    if (!jwtSecret || String(jwtSecret).length < 32) {
      throw new Error('FATAL: In production, JWT_SECRET must be set and at least 32 characters long.')
    }
    if (!adminPassword || !String(adminPassword).trim()) {
      throw new Error('FATAL: In production, ADMIN_PASSWORD must be set.')
    }
    if (!appBaseUrl || !parsedBase || !['http:', 'https:'].includes(parsedBase.protocol)) {
      throw new Error('FATAL: In production, APP_BASE_URL must be set to a valid http(s) URL.')
    }
  }

  validateAiConfig()
}

function getJwtSecret() {
  validateProductionConfig()
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 1) {
    return process.env.JWT_SECRET
  }
  if (!runtimeJwtSecret) {
    const secretFile = `${path.resolve(DB_PATH)}.jwt-secret`
    try {
      if (fs.existsSync(secretFile)) {
        const stored = fs.readFileSync(secretFile, 'utf8').trim()
        if (stored.length >= 32) runtimeJwtSecret = stored
      }
    } catch {
      // fall through to generate ephemeral secret
    }
    if (!runtimeJwtSecret) {
      runtimeJwtSecret = crypto.randomBytes(32).toString('hex')
      try {
        fs.writeFileSync(secretFile, runtimeJwtSecret, { mode: 0o600 })
      } catch {
        // ignore if DB dir is read-only
      }
    }
  }
  return runtimeJwtSecret
}

export function signAuthToken(user) {
  return jwt.sign(
    {
      kind: 'user',
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      jti: uuidv4(),
      issuedAtMs: Date.now(),
    },
    getJwtSecret(),
    { expiresIn: JWT_EXPIRES_IN }
  )
}

export function verifyAuthToken(token) {
  if (!token) return null
  try {
    const decoded = jwt.verify(token, getJwtSecret())
    if (!decoded || decoded.kind === 'guest') return null
    const db = getDb()
    if (decoded.jti) {
      const revoked = db.prepare('SELECT 1 FROM revoked_tokens WHERE jti = ?').get(decoded.jti)
      if (revoked) return null
    }
    if (decoded.id) {
      const revokedUser = db.prepare('SELECT revoked_before FROM revoked_users WHERE user_id = ?').get(decoded.id)
      if (revokedUser && (!decoded.issuedAtMs || decoded.issuedAtMs <= revokedUser.revoked_before)) {
        return null
      }
    }
    return decoded
  } catch {
    return null
  }
}

export function signGuestToken({ guestId, username }) {
  return jwt.sign(
    {
      kind: 'guest',
      guestId,
      username,
      jti: uuidv4(),
      issuedAtMs: Date.now(),
    },
    getJwtSecret(),
    { expiresIn: JWT_EXPIRES_IN }
  )
}

export function verifyGuestToken(token) {
  if (!token) return null
  try {
    const decoded = jwt.verify(token, getJwtSecret())
    if (!decoded || decoded.kind !== 'guest' || !decoded.guestId || !decoded.username) return null
    const db = getDb()
    if (decoded.jti) {
      const revoked = db.prepare('SELECT 1 FROM revoked_tokens WHERE jti = ?').get(decoded.jti)
      if (revoked) return null
    }
    return decoded
  } catch {
    return null
  }
}

export function revokeToken(token) {
  if (!token) return
  try {
    const decoded = jwt.verify(token, getJwtSecret())
    if (decoded?.jti) {
      const db = getDb()
      const expMs = decoded.exp ? decoded.exp * 1000 : Date.now() + 7200_000
      db.prepare('INSERT OR IGNORE INTO revoked_tokens (jti, expires_at) VALUES (?, ?)').run(decoded.jti, expMs)
      db.prepare('DELETE FROM revoked_tokens WHERE expires_at < ?').run(Date.now())
    }
  } catch {}
}

export function revokeUserTokens(userId) {
  if (!userId) return
  const db = getDb()
  db.prepare(`
    INSERT INTO revoked_users (user_id, revoked_before) VALUES (?, ?)
    ON CONFLICT(user_id) DO UPDATE SET revoked_before = excluded.revoked_before
  `).run(userId, Date.now())
}

export function isRegisteredUsername(username) {
  const clean = String(username || '').trim()
  if (!clean) return false
  const db = getDb()
  const row = db.prepare('SELECT id FROM users WHERE lower(username) = lower(?) LIMIT 1').get(clean)
  if (row) return true
  const retired = db.prepare('SELECT 1 FROM retired_usernames WHERE username_lower = lower(?) LIMIT 1').get(clean)
  return !!retired
}

export async function ensureSeedUsers() {
  validateProductionConfig()
  const db = getDb()
  const adminExists = db.prepare(`SELECT id FROM users WHERE role = 'admin'`).get()
  if (!adminExists) {
    const adminEmail = process.env.ADMIN_EMAIL || 'admin@collabos.local'
    const adminPass = process.env.ADMIN_PASSWORD
    if (!adminPass || !String(adminPass).trim()) {
      return
    }
    const hash = await bcrypt.hash(String(adminPass), 10)
    db.prepare(`
      INSERT OR IGNORE INTO users (id, username, email, password_hash, role, status)
      VALUES (?, ?, ?, ?, 'admin', 'active')
    `).run(uuidv4(), 'Admin', adminEmail.toLowerCase(), hash)
  }
}

const EMAIL_FORMAT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function hashSecretToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex')
}

export async function registerUser({ username, email, password, role = 'student' }) {
  const db = getDb()
  const cleanName = String(username || '').trim()
  const cleanEmail = String(email || '').trim().toLowerCase()
  const rawPassword = typeof password === 'string' ? password : String(password || '')
  const safeRole = ['student', 'teacher'].includes(role) ? role : 'student'

  if (!cleanName || cleanName.length < 2 || cleanName.length > 40) {
    throw new Error('Username must be between 2 and 40 characters')
  }
  if (!cleanEmail || cleanEmail.length > 254 || !EMAIL_FORMAT_RE.test(cleanEmail)) {
    throw new Error('Valid email is required')
  }
  if (!rawPassword || rawPassword.length < 6) {
    throw new Error('Password must be at least 6 characters')
  }
  if (rawPassword.length > 128) {
    throw new Error('Password must be at most 128 characters')
  }

  const dup = db.prepare('SELECT id FROM users WHERE lower(username) = lower(?) OR lower(email) = lower(?)').get(cleanName, cleanEmail)
  const retired = db.prepare('SELECT 1 FROM retired_usernames WHERE username_lower = lower(?) LIMIT 1').get(cleanName)
  if (dup || retired) {
    throw new Error('Unable to register with those details. Please choose a different username or sign in.')
  }

  const hash = await bcrypt.hash(rawPassword, 10)
  const id = uuidv4()
  const initialStatus = safeRole === 'teacher' ? 'pending' : 'active'
  const verifyToken = crypto.randomBytes(32).toString('hex')
  const verifyHash = hashSecretToken(verifyToken)
  const verifyExpiresAt = Date.now() + 24 * 60 * 60 * 1000

  try {
    db.prepare(`
      INSERT INTO users (id, username, email, password_hash, role, status, email_verified, email_verify_token_hash, email_verify_expires_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(id, cleanName, cleanEmail, hash, safeRole, initialStatus, verifyHash, verifyExpiresAt)
  } catch (err) {
    if (String(err?.code || '').includes('SQLITE_CONSTRAINT')) {
      throw new Error('Unable to register with those details. Please choose a different username or sign in.')
    }
    throw err
  }

  const user = getUserById(id)
  if (initialStatus === 'pending') {
    return { user, token: null, verifyToken, pendingApproval: true }
  }
  return { user, token: signAuthToken(user), verifyToken, pendingApproval: false }
}

export function issueEmailVerificationToken(userId) {
  const db = getDb()
  const row = db.prepare('SELECT id, email, username, email_verified FROM users WHERE id = ?').get(userId)
  if (!row) return null
  if (row.email_verified) return { alreadyVerified: true, user: getUserById(userId) }
  const verifyToken = crypto.randomBytes(32).toString('hex')
  const verifyHash = hashSecretToken(verifyToken)
  const verifyExpiresAt = Date.now() + 24 * 60 * 60 * 1000
  db.prepare('UPDATE users SET email_verify_token_hash = ?, email_verify_expires_at = ? WHERE id = ?')
    .run(verifyHash, verifyExpiresAt, userId)
  return { alreadyVerified: false, verifyToken, email: row.email, username: row.username }
}

export function checkEmailVerificationToken(rawToken) {
  const clean = String(rawToken || '').trim()
  if (!clean || clean.length < 16) return { valid: false }
  const db = getDb()
  const tokenHash = hashSecretToken(clean)
  const row = db.prepare(`
    SELECT id FROM users
    WHERE email_verify_token_hash = ? AND email_verify_expires_at > ?
    LIMIT 1
  `).get(tokenHash, Date.now())
  return { valid: Boolean(row) }
}

export function verifyEmailByToken(rawToken) {
  const clean = String(rawToken || '').trim()
  if (!clean || clean.length < 16) return { verified: false }
  const db = getDb()
  const tokenHash = hashSecretToken(clean)
  const row = db.prepare(`
    SELECT id FROM users
    WHERE email_verify_token_hash = ? AND email_verify_expires_at > ?
    LIMIT 1
  `).get(tokenHash, Date.now())
  if (!row) return { verified: false }
  db.prepare(`
    UPDATE users
    SET email_verified = 1,
        email_verified_at = CURRENT_TIMESTAMP,
        email_verify_token_hash = NULL,
        email_verify_expires_at = NULL
    WHERE id = ?
  `).run(row.id)
  return { verified: true, user: getUserById(row.id) }
}

export function createPasswordResetToken(email) {
  const cleanEmail = String(email || '').trim().toLowerCase()
  if (!cleanEmail || !EMAIL_FORMAT_RE.test(cleanEmail)) return null
  const db = getDb()
  const row = db.prepare(`
    SELECT id, username, email, status, email_verified
    FROM users
    WHERE lower(email) = lower(?)
    LIMIT 1
  `).get(cleanEmail)
  if (!row || row.status !== 'active') {
    return null
  }
  const resetToken = crypto.randomBytes(32).toString('hex')
  const resetHash = hashSecretToken(resetToken)
  const resetExpiresAt = Date.now() + 30 * 60 * 1000
  db.prepare('UPDATE users SET reset_token_hash = ?, reset_expires_at = ? WHERE id = ?')
    .run(resetHash, resetExpiresAt, row.id)
  return { user: row, resetToken }
}

export async function resetPasswordWithToken(rawToken, newPassword) {
  const clean = String(rawToken || '').trim()
  const pw = typeof newPassword === 'string' ? newPassword : String(newPassword || '')
  if (!pw || pw.length < 6) {
    throw new Error('Password must be at least 6 characters')
  }
  if (pw.length > 128) {
    throw new Error('Password must be at most 128 characters')
  }
  if (!clean || clean.length < 16) {
    return { ok: false, reason: 'Invalid or expired reset token' }
  }
  const db = getDb()
  const tokenHash = hashSecretToken(clean)
  const row = db.prepare(`
    SELECT id, status FROM users
    WHERE reset_token_hash = ? AND reset_expires_at > ?
    LIMIT 1
  `).get(tokenHash, Date.now())
  if (!row || row.status !== 'active') {
    return { ok: false, reason: 'Invalid or expired reset token' }
  }
  const hash = await bcrypt.hash(pw, 10)
  db.prepare(`
    UPDATE users
    SET password_hash = ?,
        reset_token_hash = NULL,
        reset_expires_at = NULL,
        email_verified = 1,
        email_verified_at = COALESCE(email_verified_at, CURRENT_TIMESTAMP),
        email_verify_token_hash = NULL,
        email_verify_expires_at = NULL
    WHERE id = ?
  `).run(hash, row.id)
  revokeUserTokens(row.id)
  return { ok: true, userId: row.id }
}

export async function authenticateUser({ identifier, password, expectedRole = null }) {
  const db = getDb()
  const cleanId = String(identifier || '').trim()
  if (!cleanId || !password) throw new Error('Credentials are required')

  const row = db.prepare(`
    SELECT * FROM users WHERE lower(email) = lower(?) OR lower(username) = lower(?)
  `).get(cleanId, cleanId)

  if (!row) throw new Error('Invalid credentials')

  const valid = await bcrypt.compare(String(password), row.password_hash)
  if (!valid) throw new Error('Invalid credentials')

  if (row.status === 'pending') throw new Error('Your teacher account is pending administrator approval')
  if (row.status === 'suspended') throw new Error('This account has been suspended by an administrator')

  if (expectedRole && expectedRole !== 'any') {
    if (expectedRole === 'friends' && !['student', 'teacher', 'admin'].includes(row.role)) {
      throw new Error('Account cannot access Friends Squad')
    } else if (expectedRole !== 'friends' && row.role !== expectedRole && row.role !== 'admin') {
      throw new Error(`This account is registered as "${row.role}", not "${expectedRole}". Please sign in using the ${row.role} tab.`)
    }
  }

  db.prepare('UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?').run(row.id)
  const user = sanitizeUser(getUserById(row.id))
  return { user, token: signAuthToken(user) }
}

export function getUserById(id) {
  const db = getDb()
  const row = db.prepare(`
    SELECT id, username, email, role, status,
           COALESCE(email_verified, 0) as email_verified,
           strftime('%Y-%m-%dT%H:%M:%SZ', email_verified_at) as email_verified_at,
           strftime('%Y-%m-%dT%H:%M:%SZ', ai_privacy_accepted_at) as ai_privacy_accepted_at,
           COALESCE(ai_privacy_provider, '') as ai_privacy_provider,
           COALESCE(ai_privacy_version, '') as ai_privacy_version,
           strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at,
           strftime('%Y-%m-%dT%H:%M:%SZ', last_login) as last_login
    FROM users WHERE id = ?
  `).get(id)
  if (!row) return null
  const clean = sanitizeUser(row)
  clean.emailVerified = Boolean(row.email_verified)
  return clean
}

export function acceptUserAiPrivacy(userId, providerName = '', noticeVersion = '') {
  const db = getDb()
  db.prepare(`
    UPDATE users
    SET ai_privacy_accepted_at = CURRENT_TIMESTAMP,
        ai_privacy_provider = ?,
        ai_privacy_version = ?
    WHERE id = ?
  `).run(String(providerName || ''), String(noticeVersion || ''), userId)
  const row = db.prepare("SELECT strftime('%Y-%m-%dT%H:%M:%SZ', ai_privacy_accepted_at) as ts FROM users WHERE id = ?").get(userId)
  return row?.ts || new Date().toISOString()
}

export function hasValidAiPrivacyConsent(user, currentProvider, currentVersion) {
  if (!user?.ai_privacy_accepted_at) return false
  return user.ai_privacy_provider === String(currentProvider || '') &&
    user.ai_privacy_version === String(currentVersion || '')
}

export function countActiveAdmins() {
  const db = getDb()
  const row = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin' AND status = 'active'").get()
  return Number(row?.c || 0)
}

export function listAllUsers() {
  const db = getDb()
  return db.prepare(`
    SELECT id, username, email, role, status,
           strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at,
           strftime('%Y-%m-%dT%H:%M:%SZ', last_login) as last_login
    FROM users
    ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, created_at DESC
  `).all()
}

export function updateUserAdmin(userId, { role, status }) {
  const db = getDb()
  const fields = []
  const values = []
  if (role && ['student', 'teacher', 'admin'].includes(role)) {
    fields.push('role = ?')
    values.push(role)
  }
  if (status && ['active', 'pending', 'suspended'].includes(status)) {
    fields.push('status = ?')
    values.push(status)
  }
  if (fields.length === 0) return getUserById(userId)
  values.push(userId)
  db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).run(...values)
  if (status && status !== 'active') {
    revokeUserTokens(userId)
  }
  return getUserById(userId)
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function listOwnedRoomsForUser(userId, dbConn = null) {
  const db = dbConn || getDb()
  return db.prepare(`
    SELECT id, name, mode, created_at
    FROM rooms
    WHERE owner_user_id = ? AND COALESCE(deleted_at, '') = ''
    ORDER BY created_at DESC
  `).all(userId)
}

export function transferTeacherRooms(userId, targetUsername) {
  const db = getDb()
  const source = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(userId)
  if (!source) {
    const err = new Error('User not found')
    err.status = 404
    throw err
  }
  const cleanTarget = String(targetUsername || '').trim()
  if (!cleanTarget) {
    const err = new Error('Target teacher username is required')
    err.status = 400
    throw err
  }
  const target = db.prepare('SELECT id, username, role, status FROM users WHERE lower(username) = lower(?)').get(cleanTarget)
  if (!target || target.status !== 'active' || (target.role !== 'teacher' && target.role !== 'admin')) {
    const err = new Error('Target must be an active teacher or admin account')
    err.status = 400
    throw err
  }
  if (target.id === source.id) {
    const err = new Error('Cannot transfer rooms to yourself')
    err.status = 400
    throw err
  }

  return db.transaction(() => {
    const owned = listOwnedRoomsForUser(source.id, db)
    const roomIds = owned.map((r) => r.id)
    if (roomIds.length === 0) {
      return { transferredCount: 0, targetUserId: target.id, targetUsername: target.username, roomIds: [] }
    }
    db.prepare(`
      UPDATE rooms
      SET owner_user_id = ?, host_session_id = ?
      WHERE owner_user_id = ? AND COALESCE(deleted_at, '') = ''
    `).run(target.id, target.username, source.id)
    for (const rid of roomIds) {
      db.prepare('UPDATE kb_items SET created_by = ? WHERE room_id = ? AND lower(created_by) = lower(?)')
        .run(target.username, rid, source.username)
    }
    return {
      transferredCount: roomIds.length,
      targetUserId: target.id,
      targetUsername: target.username,
      roomIds,
    }
  })()
}

export function deleteTeacherOwnedRooms(userId) {
  const db = getDb()
  const source = db.prepare('SELECT id, username FROM users WHERE id = ?').get(userId)
  if (!source) {
    const err = new Error('User not found')
    err.status = 404
    throw err
  }

  return db.transaction(() => {
    const owned = db.prepare('SELECT id FROM rooms WHERE owner_user_id = ?').all(source.id)
    const roomIds = owned.map((r) => r.id)
    for (const rid of roomIds) {
      db.prepare('DELETE FROM kb_chunks_fts WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM kb_chunks WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM kb_items WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM ai_question_logs WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM ai_usage WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM room_notes WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM checkpoints WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM chat_messages WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM comments WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM exam_proctor_events WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM exam_drafts WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM exam_submissions WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM exam_questions WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM exams WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM assignment_submissions WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM assignments WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM interview_evaluations WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM grade_change_requests WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM grade_audit_logs WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM room_participants WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM room_member_state WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM room_bans WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM yjs_snapshots WHERE room_id = ?').run(rid)
      db.prepare('UPDATE study_groups SET room_id = NULL WHERE room_id = ?').run(rid)
      db.prepare('DELETE FROM rooms WHERE id = ?').run(rid)
    }
    return { deletedCount: roomIds.length, roomIds }
  })()
}

export function cleanupUserReferencesTx(db, existing) {
  const userId = existing.id
  const username = existing.username

  db.prepare('INSERT OR IGNORE INTO retired_usernames (username_lower) VALUES (lower(?))').run(username)

  // Unlink any remaining room references (soft-deleted rooms or admin-deleted teacher rooms)
  db.prepare('UPDATE rooms SET owner_user_id = NULL WHERE owner_user_id = ?').run(userId)
  db.prepare("UPDATE rooms SET host_session_id = '' WHERE lower(host_session_id) = lower(?)").run(username)

  db.prepare('DELETE FROM room_participants WHERE user_id = ? OR lower(username) = lower(?)').run(userId, username)
  db.prepare('DELETE FROM room_member_state WHERE user_id = ?').run(userId)
  db.prepare('DELETE FROM room_bans WHERE user_id = ?').run(userId)
  db.prepare("UPDATE room_bans SET banned_by = 'Deleted user' WHERE lower(banned_by) = lower(?)").run(username)
  db.prepare('DELETE FROM sessions WHERE lower(username) = lower(?)').run(username)

  db.prepare("UPDATE chat_messages SET username = 'Deleted user' WHERE lower(username) = lower(?)").run(username)
  db.prepare('DELETE FROM checkpoints WHERE lower(author) = lower(?)').run(username)

  db.prepare("DELETE FROM room_notes WHERE owner_user_id = ? OR (scope = 'personal' AND lower(owner_username) = lower(?))").run(userId, username)
  db.prepare('UPDATE room_notes SET owner_user_id = NULL WHERE owner_user_id = ?').run(userId)
  db.prepare("UPDATE room_notes SET owner_username = 'Deleted user' WHERE lower(owner_username) = lower(?)").run(username)
  db.prepare("UPDATE room_notes SET updated_by = 'Deleted user' WHERE lower(updated_by) = lower(?)").run(username)

  db.prepare('DELETE FROM exam_drafts WHERE user_id = ? OR lower(username) = lower(?)').run(userId, username)

  db.prepare(`
    DELETE FROM exam_submissions
    WHERE (user_id = ? OR lower(username) = lower(?))
      AND room_id NOT IN (SELECT id FROM rooms WHERE COALESCE(keep_records, 0) = 1)
  `).run(userId, username)
  db.prepare(`
    UPDATE exam_submissions
    SET user_id = NULL, username = 'Deleted user', session_token = NULL
    WHERE (user_id = ? OR lower(username) = lower(?))
      AND room_id IN (SELECT id FROM rooms WHERE COALESCE(keep_records, 0) = 1)
  `).run(userId, username)

  db.prepare(`
    DELETE FROM exam_proctor_events
    WHERE (user_id = ? OR lower(username) = lower(?))
      AND room_id NOT IN (SELECT id FROM rooms WHERE COALESCE(keep_records, 0) = 1)
  `).run(userId, username)
  db.prepare(`
    UPDATE exam_proctor_events
    SET user_id = NULL, username = 'Deleted user'
    WHERE (user_id = ? OR lower(username) = lower(?))
      AND room_id IN (SELECT id FROM rooms WHERE COALESCE(keep_records, 0) = 1)
  `).run(userId, username)

  db.prepare("UPDATE assignments SET created_by = 'Deleted user' WHERE lower(created_by) = lower(?)").run(username)

  db.prepare(`
    DELETE FROM assignment_submissions
    WHERE (user_id = ? OR lower(username) = lower(?))
      AND room_id NOT IN (SELECT id FROM rooms WHERE COALESCE(keep_records, 0) = 1)
  `).run(userId, username)
  db.prepare(`
    UPDATE assignment_submissions
    SET user_id = NULL, username = 'Deleted user'
    WHERE (user_id = ? OR lower(username) = lower(?))
      AND room_id IN (SELECT id FROM rooms WHERE COALESCE(keep_records, 0) = 1)
  `).run(userId, username)
  db.prepare("UPDATE assignment_submissions SET graded_by = 'Deleted user' WHERE lower(graded_by) = lower(?)").run(username)

  db.prepare(`
    DELETE FROM grade_change_requests
    WHERE lower(student_username) = lower(?)
      AND room_id NOT IN (SELECT id FROM rooms WHERE COALESCE(keep_records, 0) = 1)
  `).run(username)
  db.prepare(`
    UPDATE grade_change_requests
    SET student_username = 'Deleted user'
    WHERE lower(student_username) = lower(?)
      AND room_id IN (SELECT id FROM rooms WHERE COALESCE(keep_records, 0) = 1)
  `).run(username)
  db.prepare("UPDATE grade_change_requests SET requested_by = 'Deleted user' WHERE lower(requested_by) = lower(?)").run(username)
  db.prepare("UPDATE grade_change_requests SET resolved_by = 'Deleted user' WHERE lower(resolved_by) = lower(?)").run(username)

  db.prepare(`
    DELETE FROM grade_audit_logs
    WHERE lower(student_username) = lower(?)
      AND room_id NOT IN (SELECT id FROM rooms WHERE COALESCE(keep_records, 0) = 1)
  `).run(username)
  db.prepare(`
    UPDATE grade_audit_logs
    SET student_username = 'Deleted user'
    WHERE lower(student_username) = lower(?)
      AND room_id IN (SELECT id FROM rooms WHERE COALESCE(keep_records, 0) = 1)
  `).run(username)
  db.prepare("UPDATE grade_audit_logs SET actor_username = 'Deleted user' WHERE lower(actor_username) = lower(?)").run(username)

  db.prepare("UPDATE study_groups SET created_by = 'Deleted user' WHERE lower(created_by) = lower(?)").run(username)
  db.prepare('DELETE FROM study_group_members WHERE user_id = ? OR lower(username) = lower(?)').run(userId, username)
  db.prepare("UPDATE study_group_problems SET assigned_to = '' WHERE lower(assigned_to) = lower(?)").run(username)
  db.prepare("UPDATE study_group_problems SET added_by = 'Deleted user' WHERE lower(added_by) = lower(?)").run(username)

  db.prepare('DELETE FROM ai_usage WHERE user_id = ?').run(userId)
  db.prepare('DELETE FROM ai_question_logs WHERE user_id = ? OR lower(username) = lower(?)').run(userId, username)
  db.prepare("UPDATE kb_items SET created_by = 'Deleted user' WHERE lower(created_by) = lower(?)").run(username)

  const auditRows = db.prepare(`
    SELECT id, who, actor_user_id, target, details
    FROM admin_audit_logs
    WHERE actor_user_id = ?
       OR lower(who) = lower(?)
       OR lower(target) LIKE ?
       OR lower(details) LIKE ?
       OR lower(target) LIKE ?
       OR lower(details) LIKE ?
  `).all(
    userId,
    username,
    `%${userId.toLowerCase()}%`,
    `%${userId.toLowerCase()}%`,
    `%${username.toLowerCase()}%`,
    `%${username.toLowerCase()}%`,
  )
  const idRegex = new RegExp(escapeRegExp(userId), 'gi')
  const nameRegex = new RegExp(escapeRegExp(username), 'gi')
  const updAudit = db.prepare('UPDATE admin_audit_logs SET who = ?, actor_user_id = ?, target = ?, details = ? WHERE id = ?')
  for (const row of auditRows) {
    const newWho = String(row.who || '').toLowerCase() === username.toLowerCase() ? 'Deleted user' : row.who
    const newActorId = row.actor_user_id === userId ? '' : row.actor_user_id
    const newTarget = String(row.target || '').replace(idRegex, '[deleted]').replace(nameRegex, 'Deleted user')
    const newDetails = String(row.details || '').replace(idRegex, '[deleted]').replace(nameRegex, 'Deleted user')
    updAudit.run(newWho, newActorId, newTarget, newDetails, row.id)
  }

  const res = db.prepare('DELETE FROM users WHERE id = ?').run(userId)
  db.prepare('DELETE FROM revoked_users WHERE user_id = ?').run(userId)
  return res.changes > 0
}

export function deleteUserById(userId) {
  const db = getDb()
  revokeUserTokens(userId)
  const existing = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(userId)
  if (!existing) return false
  return db.transaction(() => cleanupUserReferencesTx(db, existing))()
}

/**
 * Self-service account deletion:
 * - Removes AI logs, AI usage rows, personal notes, drafts, checkpoints, group memberships & room participation.
 * - Teachers who still own active rooms get 409 conflict until rooms are transferred or purged.
 * - Deletes exam/assignment submissions, grade requests/audit logs & proctor events in rooms where keep_records = 0;
 *   anonymizes them where teacher marked keep_records = 1.
 */
export async function deleteOwnAccount(userId, currentPassword) {
  const db = getDb()
  if (typeof currentPassword !== 'string' || !currentPassword.length) {
    return { deleted: false, status: 400, reason: 'Current password is required to delete your account' }
  }
  const existing = db.prepare('SELECT id, username, role, password_hash FROM users WHERE id = ?').get(userId)
  if (!existing) return { deleted: false, status: 404, reason: 'User not found' }
  const validPw = await bcrypt.compare(currentPassword, existing.password_hash)
  if (!validPw) {
    return { deleted: false, status: 403, reason: 'Incorrect current password' }
  }
  if (existing.role === 'admin') {
    return { deleted: false, status: 400, reason: 'Admin accounts cannot be self-deleted' }
  }
  if (existing.role === 'teacher') {
    const ownedRooms = listOwnedRoomsForUser(userId, db)
    if (ownedRooms.length > 0) {
      return {
        deleted: false,
        status: 409,
        reason: 'Transfer or delete your owned rooms before deleting your account',
        ownedRooms,
      }
    }
  }
  revokeUserTokens(userId)
  db.transaction(() => cleanupUserReferencesTx(db, existing))()
  return { deleted: true }
}

function sanitizeUser(u) {
  if (!u) return null
  const { password_hash, ...rest } = u
  return rest
}

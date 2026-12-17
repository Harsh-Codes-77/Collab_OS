import crypto from 'crypto'
import bcrypt from 'bcrypt'
import jwt from 'jsonwebtoken'
import { v4 as uuidv4 } from 'uuid'
import { getDb } from './index.js'

const JWT_EXPIRES_IN = '7d'

let runtimeJwtSecret = null

export function validateProductionConfig() {
  if (process.env.NODE_ENV === 'production') {
    const jwtSecret = process.env.JWT_SECRET
    const adminPassword = process.env.ADMIN_PASSWORD
    if (!jwtSecret || String(jwtSecret).length < 32) {
      throw new Error('FATAL: In production, JWT_SECRET must be set and at least 32 characters long.')
    }
    if (!adminPassword || !String(adminPassword).trim()) {
      throw new Error('FATAL: In production, ADMIN_PASSWORD must be set.')
    }
  }
}

function getJwtSecret() {
  validateProductionConfig()
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 1) {
    return process.env.JWT_SECRET
  }
  if (!runtimeJwtSecret) {
    runtimeJwtSecret = crypto.randomBytes(32).toString('hex')
  }
  return runtimeJwtSecret
}

export function signAuthToken(user) {
  return jwt.sign(
    { id: user.id, username: user.username, email: user.email, role: user.role },
    getJwtSecret(),
    { expiresIn: JWT_EXPIRES_IN }
  )
}

export function verifyAuthToken(token) {
  if (!token) return null
  try {
    return jwt.verify(token, getJwtSecret())
  } catch {
    return null
  }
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

export async function registerUser({ username, email, password, role = 'student' }) {
  const db = getDb()
  const cleanName = String(username || '').trim()
  const cleanEmail = String(email || '').trim().toLowerCase()
  const safeRole = ['student', 'teacher'].includes(role) ? role : 'student'

  if (!cleanName || cleanName.length < 2 || cleanName.length > 40) {
    throw new Error('Username must be between 2 and 40 characters')
  }
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Valid email is required')
  }
  if (!password || String(password).length < 6) {
    throw new Error('Password must be at least 6 characters')
  }

  const dup = db.prepare('SELECT id FROM users WHERE lower(username) = lower(?) OR lower(email) = lower(?)').get(cleanName, cleanEmail)
  if (dup) {
    throw new Error('An account with that username or email already exists')
  }

  const hash = await bcrypt.hash(String(password), 10)
  const id = uuidv4()
  db.prepare(`
    INSERT INTO users (id, username, email, password_hash, role, status)
    VALUES (?, ?, ?, ?, ?, 'active')
  `).run(id, cleanName, cleanEmail, hash, safeRole)

  const user = getUserById(id)
  return { user, token: signAuthToken(user) }
}

export async function authenticateUser({ identifier, password, expectedRole = null }) {
  const db = getDb()
  const cleanId = String(identifier || '').trim()
  if (!cleanId || !password) throw new Error('Credentials are required')

  const row = db.prepare(`
    SELECT * FROM users WHERE lower(email) = lower(?) OR lower(username) = lower(?)
  `).get(cleanId, cleanId)

  if (!row) throw new Error('Invalid credentials')
  if (row.status === 'suspended') throw new Error('This account has been suspended by an administrator')

  const valid = await bcrypt.compare(String(password), row.password_hash)
  if (!valid) throw new Error('Invalid credentials')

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
           strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at,
           strftime('%Y-%m-%dT%H:%M:%SZ', last_login) as last_login
    FROM users WHERE id = ?
  `).get(id)
  return row ? sanitizeUser(row) : null
}

export function listAllUsers() {
  const db = getDb()
  return db.prepare(`
    SELECT id, username, email, role, status,
           strftime('%Y-%m-%dT%H:%M:%SZ', created_at) as created_at,
           strftime('%Y-%m-%dT%H:%M:%SZ', last_login) as last_login
    FROM users
    ORDER BY created_at DESC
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
  if (status && ['active', 'suspended'].includes(status)) {
    fields.push('status = ?')
    values.push(status)
  }
  if (fields.length === 0) return getUserById(userId)
  values.push(userId)
  db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).run(...values)
  return getUserById(userId)
}

export function deleteUserById(userId) {
  const db = getDb()
  const res = db.prepare('DELETE FROM users WHERE id = ?').run(userId)
  return res.changes > 0
}

function sanitizeUser(u) {
  if (!u) return null
  const { password_hash, ...rest } = u
  return rest
}

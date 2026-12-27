/**
 * Utility: assign a stable color to a user based on their session/client ID.
 */

const USER_COLORS = [
  '#82aaff', // blue accent
  '#22c55e', // green
  '#f97316', // orange
  '#a78bfa', // violet
  '#fb7185', // rose
  '#34d399', // emerald
  '#60a5fa', // sky
  '#f472b6', // pink
]

function hashString(str) {
  let hash = 5381
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) >>> 0
  }
  return hash
}

export function getUserColor(userId) {
  if (!userId) return USER_COLORS[0]
  const index = hashString(String(userId)) % USER_COLORS.length
  return USER_COLORS[index]
}

export function getUserColorPalette() {
  return [...USER_COLORS]
}

export function getSessionToken() {
  let token = localStorage.getItem('collabos-session-token')
  if (!token) {
    token = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
    localStorage.setItem('collabos-session-token', token)
  }
  return token
}

export function escapeCssString(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, ' ')
}

let runtimeCsrfToken = ''

export function setRuntimeCsrfToken(token) {
  runtimeCsrfToken = typeof token === 'string' ? token : ''
}

export function getCsrfToken() {
  if (typeof document !== 'undefined') {
    const match = document.cookie.match(/(?:^|;\s*)collabos_csrf=([^;]+)/)
    if (match?.[1]) {
      try { return decodeURIComponent(match[1]) } catch { return match[1] }
    }
  }
  return runtimeCsrfToken
}

export function authHeaders(extra = {}) {
  const csrf = getCsrfToken()
  return {
    ...extra,
    ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
  }
}

const EXT_TO_LANGUAGE = {
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  json: 'json',
  md: 'markdown',
  yaml: 'yaml',
  yml: 'yaml',
  xml: 'xml',
  sql: 'sql',
  rs: 'rust',
  go: 'go',
  java: 'java',
  rb: 'ruby',
  php: 'php',
  c: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  h: 'c',
  hpp: 'cpp',
  txt: 'plaintext',
}

const LANGUAGE_TO_EXT = {
  javascript: 'js',
  typescript: 'ts',
  python: 'py',
  html: 'html',
  css: 'css',
  json: 'json',
  markdown: 'md',
  yaml: 'yaml',
  xml: 'xml',
  sql: 'sql',
  rust: 'rs',
  go: 'go',
  java: 'java',
  ruby: 'rb',
  php: 'php',
  c: 'c',
  cpp: 'cpp',
  plaintext: 'txt',
}

export const SUPPORTED_LANGUAGES = [
  'javascript',
  'typescript',
  'python',
  'c',
  'cpp',
  'html',
  'css',
  'json',
  'markdown',
  'sql',
  'java',
  'go',
  'rust',
  'yaml',
  'plaintext',
]

export function detectLanguage(filename) {
  if (!filename) return 'plaintext'
  const ext = filename.split('.').pop()?.toLowerCase()
  return EXT_TO_LANGUAGE[ext] || 'plaintext'
}

export function getExtension(language) {
  return LANGUAGE_TO_EXT[language] || 'txt'
}

export function generateId() {
  return Math.random().toString(36).substring(2, 11)
}

/**
 * Extract a valid room ID from either a raw ID or a pasted CollabOS invite/room URL.
 */
export function parseRoomInput(raw) {
  let str = String(raw || '').trim()
  if (!str) return { roomId: '', valid: false }

  try {
    if (str.includes('%2F') || str.includes('%3F') || str.includes('%3D')) {
      str = decodeURIComponent(str)
    }
  } catch {
    // ignore malformed URI sequence
  }

  if (str.includes('://') || str.startsWith('/') || str.includes('?room=') || str.includes('/room/')) {
    try {
      const normalized = str.startsWith('http://') || str.startsWith('https://')
        ? str
        : `http://localhost${str.startsWith('/') ? '' : '/'}${str}`
      const url = new URL(normalized)
      const qRoom = url.searchParams.get('room')
      if (qRoom && /^[a-zA-Z0-9_-]+$/.test(qRoom.trim())) {
        return { roomId: qRoom.trim(), valid: true }
      }
      const match = url.pathname.match(/\/room\/([a-zA-Z0-9_-]+)/)
      if (match?.[1]) {
        return { roomId: match[1], valid: true }
      }
    } catch {
      // fall through to regex extraction
    }
    const qMatch = str.match(/[?&]room=([a-zA-Z0-9_-]+)/)
    if (qMatch?.[1]) return { roomId: qMatch[1], valid: true }
    const pMatch = str.match(/\/room\/([a-zA-Z0-9_-]+)/)
    if (pMatch?.[1]) return { roomId: pMatch[1], valid: true }
  }

  const valid = /^[a-zA-Z0-9_-]+$/.test(str) && str.length <= 100
  return { roomId: str, valid }
}

const rawBackendUrl = (import.meta.env.VITE_BACKEND_URL || '').trim().replace(/\/+$/, '')
if (import.meta.env.PROD && !rawBackendUrl && typeof window !== 'undefined') {
  console.warn('CollabOS: VITE_BACKEND_URL is not set; defaulting API/Socket requests to', window.location.origin)
}
export const BACKEND_URL = rawBackendUrl
  || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5000')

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
  sh: 'shell',
  bash: 'shell',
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
  shell: 'sh',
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
  'shell',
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

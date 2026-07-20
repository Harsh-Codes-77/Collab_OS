/**
 * Utility: assign a stable color to a user based on their session/client ID.
 * Uses a simple hash to index into the 8-color palette defined in design-tokens.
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

/**
 * DJB2 hash — fast, decent distribution for short strings.
 */
function hashString(str) {
  let hash = 5381
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) >>> 0
  }
  return hash
}

/**
 * Get a stable color for a user ID.
 * @param {string} userId — session ID, client ID, or username
 * @returns {string} hex color from the palette
 */
export function getUserColor(userId) {
  if (!userId) return USER_COLORS[0]
  const index = hashString(String(userId)) % USER_COLORS.length
  return USER_COLORS[index]
}

/**
 * Get the full palette (useful for legends/previews).
 */
export function getUserColorPalette() {
  return [...USER_COLORS]
}

/**
 * Detect Monaco language from file extension.
 */
const EXT_TO_LANGUAGE = {
  js: 'javascript',
  jsx: 'javascript',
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

/**
 * Detect language from filename.
 * @param {string} filename
 * @returns {string} Monaco language ID
 */
export function detectLanguage(filename) {
  if (!filename) return 'plaintext'
  const ext = filename.split('.').pop()?.toLowerCase()
  return EXT_TO_LANGUAGE[ext] || 'plaintext'
}

/**
 * Get file extension for a language.
 * @param {string} language
 * @returns {string}
 */
export function getExtension(language) {
  return LANGUAGE_TO_EXT[language] || 'txt'
}

/**
 * Generate a short random ID.
 */
export function generateId() {
  return Math.random().toString(36).substring(2, 11)
}

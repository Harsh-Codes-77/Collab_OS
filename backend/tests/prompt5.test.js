import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '../..')
const FRONTEND_SRC = path.join(ROOT_DIR, 'frontend', 'src')

function readFrontend(relPath) {
  return fs.readFileSync(path.join(FRONTEND_SRC, relPath), 'utf8')
}

function relativeLuminance(hex) {
  const clean = hex.replace('#', '')
  const r = parseInt(clean.slice(0, 2), 16) / 255
  const g = parseInt(clean.slice(2, 4), 16) / 255
  const b = parseInt(clean.slice(4, 6), 16) / 255
  const lin = c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function contrastRatio(hex1, hex2) {
  const l1 = relativeLuminance(hex1)
  const l2 = relativeLuminance(hex2)
  const hi = Math.max(l1, l2)
  const lo = Math.min(l1, l2)
  return (hi + 0.05) / (lo + 0.05)
}

test('Prompt 5.1: App has ErrorBoundary and catch-all 404 route', () => {
  const appSource = readFrontend('app/App.jsx')
  assert.match(appSource, /ErrorBoundary/, 'App must wrap routes in ErrorBoundary')
  assert.match(appSource, /path=["']\*["']/, 'App must define a 404 catch-all route')
})

test('Prompt 5.2: EditorPage user actions are reachable without hover (touch menu button)', () => {
  const editorPage = readFrontend('pages/EditorPage.jsx')
  // Previously actions were strictly inside `hidden group-hover:flex`
  assert.doesNotMatch(
    editorPage,
    /<div className="hidden group-hover:flex items-center gap-0\.5">/,
    'User action controls must not rely strictly on group-hover'
  )
  assert.match(editorPage, /openUserMenuId|MoreHorizontal|aria-label.*user actions/i, 'Should expose an explicit touch-friendly user actions toggle')
})

test('Prompt 5.3: EditorPane Heatmap control does not overlap editor hint text on small screens', () => {
  const editorPane = readFrontend('components/EditorPane.jsx')
  // Hint text is at top-[20px] left-[65px] inside editor canvas; controls must not sit absolutely at top-[14px] right-[18px] over the editor line
  assert.doesNotMatch(
    editorPane,
    /className="absolute top-\[14px\] right-\[18px\]/,
    'Heatmap control should live in a non-overlapping bar/header instead of floating over top-[14px]'
  )
})

test('Prompt 5.4: Monaco loads locally via @monaco-editor/loader (no CDN) with error/retry fallback', () => {
  const localMonacoPath = path.join(FRONTEND_SRC, 'utils', 'monacoSetup.js')
  assert.equal(fs.existsSync(localMonacoPath), true, 'frontend/src/utils/monacoSetup.js must exist')
  const setupSrc = fs.readFileSync(localMonacoPath, 'utf8')
  assert.match(setupSrc, /@monaco-editor\/loader/, 'Must configure @monaco-editor/loader')
  assert.match(setupSrc, /loader\.config\(\s*\{[\s\S]*monaco/, 'Must pass local monaco module to loader.config')
  const editorPane = readFrontend('components/EditorPane.jsx')
  assert.match(editorPane, /Retry|loadError|editorError/i, 'EditorPane must provide an error state with Retry button')
})

test('Prompt 5.5: App and EditorPage lazy-load routes and side panels via React.lazy + Suspense', () => {
  const appSrc = readFrontend('app/App.jsx')
  assert.match(appSrc, /\blazy\(/, 'App.jsx should lazy-load heavy route pages')
  assert.match(appSrc, /Suspense/, 'App.jsx should wrap lazy routes in Suspense')

  const editorPage = readFrontend('pages/EditorPage.jsx')
  assert.match(editorPage, /\blazy\(/, 'EditorPage.jsx should lazy-load EditorPane and panels')
  assert.match(editorPage, /Suspense/, 'EditorPage.jsx should wrap lazy panels in Suspense')
})

test('Prompt 5.6: Logged-in username takes precedence over ?username= and Dashboard includes friends filter', () => {
  const editorPage = readFrontend('pages/EditorPage.jsx')
  assert.doesNotMatch(
    editorPage,
    /searchParams\.get\(['"]username['"]\)\s*\|\|\s*authUsername/,
    'URL ?username= must not override logged-in authUsername'
  )
  assert.match(
    editorPage,
    /(?:authUsername|authUser\?\.username)\s*\|\|\s*searchParams\.get\(['"]username['"]\)/,
    'Logged-in username must take precedence over ?username='
  )

  const dashboard = readFrontend('pages/DashboardPage.jsx')
  assert.match(dashboard, /<option value="friends">/, 'DashboardPage filter must include friends mode')
})

test('Prompt 5.7: Form labels use htmlFor/id links and text tokens meet WCAG AA contrast on dark surface', () => {
  const filesToCheck = [
    'pages/AuthPage.jsx',
    'pages/LandingPage.jsx',
    'pages/TeacherPanel.jsx',
    'components/RoomSettingsModal.jsx',
    'components/PRExportModal.jsx',
    'components/InterviewPanel.jsx',
    'components/ExamPanel.jsx',
  ]
  for (const rel of filesToCheck) {
    const src = readFrontend(rel)
    const bareLabels = src.match(/<label\b(?![^>]*\bhtmlFor=)[^>]*>[\s\S]*?<\/label>/g) || []
    for (const lbl of bareLabels) {
      // Allow wrapping checkbox/radio inside label (<label><input .../></label>), otherwise require htmlFor
      if (!/<input\b/i.test(lbl)) {
        assert.fail(`${rel} has unlinked label without htmlFor: ${lbl.slice(0, 80)}`)
      }
    }
  }

  const tokensCss = readFrontend('design-tokens.css')
  const bg = '#111111'
  const text2 = tokensCss.match(/--color-text-2:\s*(#[0-9a-fA-F]{6})/)?.[1]
  const text3 = tokensCss.match(/--color-text-3:\s*(#[0-9a-fA-F]{6})/)?.[1]
  assert.ok(text2 && text3, 'Expected --color-text-2 and --color-text-3 hex values')
  assert.ok(contrastRatio(text2, bg) >= 4.5, `--color-text-2 (${text2}) contrast vs ${bg} must be >= 4.5 (got ${contrastRatio(text2, bg).toFixed(2)})`)
  assert.ok(contrastRatio(text3, bg) >= 4.5, `--color-text-3 (${text3}) contrast vs ${bg} must be >= 4.5 (got ${contrastRatio(text3, bg).toFixed(2)})`)
})

test('Prompt 5.8: GitHub token in PRExportModal is kept in memory only (no localStorage)', () => {
  const prModal = readFrontend('components/PRExportModal.jsx')
  assert.doesNotMatch(prModal, /localStorage\.(get|set)Item\(['"]collabos-github-pat['"]/, 'GitHub PAT must not be saved or read from localStorage')
})

test('Prompt 5.9: Frontend ESLint passes with zero errors', () => {
  execSync('npx eslint .', {
    cwd: path.join(ROOT_DIR, 'frontend'),
    stdio: 'pipe',
    encoding: 'utf8',
  })
})

test('Prompt 5.10: No SQLite database files tracked in git working tree', () => {
  const tracked = execSync('git ls-files "*.db*" "backend/*.db*"', {
    cwd: ROOT_DIR,
    encoding: 'utf8',
  }).trim()
  assert.equal(tracked, '', `Database files must not be tracked in git: ${tracked}`)
})

test('Prompt 5.11: Dockerfile, .env.example, and README setup with pdftotext exist', () => {
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'Dockerfile')), true, 'Dockerfile must exist')
  assert.equal(fs.existsSync(path.join(ROOT_DIR, '.env.example')), true, '.env.example must exist')
  const readme = fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8')
  assert.match(readme, /pdftotext/i, 'README.md must document pdftotext requirement')
})

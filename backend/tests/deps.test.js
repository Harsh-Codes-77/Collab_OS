import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { builtinModules } from 'node:module'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const BACKEND_DIR = path.resolve(__dirname, '..')
const BUILTINS = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)])

function collectJsFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      collectJsFiles(full, out)
    } else if (entry.isFile() && /\.(?:js|mjs|cjs)$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

function toPackageName(specifier) {
  if (!specifier || specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('node:')) {
    return null
  }
  if (BUILTINS.has(specifier)) return null
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/')
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier
  }
  return specifier.split('/')[0]
}

function extractImportedSpecifiers(source) {
  const specs = new Set()
  // Match static ES imports / re-exports, dynamic import('x'), and require('x')
  const patterns = [
    /(?:^|[\s;])import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /(?:^|[\s;])export\s+[\s\S]*?\s+from\s+['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ]
  for (const re of patterns) {
    let m
    while ((m = re.exec(source)) !== null) {
      specs.add(m[1])
    }
  }
  return Array.from(specs)
}

describe('Backend dependency & import audit (Prompt M)', () => {
  it('Every package imported in backend/*.js, backend/ai, backend/db, and backend/scripts is declared in package.json dependencies', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(BACKEND_DIR, 'package.json'), 'utf8'))
    const declaredDeps = new Set(Object.keys(pkg.dependencies || {}))

    const topFiles = fs.readdirSync(BACKEND_DIR)
      .filter((f) => /\.(?:js|mjs|cjs)$/.test(f))
      .map((f) => path.join(BACKEND_DIR, f))

    const files = [
      ...topFiles,
      ...collectJsFiles(path.join(BACKEND_DIR, 'ai')),
      ...collectJsFiles(path.join(BACKEND_DIR, 'db')),
      ...collectJsFiles(path.join(BACKEND_DIR, 'scripts')),
    ]

    const missing = []
    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8')
      for (const spec of extractImportedSpecifiers(src)) {
        const pkgName = toPackageName(spec)
        if (pkgName && !declaredDeps.has(pkgName)) {
          missing.push(`${path.relative(BACKEND_DIR, file)} -> ${pkgName}`)
        }
      }
    }

    assert.deepEqual(missing, [], `Missing packages in backend/package.json dependencies: ${missing.join(', ')}`)

    // @huggingface/transformers must be pinned to an exact version in dependencies
    const hfVer = pkg.dependencies?.['@huggingface/transformers']
    assert.ok(hfVer, '@huggingface/transformers must be present in backend/package.json dependencies')
    assert.equal(/^[\^~><*]/.test(hfVer), false, `@huggingface/transformers version "${hfVer}" must be pinned exact`)
  })
})

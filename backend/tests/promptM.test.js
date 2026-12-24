import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  startTestServer,
  createTempDbPath,
  cleanupDbFiles,
} from './helpers/testServer.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '../..')
const TEST_JWT_SECRET = 'super-secret-test-jwt-key-32-chars-minimum!'
const TEST_ADMIN_PASS = 'AuditAdminPass!2026'

describe('Prompt M: Real dependency setup, startup embedding check, /api/health, and Dockerfile PRELOAD_MODEL', () => {
  it('M.1: Dockerfile supports PRELOAD_MODEL build arg and defaults to 1', () => {
    const dockerSrc = fs.readFileSync(path.join(ROOT_DIR, 'Dockerfile'), 'utf8')
    assert.match(dockerSrc, /ARG\s+PRELOAD_MODEL=1/)
    assert.match(dockerSrc, /PRELOAD_MODEL/)
  })

  it('M.2: Server runs startup embedding check WITHOUT AI_EMBED_PROVIDER=local-hash, exposes /api/health aiEmbeddingsReady, logs model status & ERROR when AI is configured, and UI shows Class Memory not-ready banner', async (t) => {
    const dbPath = createTempDbPath('collabos-prompt-m-real')
    const emptyCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'collabos-empty-hf-cache-'))
    t.after(() => {
      cleanupDbFiles(dbPath)
      fs.rmSync(emptyCacheDir, { recursive: true, force: true })
    })

    // Intentionally omit AI_EMBED_PROVIDER and AI_EMBED_MOCK_URL to test the REAL code path
    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      OPENROUTER_API_KEY: 'sk-or-v1-test-prompt-m-key-0000000',
      AI_EMBED_PROVIDER: '',
      AI_EMBED_MOCK_URL: '',
      TRANSFORMERS_CACHE: emptyCacheDir,
    })
    t.after(() => srv.stop())

    const healthRes = await fetch(`${srv.baseUrl}/api/health`)
    assert.equal(healthRes.status, 200)
    const health = await healthRes.json()
    assert.equal(health.success, true)
    assert.equal(typeof health.aiEmbeddingsReady, 'boolean')
    assert.equal(health.aiEmbeddingsReady, false, 'Without preloaded weights, aiEmbeddingsReady must be false')

    const logs = srv.getLogs()
    assert.match(logs, /Embedding model: .+ \(not downloaded\)/, 'Startup must log "Embedding model: <name> (not downloaded)"')
    assert.match(logs, /ERROR:.*Class Memory is not ready/i, 'Startup must log a loud ERROR once when AI is configured and embeddings cannot load')

    // Frontend Class knowledge tab banner check
    const aiPanelSrc = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/components/AIHelpPanel.jsx'), 'utf8')
    assert.match(aiPanelSrc, /Class Memory is not ready/)
  })
})

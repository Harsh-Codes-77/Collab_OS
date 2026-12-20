import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import * as Y from 'yjs'
import { startTestServer, connectSocket, createTempDbPath, cleanupDbFiles, BACKEND_DIR } from './helpers/testServer.js'

const TEST_JWT_SECRET = 'super-secret-test-jwt-key-32-chars-minimum!'
const TEST_ADMIN_PASS = 'AuditAdminPass!2026'
const ROOT_DIR = path.resolve(BACKEND_DIR, '..')

function extractCookies(res) {
  const setCookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean)
  const jar = {}
  for (const line of setCookies) {
    const [nv] = line.split(';')
    const eq = nv.indexOf('=')
    if (eq > 0) jar[nv.slice(0, eq).trim()] = decodeURIComponent(nv.slice(eq + 1).trim())
  }
  return { jar, headerString: Object.entries(jar).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ') }
}

describe('Round 2 Prompt E Part 2: Graceful SIGTERM shutdown, Docker test skipping, and accurate docs', () => {
  it('E2.1: SIGTERM notifies sockets (server restarting), flushes Yjs snapshots immediately, closes DB & exits cleanly', async (t) => {
    const dbPath = createTempDbPath('collabos-r2-pe2-sigterm')
    t.after(() => cleanupDbFiles(dbPath))

    let srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    let srvStopped = false
    t.after(async () => {
      if (!srvStopped && srv) await srv.stop()
    })

    const gRes = await fetch(`${srv.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'FlushGuest' }),
    })
    const gCookies = extractCookies(gRes)

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: gCookies.headerString,
        'X-CSRF-Token': gCookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'SigtermFlushRoom', mode: 'pairing' }),
    })).json()

    const mainSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: gCookies.headerString } })
    await new Promise(r => { mainSock.once('room-joined', r); mainSock.emit('join-room', { roomId }) })

    const yjsSock = await connectSocket(`${srv.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: gCookies.headerString } })

    // Wait for initial sync via sync-step-1 ack, then push a Y.Doc edit inside the 3s debounce window
    const doc = new Y.Doc()
    await new Promise((resolve) => {
      yjsSock.emit('sync-step-1', Y.encodeStateVector(doc), (update) => {
        if (update) Y.applyUpdate(doc, new Uint8Array(update))
        resolve()
      })
    })

    doc.transact(() => {
      const files = doc.getMap('files')
      let text = null
      for (const [, v] of files.entries()) { text = v; break }
      if (!text) {
        text = new Y.Text()
        files.set('sigfile', text)
        doc.getArray('fileTree').push([{ id: 'sigfile', name: 'sig.js', type: 'file', parentId: null }])
      }
      text.insert(0, 'FLUSH_ON_SIGTERM_MARKER')
    })
    const update = Y.encodeStateAsUpdate(doc)
    yjsSock.emit('sync-update', update)
    await new Promise(r => setTimeout(r, 150))

    // Listen for server-restarting message + disconnect, then send SIGTERM
    let restartNotice = null
    mainSock.once('server-restarting', (d) => { restartNotice = d })
    const discPromise = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 4000)
      mainSock.once('disconnect', () => { clearTimeout(timer); resolve(true) })
    })
    const exitPromise = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 9500)
      srv.child.once('exit', (code) => { clearTimeout(timer); resolve(code) })
    })

    srv.child.kill('SIGTERM')
    const [disconnected, exitCode] = await Promise.all([discPromise, exitPromise])
    srvStopped = true
    mainSock.disconnect()
    yjsSock.disconnect()

    assert.equal(disconnected, true, 'Connected socket must be disconnected on SIGTERM')
    assert.ok(restartNotice && /restart/i.test(restartNotice.message || ''), 'Socket should receive server restarting message on SIGTERM')
    assert.equal(exitCode, 0, `Server should exit cleanly with code 0 on SIGTERM, got ${exitCode}`)

    // Start new server on same DB and confirm snapshot contains FLUSH_ON_SIGTERM_MARKER
    const srv2 = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    t.after(() => srv2.stop())

    const gRes2 = await fetch(`${srv2.baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'FlushVerifier' }),
    })
    const gCookies2 = extractCookies(gRes2)
    const m2 = await connectSocket(srv2.baseUrl, { extraHeaders: { Cookie: gCookies2.headerString } })
    t.after(() => m2.disconnect())
    await new Promise(r => { m2.once('room-joined', r); m2.emit('join-room', { roomId }) })

    const y2 = await connectSocket(`${srv2.baseUrl}/yjs|${roomId}`, { extraHeaders: { Cookie: gCookies2.headerString } })
    t.after(() => y2.disconnect())
    const doc2 = new Y.Doc()
    await new Promise((resolve) => {
      y2.emit('sync-step-1', Y.encodeStateVector(doc2), (upd) => {
        if (upd) Y.applyUpdate(doc2, new Uint8Array(upd))
        resolve()
      })
    })

    const allContent = Array.from(doc2.getMap('files').values()).map(t => t.toString()).join('\n')
    assert.ok(allContent.includes('FLUSH_ON_SIGTERM_MARKER'), 'Yjs snapshot edited right before SIGTERM must be flushed to SQLite')
  })

  it('E2.2: Docker-dependent tests in prompt1.test.js skip cleanly when docker info fails', () => {
    const childEnv = { ...process.env, DOCKER_BIN: 'nonexistent-docker-binary-check' }
    delete childEnv.NODE_TEST_CONTEXT
    const res = spawnSync(
      process.execPath,
      ['--test', '--test-reporter=spec', '--test-name-pattern=^(2\\.|4\\.)', 'tests/prompt1.test.js'],
      {
        cwd: BACKEND_DIR,
        env: childEnv,
        encoding: 'utf8',
        timeout: 30_000,
      }
    )
    assert.equal(res.status, 0, `prompt1.test.js must pass/skip cleanly without Docker.\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`)
    assert.match(res.stdout, /skipped 2/i, `Tests 2 and 4 must report skipped when docker info fails.\nSTDOUT:\n${res.stdout}`)
  })

  it('E2.3: README and PROGRESS.md document the real architecture (roles, modes, sandbox, env vars, single-instance limit)', () => {
    const readme = fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8')
    const progress = fs.readFileSync(path.join(ROOT_DIR, 'PROGRESS.md'), 'utf8')

    for (const term of ['student', 'teacher', 'admin', 'exam', 'TRUST_PROXY', 'RUNNER_URL', 'single-instance']) {
      assert.match(readme, new RegExp(term, 'i'), `README.md must mention ${term}`)
    }
    assert.doesNotMatch(progress, /Piston API/i, 'PROGRESS.md must not describe obsolete Piston API proxy')
    assert.match(progress, /single-instance/i, 'PROGRESS.md must document single-instance limitation')
    assert.match(progress, /httpOnly|cookie/i, 'PROGRESS.md must document current auth/security design')
  })
})

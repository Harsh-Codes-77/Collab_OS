import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import worker from '../../frontend/worker/index.js'
import { startTestServer, createTempDbPath, cleanupDbFiles } from './helpers/testServer.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '../..')

function getUnusedPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
    srv.on('error', reject)
  })
}

describe('Round 7 Prompt U: Edge real IP trust, EDGE_SHARED_SECRET, Worker timeouts, and CSP', () => {
  it('U1: Valid EDGE_SHARED_SECRET trusts x-real-ip, spoofed headers without secret are ignored, rotating XFF is blocked after 10, and distinct IPs keep separate buckets', async (t) => {
    const edgeSecret = 'edge-secret-test-value-at-least-32-chars'
    const dbPath = createTempDbPath('collabos-u1')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      TRUST_PROXY: '1',
      EDGE_SHARED_SECRET: edgeSecret,
      RATE_LIMIT_LOGIN_IP_MAX: '500',
    })
    t.after(() => srv.stop())

    // (b) & (c): Without valid x-collabos-edge, rotating X-Forwarded-For / x-real-ip is ignored and blocked after 10
    const statusesSpoofed = []
    for (let i = 0; i < 14; i++) {
      const res = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `198.51.100.${i + 1}`,
          'X-Real-IP': `198.51.100.${i + 1}`,
          'x-collabos-edge': 'wrong-secret',
        },
        body: JSON.stringify({ identifier: 'target_victim', password: 'wrong' }),
      })
      statusesSpoofed.push(res.status)
    }
    assert.deepEqual(
      statusesSpoofed.slice(0, 10),
      Array(10).fill(401),
      'First 10 wrong guesses must return 401'
    )
    assert.deepEqual(
      statusesSpoofed.slice(10),
      Array(4).fill(429),
      `Guesses 11-14 with rotating spoofed XFF must all return 429, got ${JSON.stringify(statusesSpoofed)}`
    )

    // (a) & (d): Valid EDGE_SHARED_SECRET uses x-real-ip, and two distinct IPs have separate buckets
    for (let i = 0; i < 10; i++) {
      const res = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Real-IP': '203.0.113.10',
          'X-Forwarded-For': `198.51.100.${i + 50}`,
          'x-collabos-edge': edgeSecret,
        },
        body: JSON.stringify({ identifier: 'acct_u1', password: 'wrong' }),
      })
      assert.equal(res.status, 401)
    }
    const blockedIp1 = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Real-IP': '203.0.113.10',
        'x-collabos-edge': edgeSecret,
      },
      body: JSON.stringify({ identifier: 'acct_u1', password: 'wrong' }),
    })
    assert.equal(blockedIp1.status, 429, '11th attempt from 203.0.113.10 must be 429')

    const freshIp2 = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Real-IP': '203.0.113.11',
        'x-collabos-edge': edgeSecret,
      },
      body: JSON.stringify({ identifier: 'acct_u1', password: 'wrong' }),
    })
    assert.equal(freshIp2.status, 401, 'Different x-real-ip with valid edge secret must use its own bucket')
  })

  it('U2: In production with EDGE_SHARED_SECRET, backend rejects /api and /socket.io without valid x-collabos-edge (403 JSON) while leaving GET /health open', async (t) => {
    const edgeSecret = 'prod-edge-secret-key-0123456789abcdef'
    const dbPath = createTempDbPath('collabos-u2')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      NODE_ENV: 'production',
      JWT_SECRET: 'prod-jwt-secret-key-0123456789abcdef012345',
      ADMIN_PASSWORD: 'StrongProdAdmin!123',
      APP_BASE_URL: 'https://collabos-ide.pages.dev',
      EDGE_SHARED_SECRET: edgeSecret,
      AI_EMBED_PROVIDER: 'local-hash',
    })
    t.after(() => srv.stop())

    const healthNoSecret = await fetch(`${srv.baseUrl}/health`)
    assert.equal(healthNoSecret.status, 200, 'GET /health must stay accessible without edge secret')

    const apiNoSecret = await fetch(`${srv.baseUrl}/api/auth/csrf`)
    assert.equal(apiNoSecret.status, 403, '/api/auth/csrf without x-collabos-edge must return 403')
    const apiBody = await apiNoSecret.json()
    assert.ok(apiBody.error)

    const apiWithSecret = await fetch(`${srv.baseUrl}/api/auth/csrf`, {
      headers: { 'x-collabos-edge': edgeSecret, 'x-real-ip': '203.0.113.20' },
    })
    assert.equal(apiWithSecret.status, 200)

    const socketNoSecret = await fetch(`${srv.baseUrl}/socket.io/?EIO=4&transport=polling`)
    assert.equal(socketNoSecret.status, 403, '/socket.io without x-collabos-edge must return 403 JSON')
    const sockBody = await socketNoSecret.json()
    assert.ok(sockBody.error)

    const socketWithSecret = await fetch(`${srv.baseUrl}/socket.io/?EIO=4&transport=polling`, {
      headers: { 'x-collabos-edge': edgeSecret, 'x-real-ip': '203.0.113.20' },
    })
    assert.equal(socketWithSecret.status, 200)
  })

  it('U3 & U1-worker: Worker strips spoofed IP headers, injects cf-connecting-ip + edge secret, and returns JSON 502/504 on backend failure or timeout', async (t) => {
    const receivedHeaders = []
    const echoServer = http.createServer((req, res) => {
      receivedHeaders.push({ ...req.headers })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
    })
    await new Promise((r) => echoServer.listen(0, '127.0.0.1', r))
    t.after(() => {
      echoServer.closeAllConnections?.()
      echoServer.close()
    })
    const echoPort = echoServer.address().port

    const cleanRes = await worker.fetch(
      new Request('https://collabos-ide.pages.dev/api/health', {
        headers: {
          'cf-connecting-ip': '198.51.100.77',
          'x-forwarded-for': '1.2.3.4',
          'x-real-ip': '5.6.7.8',
          forwarded: 'for=9.9.9.9',
          'x-collabos-edge': 'spoofed',
        },
      }),
      {
        BACKEND_ORIGIN: `http://127.0.0.1:${echoPort}`,
        EDGE_SHARED_SECRET: 'real-worker-secret',
      }
    )
    assert.equal(cleanRes.status, 200)
    assert.equal(receivedHeaders.length, 1)
    assert.equal(receivedHeaders[0]['x-real-ip'], '198.51.100.77')
    assert.equal(receivedHeaders[0]['x-forwarded-for'], '198.51.100.77')
    assert.equal(receivedHeaders[0].forwarded, undefined)
    assert.equal(receivedHeaders[0]['cf-connecting-ip'], undefined)
    assert.equal(receivedHeaders[0]['x-collabos-edge'], 'real-worker-secret')

    // Dead port -> JSON 502
    const deadPort = await getUnusedPort()
    const badRes = await worker.fetch(
      new Request('https://collabos-ide.pages.dev/api/auth/login', { method: 'POST', body: '{}' }),
      { BACKEND_ORIGIN: `http://127.0.0.1:${deadPort}` }
    )
    assert.equal(badRes.status, 502)
    assert.deepEqual(await badRes.json(), { error: 'Server is unreachable. Please try again.' })

    // Slow/hanging backend -> JSON 504 on timeout
    const slowServer = http.createServer((_req, res) => {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200)
          res.end('late')
        }
      }, 600)
    })
    await new Promise((r) => slowServer.listen(0, '127.0.0.1', r))
    t.after(() => {
      slowServer.closeAllConnections?.()
      slowServer.close()
    })
    const slowPort = slowServer.address().port
    const timeoutRes = await worker.fetch(
      new Request('https://collabos-ide.pages.dev/api/health'),
      { BACKEND_ORIGIN: `http://127.0.0.1:${slowPort}`, PROXY_TIMEOUT_MS: '60' }
    )
    assert.equal(timeoutRes.status, 504)
    const timeoutBody = await timeoutRes.json()
    assert.ok(timeoutBody.error)
  })

  it('W2: Worker and _headers enforce strict Content-Security-Policy beyond frame-ancestors', async () => {
    const headersFile = fs.readFileSync(path.join(ROOT_DIR, 'frontend/public/_headers'), 'utf8')
    assert.match(headersFile, /default-src 'self'/)
    assert.match(headersFile, /object-src 'none'/)
    assert.match(headersFile, /base-uri 'self'/)
    assert.match(headersFile, /worker-src 'self' blob:/)

    const assetRes = await worker.fetch(
      new Request('https://collabos-ide.pages.dev/'),
      {
        ASSETS: {
          fetch: async () => new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } }),
        },
      }
    )
    const csp = assetRes.headers.get('content-security-policy') || ''
    assert.match(csp, /default-src 'self'/)
    assert.match(csp, /object-src 'none'/)
    assert.match(csp, /base-uri 'self'/)
    assert.match(csp, /frame-ancestors 'self'/)
  })
})

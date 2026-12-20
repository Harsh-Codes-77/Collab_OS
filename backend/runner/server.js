import 'dotenv/config'
import http from 'http'
import crypto from 'crypto'
import { executeCode, runTestCases, checkLocalDockerAvailable } from '../execution.js'

const PORT = parseInt(process.env.RUNNER_PORT || '5050', 10)
const HOST = process.env.RUNNER_HOST || '127.0.0.1'
const SECRET = process.env.RUNNER_SECRET || ''
const REQUIRE_HEALTH_AUTH = ['1', 'true'].includes(String(process.env.RUNNER_REQUIRE_HEALTH_AUTH || '').toLowerCase())
const MAX_CONCURRENT = Math.max(1, parseInt(process.env.RUNNER_MAX_CONCURRENT || '4', 10) || 4)
let activeRuns = 0

if (!SECRET || SECRET.length < 16) {
  console.error('FATAL: RUNNER_SECRET must be set (at least 16 chars) on the runner host.')
  process.exit(1)
}

// Force local Docker mode inside the runner service itself so it never loops back to RUNNER_URL
delete process.env.RUNNER_URL

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length !== b.length) return false
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > maxBytes) {
        reject(new Error('Payload too large'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch {
        reject(new Error('Invalid JSON'))
      }
    })
    req.on('error', reject)
  })
}

const server = http.createServer(async (req, res) => {
  const auth = req.headers.authorization || ''
  const isAuthorized = safeEqual(auth, `Bearer ${SECRET}`)

  if (req.method === 'GET' && req.url === '/health') {
    if (REQUIRE_HEALTH_AUTH && !isAuthorized) {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Unauthorized runner request' }))
      return
    }
    const dockerOk = await checkLocalDockerAvailable()
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: dockerOk, executionAvailable: dockerOk }))
    return
  }

  if (!isAuthorized) {
    res.writeHead(401, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'Unauthorized runner request' }))
    return
  }

  if (activeRuns >= MAX_CONCURRENT) {
    res.writeHead(429, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'Runner capacity reached, please retry shortly' }))
    return
  }

  activeRuns++
  try {
    if (req.method === 'POST' && req.url === '/execute') {
      const body = await readJsonBody(req)
      const result = await executeCode({
        code: body.code,
        language: body.language,
        stdin: body.stdin,
      })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(result))
      return
    }

    if (req.method === 'POST' && req.url === '/run-tests') {
      const body = await readJsonBody(req, 2 * 1024 * 1024)
      const result = await runTestCases({
        code: body.code,
        language: body.language,
        testCases: body.testCases,
        includeHiddenDetails: !!body.includeHiddenDetails,
      })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(result))
      return
    }

    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'Not found' }))
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: err.message }))
  } finally {
    activeRuns = Math.max(0, activeRuns - 1)
  }
})

server.listen(PORT, HOST, () => {
  console.log(`CollabOS isolated runner listening on ${HOST}:${PORT} (maxConcurrent=${MAX_CONCURRENT})`)
})

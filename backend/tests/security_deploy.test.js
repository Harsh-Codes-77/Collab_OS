import test from 'node:test'
import assert from 'node:assert/strict'
import { startTestServer } from './helpers/testServer.js'

test('Security headers, error handler, and cookie hardening for production deploy', async (t) => {
  const srv = await startTestServer({
    TRUST_PROXY: '1',
    COOKIE_SAMESITE: 'lax',
  })
  t.after(async () => {
    await srv.stop()
  })

  // 1. Security headers present and X-Powered-By disabled on /api/health
  const healthRes = await fetch(`${srv.baseUrl}/api/health`, {
    headers: { 'X-Forwarded-Proto': 'https' },
  })
  assert.equal(healthRes.status, 200)
  assert.equal(healthRes.headers.get('x-powered-by'), null)
  assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin')
  assert.equal(healthRes.headers.get('x-frame-options'), 'DENY')
  assert.match(healthRes.headers.get('content-security-policy') || '', /frame-ancestors 'self'/)
  assert.match(healthRes.headers.get('permissions-policy') || '', /camera=\(self\)/)

  // 2. Malformed JSON returns JSON 400 (no HTML/stack trace leak)
  const badJsonRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"broken": ',
  })
  assert.equal(badJsonRes.status, 400)
  const badJsonBody = await badJsonRes.json()
  assert.match(badJsonBody.error, /Malformed JSON/i)
  assert.equal(badJsonBody.stack, undefined)

  // 3. Logout clears auth cookies with matching path and flags
  const csrfRes = await fetch(`${srv.baseUrl}/api/auth/csrf`)
  assert.equal(csrfRes.status, 200)
  const setCookies = csrfRes.headers.getSetCookie?.() || []
  assert.ok(setCookies.some((c) => c.startsWith('collabos_csrf=') && c.includes('SameSite=Lax')))

  const logoutRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
    method: 'POST',
  })
  assert.equal(logoutRes.status, 200)
  const clearedCookies = logoutRes.headers.getSetCookie?.() || []
  assert.ok(clearedCookies.some((c) => c.startsWith('collabos_auth=;') && c.includes('SameSite=Lax')))
  assert.ok(clearedCookies.some((c) => c.startsWith('collabos_csrf=;') && c.includes('SameSite=Lax')))
})

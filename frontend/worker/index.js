const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

const SPOOFABLE_PROXY_HEADERS = [
  'x-forwarded-for',
  'x-real-ip',
  'forwarded',
  'cf-connecting-ip',
  'x-collabos-edge',
]

export const STRICT_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data: blob:",
  "font-src 'self' data: https://fonts.gstatic.com https://cdn.jsdelivr.net",
  "worker-src 'self' blob:",
  "connect-src 'self' wss: ws:",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "object-src 'none'",
].join('; ')

function applyForwardHeaders(headers, request, url, env) {
  const cfConnectingIp = String(request.headers.get('cf-connecting-ip') || '').trim()
  for (const h of SPOOFABLE_PROXY_HEADERS) {
    headers.delete(h)
  }
  if (cfConnectingIp) {
    headers.set('x-forwarded-for', cfConnectingIp)
    headers.set('x-real-ip', cfConnectingIp)
  }
  const edgeSecret = String(env?.EDGE_SHARED_SECRET || '').trim()
  if (edgeSecret) {
    headers.set('x-collabos-edge', edgeSecret)
  }
  headers.set('x-forwarded-host', url.host)
  headers.set('x-forwarded-proto', url.protocol.replace(':', ''))
  if (!headers.has('origin') && url.origin) {
    headers.set('origin', url.origin)
  }
}

function addSecurityHeaders(headers, pathname, env) {
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  headers.set('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()')
  if (!pathname.startsWith('/embed/') && !pathname.startsWith('/api/')) {
    headers.set('X-Frame-Options', 'DENY')
    const cspHeader = env?.CSP_REPORT_ONLY === '1'
      ? 'Content-Security-Policy-Report-Only'
      : 'Content-Security-Policy'
    headers.set(cspHeader, STRICT_CSP)
  }
}

export default {
  async fetch(request, env = {}) {
    const url = new URL(request.url)

    if (
      url.pathname === '/api' ||
      url.pathname.startsWith('/api/') ||
      url.pathname.startsWith('/socket.io') ||
      url.pathname === '/health'
    ) {
      const backendOrigin = String(env.BACKEND_ORIGIN || '').trim().replace(/\/+$/, '')
      if (!backendOrigin) {
        return Response.json(
          { error: 'BACKEND_ORIGIN is not configured on this Worker.' },
          { status: 503 }
        )
      }

      const targetUrl = new URL(url.pathname + url.search, backendOrigin)
      const isWsUpgrade = (request.headers.get('upgrade') || '').toLowerCase() === 'websocket'

      if (isWsUpgrade) {
        const wsReq = new Request(targetUrl.toString(), request)
        applyForwardHeaders(wsReq.headers, request, url, env)
        return fetch(wsReq)
      }

      const fwdHeaders = new Headers(request.headers)
      applyForwardHeaders(fwdHeaders, request, url, env)

      const timeoutMs = Math.max(20, Number(env.PROXY_TIMEOUT_MS) || 30_000)
      const controller = new AbortController()
      const timeoutId = setTimeout(() => {
        controller.abort(new DOMException('Backend request timed out', 'TimeoutError'))
      }, timeoutMs)

      let upstreamRes
      try {
        const upstreamReq = new Request(targetUrl.toString(), {
          method: request.method,
          headers: fwdHeaders,
          body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
          redirect: 'manual',
          signal: controller.signal,
        })
        upstreamRes = await fetch(upstreamReq)
      } catch (err) {
        clearTimeout(timeoutId)
        const isTimeout = err?.name === 'AbortError' || err?.name === 'TimeoutError'
        if (isTimeout) {
          return Response.json(
            { error: 'Server timed out. Please try again.' },
            { status: 504 }
          )
        }
        return Response.json(
          { error: 'Server is unreachable. Please try again.' },
          { status: 502 }
        )
      } finally {
        clearTimeout(timeoutId)
      }

      const resHeaders = new Headers()
      for (const [k, v] of upstreamRes.headers.entries()) {
        const lower = k.toLowerCase()
        if (lower === 'set-cookie' || HOP_BY_HOP.has(lower)) continue
        resHeaders.append(k, v)
      }
      const setCookies = typeof upstreamRes.headers.getSetCookie === 'function'
        ? upstreamRes.headers.getSetCookie()
        : []
      for (const sc of setCookies) {
        resHeaders.append('Set-Cookie', sc.replace(/;\s*domain=[^;]+/gi, ''))
      }
      addSecurityHeaders(resHeaders, url.pathname, env)
      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        headers: resHeaders,
      })
    }

    const assetRes = await env.ASSETS.fetch(request)
    const resHeaders = new Headers(assetRes.headers)
    addSecurityHeaders(resHeaders, url.pathname, env)
    return new Response(assetRes.body, {
      status: assetRes.status,
      statusText: assetRes.statusText,
      headers: resHeaders,
    })
  },
}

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

function addSecurityHeaders(headers, pathname) {
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  headers.set('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()')
  if (!pathname.startsWith('/embed/') && !pathname.startsWith('/api/')) {
    headers.set('X-Frame-Options', 'DENY')
    headers.set('Content-Security-Policy', "frame-ancestors 'self'")
  }
}

export default {
  async fetch(request, env) {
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
        return fetch(new Request(targetUrl.toString(), request))
      }

      const fwdHeaders = new Headers(request.headers)
      fwdHeaders.set('x-forwarded-host', url.host)
      fwdHeaders.set('x-forwarded-proto', url.protocol.replace(':', ''))
      if (!fwdHeaders.has('origin') && url.origin) {
        fwdHeaders.set('origin', url.origin)
      }

      const upstreamReq = new Request(targetUrl.toString(), {
        method: request.method,
        headers: fwdHeaders,
        body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
        redirect: 'manual',
      })

      const upstreamRes = await fetch(upstreamReq)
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
      addSecurityHeaders(resHeaders, url.pathname)
      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        headers: resHeaders,
      })
    }

    const assetRes = await env.ASSETS.fetch(request)
    const resHeaders = new Headers(assetRes.headers)
    addSecurityHeaders(resHeaders, url.pathname)
    return new Response(assetRes.body, {
      status: assetRes.status,
      statusText: assetRes.statusText,
      headers: resHeaders,
    })
  },
}

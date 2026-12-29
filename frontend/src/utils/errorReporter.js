export function redactClientText(input, maxLen = 400) {
  if (input == null) return ''
  let out = String(input)
  out = out.replace(/sk-or-v1-[A-Za-z0-9_-]{8,}/gi, '[REDACTED_KEY]')
  out = out.replace(/\bsk-[A-Za-z0-9_-]{8,}/gi, '[REDACTED_KEY]')
  out = out.replace(/\bgsk_[A-Za-z0-9_-]{8,}/gi, '[REDACTED_KEY]')
  out = out.replace(/\beyJ[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\b/g, '[REDACTED_JWT]')
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+/gi, '$1[REDACTED]')
  out = out.replace(/\b(password|passwd|secret|token|apikey|api_key|cookie|authorization|collabos_auth|collabos_csrf)\s*([=:])\s*([^\s&"';,]+)/gi, '$1$2[REDACTED]')
  return out.slice(0, maxLen)
}

export function buildSafeErrorPayload(err, context = {}) {
  const rawRoute = context?.route || (typeof window !== 'undefined' ? window.location?.pathname : undefined)
  const route = rawRoute ? String(rawRoute).split('?')[0].slice(0, 160) : undefined
  const source = context?.source ? String(context.source).slice(0, 48) : 'frontend'
  const componentStack = context?.componentStack
    ? redactClientText(String(context.componentStack).split('\n').slice(0, 5).join('\n'), 500)
    : undefined

  return {
    source,
    name: redactClientText(err?.name || 'Error', 80),
    message: redactClientText(err?.message || (typeof err === 'string' ? err : 'Unexpected UI error'), 320),
    ...(route ? { route } : {}),
    ...(componentStack ? { componentStack } : {}),
    timestamp: new Date().toISOString(),
  }
}

export async function reportFrontendError(err, opts = {}) {
  const envUrl = typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_ERROR_REPORT_URL
    : undefined
  const endpoint = String(opts.endpoint ?? envUrl ?? '').trim()
  if (!endpoint) return { sent: false, reason: 'disabled' }

  const payload = buildSafeErrorPayload(err, opts.context)
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    })
    return { sent: res.ok, status: res.status }
  } catch {
    return { sent: false, reason: 'network_error' }
  }
}

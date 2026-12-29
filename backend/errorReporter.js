const SAFE_KEY_PATTERNS = [
  /sk-or-v1-[A-Za-z0-9_-]{8,}/gi,
  /\bsk-[A-Za-z0-9_-]{8,}/gi,
  /\bgsk_[A-Za-z0-9_-]{8,}/gi,
  /\beyJ[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\b/g,
  /(Bearer\s+)[A-Za-z0-9._~+/-]+/gi,
  /\b(password|passwd|secret|token|apikey|api_key|cookie|authorization|collabos_auth|collabos_csrf)\s*([=:])\s*([^\s&"';,]+)/gi,
]

export function redactSensitiveText(input, maxLen = 400) {
  if (input == null) return ''
  let out = String(input)
  out = out.replace(SAFE_KEY_PATTERNS[0], '[REDACTED_KEY]')
  out = out.replace(SAFE_KEY_PATTERNS[1], '[REDACTED_KEY]')
  out = out.replace(SAFE_KEY_PATTERNS[2], '[REDACTED_KEY]')
  out = out.replace(SAFE_KEY_PATTERNS[3], '[REDACTED_JWT]')
  out = out.replace(SAFE_KEY_PATTERNS[4], '$1[REDACTED]')
  out = out.replace(SAFE_KEY_PATTERNS[5], '$1$2[REDACTED]')
  return out.slice(0, maxLen)
}

export function buildBackendErrorPayload(kind, err, meta = {}) {
  const rawMessage = err?.message || (typeof err === 'string' ? err : 'Unexpected server error')
  const rawStack = typeof err?.stack === 'string' ? err.stack.split('\n').slice(0, 4).join('\n') : ''
  const route = meta.route ? String(meta.route).split('?')[0].slice(0, 160) : undefined
  const method = meta.method ? String(meta.method).slice(0, 16) : undefined
  const status = typeof meta.status === 'number' ? meta.status : undefined
  const roomId = meta.roomId ? String(meta.roomId).slice(0, 64) : undefined

  return {
    source: 'backend',
    kind: String(kind || 'server_error').slice(0, 64),
    name: redactSensitiveText(err?.name || 'Error', 80),
    message: redactSensitiveText(rawMessage, 320),
    stackSummary: rawStack ? redactSensitiveText(rawStack, 500) : undefined,
    ...(route ? { route } : {}),
    ...(method ? { method } : {}),
    ...(status ? { status } : {}),
    ...(roomId ? { roomId } : {}),
    timestamp: new Date().toISOString(),
  }
}

export async function reportBackendError(kind, err, meta = {}, options = {}) {
  const webhookUrl = String(options.endpoint ?? process.env.ERROR_REPORT_WEBHOOK_URL ?? '').trim()
  if (!webhookUrl) return { sent: false, reason: 'disabled' }

  const payload = buildBackendErrorPayload(kind, err, meta)
  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3000),
    })
    return { sent: res.ok, status: res.status }
  } catch {
    return { sent: false, reason: 'network_error' }
  }
}

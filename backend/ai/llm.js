import Anthropic from '@anthropic-ai/sdk'

const DEFAULT_ANTHROPIC_MODEL = 'claude-3-5-haiku-latest'
const DEFAULT_OPENROUTER_MODEL = 'openrouter/free'
const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini'

function sanitizeProviderError(err) {
  let raw = String(err?.message || 'AI provider error')
  try {
    const parsed = JSON.parse(raw)
    if (parsed?.error?.message) raw = String(parsed.error.message)
    else if (parsed?.message) raw = String(parsed.message)
  } catch {}
  return raw
    .replace(/sk-(?:ant|or-v1|proj|live|test)?-[A-Za-z0-9_-]+/g, '[redacted]')
    .replace(/gsk_[A-Za-z0-9_-]+/g, '[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
}

function resolveAiConfig() {
  const explicit = (process.env.AI_PROVIDER || '').trim().toLowerCase()
  const openRouterKey = (process.env.OPENROUTER_API_KEY || '').trim()
  const openAiCompatKey = (process.env.AI_API_KEY || process.env.OPENAI_API_KEY || '').trim()
  const anthropicKey = (process.env.ANTHROPIC_API_KEY || '').trim()
  const customBaseUrl = (process.env.AI_BASE_URL || '').trim().replace(/\/+$/, '')

  let provider = explicit
  if (!provider) {
    if (openRouterKey) provider = 'openrouter'
    else if (openAiCompatKey) provider = 'openai-compatible'
    else if (anthropicKey) provider = 'anthropic'
  }

  if (provider === 'openrouter') {
    const apiKey = openRouterKey || openAiCompatKey
    if (!apiKey) return null
    return {
      provider: 'openrouter',
      apiKey,
      baseURL: customBaseUrl || 'https://openrouter.ai/api/v1',
      model: (process.env.AI_MODEL || DEFAULT_OPENROUTER_MODEL).trim() || DEFAULT_OPENROUTER_MODEL,
    }
  }

  if (provider === 'openai' || provider === 'openai-compatible' || provider === 'groq') {
    const apiKey = openAiCompatKey || openRouterKey
    if (!apiKey) return null
    return {
      provider: 'openai-compatible',
      apiKey,
      baseURL: customBaseUrl || (provider === 'groq' ? 'https://api.groq.com/openai/v1' : 'https://api.openai.com/v1'),
      model: (process.env.AI_MODEL || DEFAULT_OPENAI_MODEL).trim() || DEFAULT_OPENAI_MODEL,
    }
  }

  if (provider === 'anthropic' && anthropicKey) {
    return {
      provider: 'anthropic',
      apiKey: anthropicKey,
      baseURL: (process.env.ANTHROPIC_BASE_URL || customBaseUrl).trim(),
      model: (process.env.AI_MODEL || DEFAULT_ANTHROPIC_MODEL).trim() || DEFAULT_ANTHROPIC_MODEL,
    }
  }

  return null
}

export function isAiConfigured() {
  return Boolean(resolveAiConfig()?.apiKey)
}

async function askAnthropic(cfg, { system, messages, maxTokens, signal, onChunk }) {
  const client = new Anthropic({
    apiKey: cfg.apiKey,
    ...(cfg.baseURL ? { baseURL: cfg.baseURL } : {}),
  })

  let fullText = ''
  const stream = client.messages.stream(
    {
      model: cfg.model,
      max_tokens: maxTokens,
      ...(system ? { system } : {}),
      messages,
    },
    signal ? { signal } : undefined
  )

  stream.on('text', (delta) => {
    if (typeof delta === 'string' && delta.length > 0) {
      fullText += delta
      if (typeof onChunk === 'function') onChunk(delta)
    }
  })

  const finalMsg = await stream.finalMessage()
  return {
    text: fullText,
    usage: {
      tokensIn: Number(finalMsg?.usage?.input_tokens || 0),
      tokensOut: Number(finalMsg?.usage?.output_tokens || 0),
    },
  }
}

async function askOpenAiCompatible(cfg, { system, messages, maxTokens, signal, onChunk }) {
  const formattedMessages = [
    ...(system ? [{ role: 'system', content: system }] : []),
    ...messages,
  ]

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${cfg.apiKey}`,
    ...(cfg.provider === 'openrouter'
      ? {
          'HTTP-Referer': process.env.AI_SITE_URL || 'https://collabos.local',
          'X-Title': 'CollabOS',
        }
      : {}),
  }

  const sendChatRequest = (modelName) => fetch(`${cfg.baseURL}/chat/completions`, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      model: modelName,
      messages: formattedMessages,
      max_tokens: maxTokens,
      stream: true,
      stream_options: { include_usage: true },
    }),
  })

  let res = await sendChatRequest(cfg.model)
  if (!res.ok && cfg.provider === 'openrouter' && (res.status === 404 || res.status === 429) && cfg.model !== 'openrouter/free') {
    await res.body?.cancel?.().catch(() => {})
    res = await sendChatRequest('openrouter/free')
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    const err = new Error(errText || `AI provider returned HTTP ${res.status}`)
    err.status = res.status
    throw err
  }

  const contentType = res.headers.get('content-type') || ''
  if (!contentType.includes('text/event-stream') && res.body) {
    const data = await res.json().catch(() => ({}))
    const text = String(data?.choices?.[0]?.message?.content || '')
    if (text && typeof onChunk === 'function') onChunk(text)
    return {
      text,
      usage: {
        tokensIn: Number(data?.usage?.prompt_tokens || 0),
        tokensOut: Number(data?.usage?.completion_tokens || 0),
      },
    }
  }

  let fullText = ''
  let tokensIn = 0
  let tokensOut = 0
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const onAbort = () => {
    try { reader.cancel().catch(() => {}) } catch {}
  }
  if (signal) {
    if (signal.aborted) {
      onAbort()
      throw signal.reason || new DOMException('Aborted', 'AbortError')
    }
    signal.addEventListener('abort', onAbort, { once: true })
  }

  try {
    while (true) {
      if (signal?.aborted) {
        throw signal.reason || new DOMException('Aborted', 'AbortError')
      }
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() || ''

      for (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line.startsWith('data:')) continue
        const payload = line.slice(5).trim()
        if (!payload || payload === '[DONE]') continue
        let parsed
        try {
          parsed = JSON.parse(payload)
        } catch {
          continue
        }
        const delta = parsed?.choices?.[0]?.delta?.content
        if (typeof delta === 'string' && delta.length > 0) {
          fullText += delta
          if (typeof onChunk === 'function') onChunk(delta)
        }
        if (parsed?.usage) {
          if (parsed.usage.prompt_tokens != null) tokensIn = Number(parsed.usage.prompt_tokens) || 0
          if (parsed.usage.completion_tokens != null) tokensOut = Number(parsed.usage.completion_tokens) || 0
        }
      }
    }
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort)
  }

  return {
    text: fullText,
    usage: { tokensIn, tokensOut },
  }
}

/**
 * Ask the configured AI provider (OpenRouter, OpenAI-compatible, or Anthropic).
 * Reads provider keys, base URLs, and model names strictly from environment variables.
 * Enforces a 60-second provider timeout on every call including stream reads.
 */
export async function askModel({ system, messages, maxTokens = 1024, signal, onChunk }) {
  const cfg = resolveAiConfig()
  if (!cfg) {
    const err = new Error('AI is not enabled')
    err.code = 'AI_NOT_CONFIGURED'
    throw err
  }

  const timeoutMs = Math.max(100, Number(process.env.AI_PROVIDER_TIMEOUT_MS) || 60_000)
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal

  try {
    if (cfg.provider === 'anthropic') {
      return await askAnthropic(cfg, { system, messages, maxTokens, signal: combinedSignal, onChunk })
    }
    return await askOpenAiCompatible(cfg, { system, messages, maxTokens, signal: combinedSignal, onChunk })
  } catch (err) {
    if (signal?.aborted) {
      const abortErr = new Error('AI request cancelled')
      abortErr.name = 'AbortError'
      abortErr.code = 'AI_CANCELLED'
      throw abortErr
    }
    if (timeoutSignal.aborted || err?.name === 'TimeoutError') {
      const toErr = new Error(`AI provider timed out after ${timeoutMs}ms`)
      toErr.code = 'AI_TIMEOUT'
      toErr.status = 504
      throw toErr
    }
    const clean = new Error(sanitizeProviderError(err))
    clean.status = err?.status || 502
    throw clean
  }
}

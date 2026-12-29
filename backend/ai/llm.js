import Anthropic from '@anthropic-ai/sdk'

const DEFAULT_ANTHROPIC_MODEL = 'claude-haiku-4-5-20251001'
const DEFAULT_OPENROUTER_MODEL = 'openrouter/free'
const DEFAULT_TEST_OPENROUTER_MODEL = 'meta-llama/llama-3.3-70b-instruct'
const OPENROUTER_FAST_FREE_MODELS = [
  'nvidia/nemotron-3.5-super-vl:free',
  'google/gemma-4-26b-a4b-it:free',
  'openrouter/free',
]
const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini'
const DEFAULT_GROQ_MODEL = 'llama-3.1-8b-instant'

export function isFreeFallbackEnabled() {
  const v = String(process.env.AI_ALLOW_FREE_FALLBACK || '').trim().toLowerCase()
  return v === '1' || v === 'true'
}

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

export function resolveAiConfig() {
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
    const envModel = (process.env.AI_MODEL || '').trim()
    let resolvedModel = envModel
    if (!resolvedModel) {
      if (isFreeFallbackEnabled()) {
        resolvedModel = DEFAULT_OPENROUTER_MODEL
      } else if (process.env.NODE_ENV === 'test') {
        resolvedModel = DEFAULT_TEST_OPENROUTER_MODEL
      } else {
        return null
      }
    }
    return {
      provider: 'openrouter',
      displayName: (process.env.AI_PROVIDER_NAME || '').trim() || 'OpenRouter',
      apiKey,
      baseURL: customBaseUrl || 'https://openrouter.ai/api/v1',
      model: resolvedModel,
    }
  }

  if (provider === 'openai' || provider === 'openai-compatible' || provider === 'groq') {
    const apiKey = openAiCompatKey || openRouterKey
    if (!apiKey) return null
    const defaultModel = provider === 'groq' ? DEFAULT_GROQ_MODEL : DEFAULT_OPENAI_MODEL
    const displayName = (process.env.AI_PROVIDER_NAME || '').trim() || (provider === 'groq' ? 'Groq' : 'OpenAI-compatible provider')
    return {
      provider: 'openai-compatible',
      explicitProvider: provider,
      displayName,
      apiKey,
      baseURL: customBaseUrl || (provider === 'groq' ? 'https://api.groq.com/openai/v1' : 'https://api.openai.com/v1'),
      model: (process.env.AI_MODEL || defaultModel).trim() || defaultModel,
    }
  }

  if (provider === 'anthropic' && anthropicKey) {
    return {
      provider: 'anthropic',
      displayName: (process.env.AI_PROVIDER_NAME || '').trim() || 'Anthropic',
      apiKey: anthropicKey,
      baseURL: (process.env.ANTHROPIC_BASE_URL || customBaseUrl).trim(),
      model: (process.env.AI_MODEL || DEFAULT_ANTHROPIC_MODEL).trim() || DEFAULT_ANTHROPIC_MODEL,
    }
  }

  return null
}

export function getAiNoticeVersion() {
  return (process.env.AI_NOTICE_VERSION || '2026-12-v2').trim() || '2026-12-v2'
}

export function getPublicProviderName() {
  const custom = (process.env.AI_PROVIDER_NAME || '').trim()
  if (custom) return custom
  const cfg = resolveAiConfig()
  if (cfg?.displayName) return cfg.displayName
  const explicit = (process.env.AI_PROVIDER || '').trim().toLowerCase()
  if (explicit === 'openrouter') return 'OpenRouter'
  if (explicit === 'anthropic') return 'Anthropic'
  if (explicit === 'groq') return 'Groq'
  if (explicit === 'openai' || explicit === 'openai-compatible') return 'OpenAI-compatible provider'
  return 'Not configured'
}

export function getPublicAiDetails() {
  const cfg = resolveAiConfig()
  const explicit = (process.env.AI_PROVIDER || '').trim().toLowerCase()
  const envModel = (process.env.AI_MODEL || '').trim()
  return {
    provider: cfg?.provider || explicit || null,
    providerName: getPublicProviderName(),
    model: cfg?.model || envModel || null,
    freeFallbackEnabled: isFreeFallbackEnabled(),
  }
}

export function validateAiConfig() {
  const cfg = resolveAiConfig()
  const rawModel = (process.env.AI_MODEL || '').trim()
  if (!cfg || !rawModel) return

  const lower = rawModel.toLowerCase()
  if (cfg.provider === 'anthropic') {
    if (!lower.startsWith('claude-') || lower.includes('/')) {
      throw new Error(`FATAL: AI_MODEL "${rawModel}" does not match AI_PROVIDER=anthropic (expected a claude-* model).`)
    }
  } else if (cfg.provider === 'openrouter') {
    if (lower.startsWith('claude-') || (lower.startsWith('gpt-') && !lower.includes('/'))) {
      throw new Error(`FATAL: AI_MODEL "${rawModel}" does not match AI_PROVIDER=openrouter (expected vendor/model or openrouter/free).`)
    }
  } else if (cfg.explicitProvider === 'openai' || cfg.explicitProvider === 'groq') {
    if (lower.startsWith('openrouter/') || lower.startsWith('claude-')) {
      throw new Error(`FATAL: AI_MODEL "${rawModel}" does not match AI_PROVIDER=${cfg.explicitProvider}.`)
    }
  }
}

export function isAiConfigured() {
  return Boolean(resolveAiConfig()?.apiKey)
}

async function askAnthropic(cfg, { system, messages, maxTokens, signal, onChunk, onActivity }) {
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

  stream.on?.('streamEvent', () => {
    if (typeof onActivity === 'function') onActivity()
  })

  stream.on('text', (delta) => {
    if (typeof onActivity === 'function') onActivity()
    if (typeof delta === 'string' && delta.length > 0) {
      fullText += delta
      if (typeof onChunk === 'function') onChunk(delta)
    }
  })

  const finalMsg = await stream.finalMessage()
  if (typeof onActivity === 'function') onActivity()
  return {
    text: fullText,
    modelUsed: String(finalMsg?.model || cfg.model || ''),
    fallbackUsed: false,
    usage: {
      tokensIn: Number(finalMsg?.usage?.input_tokens || 0),
      tokensOut: Number(finalMsg?.usage?.output_tokens || 0),
    },
  }
}

async function askOpenAiCompatible(cfg, { system, messages, maxTokens, signal, onChunk, onActivity, onMeta }) {
  const formattedMessages = [
    ...(system ? [{ role: 'system', content: system }] : []),
    ...messages,
  ]
  const allowFreeFallback = isFreeFallbackEnabled()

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

  const sendChatRequest = (modelName, { disableReasoning = true, useFastModels = false } = {}) => {
    const bodyPayload = {
      model: modelName,
      messages: formattedMessages,
      max_tokens: maxTokens,
      stream: true,
      stream_options: { include_usage: true },
    }
    if (cfg.provider === 'openrouter') {
      if (allowFreeFallback && useFastModels && modelName === 'openrouter/free') {
        bodyPayload.models = OPENROUTER_FAST_FREE_MODELS
      }
      if (disableReasoning) {
        bodyPayload.reasoning = { effort: 'none', exclude: true }
      }
    }
    return fetch(`${cfg.baseURL}/chat/completions`, {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify(bodyPayload),
    })
  }

  const readProviderStream = async (res, requestedModel, fallbackUsed, { emitChunks = true } = {}) => {
    let actualModel = requestedModel
    const reportMeta = (m) => {
      if (m && typeof m === 'string') actualModel = m
      if (typeof onMeta === 'function') onMeta({ modelUsed: actualModel, fallbackUsed })
    }
    reportMeta(actualModel)

    const contentType = res.headers.get('content-type') || ''
    if (!contentType.includes('text/event-stream') && res.body) {
      const data = await res.json().catch(() => ({}))
      if (typeof onActivity === 'function') onActivity()
      if (data?.model) reportMeta(String(data.model))
      const text = String(data?.choices?.[0]?.message?.content || '')
      if (text && emitChunks && typeof onChunk === 'function') onChunk(text)
      return {
        text,
        modelUsed: actualModel,
        fallbackUsed,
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
        if (typeof onActivity === 'function') onActivity()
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
          if (parsed?.model) reportMeta(String(parsed.model))
          const delta = parsed?.choices?.[0]?.delta?.content
          if (typeof delta === 'string' && delta.length > 0) {
            fullText += delta
            if (emitChunks && typeof onChunk === 'function') onChunk(delta)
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
      modelUsed: actualModel,
      fallbackUsed,
      usage: { tokensIn, tokensOut },
    }
  }

  const executeAttempt = async (modelName, opts) => {
    let res = await sendChatRequest(modelName, opts)
    if (!res.ok && res.status === 400 && opts.disableReasoning) {
      const errBody = await res.text().catch(() => '')
      if (/reasoning/i.test(errBody)) {
        res = await sendChatRequest(modelName, { ...opts, disableReasoning: false })
      } else {
        const err = new Error(errBody || `AI provider returned HTTP ${res.status}`)
        err.status = res.status
        throw err
      }
    }
    return res
  }

  const isFreeAuto = allowFreeFallback && cfg.provider === 'openrouter' && cfg.model === 'openrouter/free'
  let requestedModel = cfg.model
  let fallbackUsed = false
  let res = await executeAttempt(requestedModel, { disableReasoning: cfg.provider === 'openrouter', useFastModels: isFreeAuto })

  if (!res.ok && allowFreeFallback && cfg.provider === 'openrouter' && (res.status === 404 || res.status === 429) && cfg.model !== 'openrouter/free') {
    const failStatus = res.status
    await res.body?.cancel?.().catch(() => {})
    console.warn(`[AI] Model "${cfg.model}" returned HTTP ${failStatus}; using free-model fallback (${DEFAULT_OPENROUTER_MODEL}).`)
    requestedModel = DEFAULT_OPENROUTER_MODEL
    fallbackUsed = true
    res = await executeAttempt(requestedModel, { disableReasoning: true, useFastModels: true })
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    const err = new Error(errText || `AI provider returned HTTP ${res.status}`)
    err.status = res.status
    throw err
  }

  let out = await readProviderStream(res, requestedModel, fallbackUsed)
  if (!out.text.trim() && allowFreeFallback && cfg.provider === 'openrouter' && !signal?.aborted) {
    console.warn(`[AI] Model "${requestedModel}" returned empty visible text; using free-model fallback (${DEFAULT_OPENROUTER_MODEL}).`)
    const fallbackRes = await executeAttempt(DEFAULT_OPENROUTER_MODEL, { disableReasoning: false, useFastModels: false })
    if (fallbackRes.ok) {
      out = await readProviderStream(fallbackRes, DEFAULT_OPENROUTER_MODEL, true)
    } else {
      await fallbackRes.body?.cancel?.().catch(() => {})
    }
  }
  return out
}

/**
 * Ask the configured AI provider (OpenRouter, OpenAI-compatible, or Anthropic).
 * Reads provider keys, base URLs, and model names strictly from environment variables.
 * Enforces 3-stage timeouts: 20s first-byte, 30s chunk-idle, and 120s total.
 */
export async function askModel({ system, messages, maxTokens = 1024, signal, onChunk, onMeta }) {
  const cfg = resolveAiConfig()
  if (!cfg) {
    const err = new Error('AI is not enabled')
    err.code = 'AI_NOT_CONFIGURED'
    throw err
  }

  const overrideMs = Number(process.env.AI_PROVIDER_TIMEOUT_MS) || 0
  const firstByteMs = Math.max(50, Number(process.env.AI_FIRST_BYTE_TIMEOUT_MS) || overrideMs || 20_000)
  const idleMs = Math.max(50, Number(process.env.AI_CHUNK_IDLE_TIMEOUT_MS) || overrideMs || 30_000)
  const totalMs = Math.max(50, Number(process.env.AI_TOTAL_TIMEOUT_MS) || overrideMs || 120_000)

  const timeoutCtrl = new AbortController()
  let timeoutReason = ''
  let hasFirstByte = false
  let firstByteTimer = null
  let idleTimer = null
  let totalTimer = null

  const triggerTimeout = (label, ms) => {
    if (timeoutCtrl.signal.aborted) return
    timeoutReason = `${label} (${ms}ms)`
    timeoutCtrl.abort(new DOMException(timeoutReason, 'TimeoutError'))
  }

  totalTimer = setTimeout(() => triggerTimeout('total timeout', totalMs), totalMs)
  firstByteTimer = setTimeout(() => triggerTimeout('first-byte timeout', firstByteMs), firstByteMs)

  const onActivity = () => {
    if (!hasFirstByte) {
      hasFirstByte = true
      if (firstByteTimer) {
        clearTimeout(firstByteTimer)
        firstByteTimer = null
      }
    }
    if (idleTimer) clearTimeout(idleTimer)
    if (!timeoutCtrl.signal.aborted) {
      idleTimer = setTimeout(() => triggerTimeout('chunk-idle timeout', idleMs), idleMs)
    }
  }

  const combinedSignal = signal ? AbortSignal.any([signal, timeoutCtrl.signal]) : timeoutCtrl.signal

  try {
    if (cfg.provider === 'anthropic') {
      const out = await askAnthropic(cfg, { system, messages, maxTokens, signal: combinedSignal, onChunk, onActivity })
      if (typeof onMeta === 'function') onMeta({ modelUsed: out.modelUsed, fallbackUsed: out.fallbackUsed })
      return out
    }
    return await askOpenAiCompatible(cfg, { system, messages, maxTokens, signal: combinedSignal, onChunk, onActivity, onMeta })
  } catch (err) {
    if (signal?.aborted) {
      const abortErr = new Error('AI request cancelled')
      abortErr.name = 'AbortError'
      abortErr.code = 'AI_CANCELLED'
      throw abortErr
    }
    if (timeoutCtrl.signal.aborted || err?.name === 'TimeoutError') {
      const toErr = new Error(`AI provider timed out: ${timeoutReason || 'timeout'}`)
      toErr.code = 'AI_TIMEOUT'
      toErr.status = 504
      throw toErr
    }
    const clean = new Error(sanitizeProviderError(err))
    clean.status = err?.status || 502
    throw clean
  } finally {
    if (firstByteTimer) clearTimeout(firstByteTimer)
    if (idleTimer) clearTimeout(idleTimer)
    if (totalTimer) clearTimeout(totalTimer)
  }
}

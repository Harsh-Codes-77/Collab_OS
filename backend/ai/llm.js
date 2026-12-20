import Anthropic from '@anthropic-ai/sdk'

const DEFAULT_AI_MODEL = 'claude-3-5-haiku-latest'

function sanitizeProviderError(err) {
  const raw = String(err?.message || 'AI provider error')
  return raw.replace(/sk-ant-[A-Za-z0-9_-]+/g, '[redacted]')
}

/**
 * Ask the configured Anthropic model and optionally stream text deltas via onChunk.
 * Reads ANTHROPIC_API_KEY and AI_MODEL strictly from environment variables.
 */
export async function askModel({ system, messages, maxTokens = 1024, signal, onChunk }) {
  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim()
  if (!apiKey) {
    const err = new Error('AI is not enabled')
    err.code = 'AI_NOT_CONFIGURED'
    throw err
  }

  const model = (process.env.AI_MODEL || DEFAULT_AI_MODEL).trim() || DEFAULT_AI_MODEL
  const baseURL = (process.env.ANTHROPIC_BASE_URL || '').trim()
  const client = new Anthropic({
    apiKey,
    ...(baseURL ? { baseURL } : {}),
  })

  let fullText = ''
  try {
    const stream = client.messages.stream(
      {
        model,
        max_tokens: maxTokens,
        ...(system ? { system } : {}),
        messages,
      },
      signal ? { signal } : undefined
    )

    stream.on('text', (delta) => {
      if (typeof delta === 'string' && delta.length > 0) {
        fullText += delta
        if (typeof onChunk === 'function') {
          onChunk(delta)
        }
      }
    })

    const finalMsg = await stream.finalMessage()
    const tokensIn = Number(finalMsg?.usage?.input_tokens || 0)
    const tokensOut = Number(finalMsg?.usage?.output_tokens || 0)
    return {
      text: fullText,
      usage: { tokensIn, tokensOut },
    }
  } catch (err) {
    if (err?.name === 'AbortError' || err?.name === 'APIUserAbortError' || signal?.aborted) {
      const abortErr = new Error('AI request cancelled')
      abortErr.name = 'AbortError'
      abortErr.code = 'AI_CANCELLED'
      throw abortErr
    }
    const clean = new Error(sanitizeProviderError(err))
    clean.status = err?.status || 502
    throw clean
  }
}

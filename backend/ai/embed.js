import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_EMBED_MODEL = 'Xenova/all-MiniLM-L6-v2'
const LOCAL_HASH_DIM = 384

function resolveCacheDir() {
  const configured = (process.env.TRANSFORMERS_CACHE || '').trim()
  if (configured) return configured
  if (fs.existsSync('/app/.transformers-cache')) return '/app/.transformers-cache'
  return path.resolve(__dirname, '../.transformers-cache')
}

let cachedExtractorPromise = null
let embeddingStatus = {
  ready: false,
  checked: false,
  model: '',
  reason: '',
}

export function getCurrentEmbedModel() {
  const configured = (process.env.AI_EMBED_MODEL || '').trim()
  if (configured) return configured
  if (process.env.AI_EMBED_PROVIDER === 'local-hash') return 'local-hash'
  return DEFAULT_EMBED_MODEL
}

export function getEmbeddingStatus() {
  return {
    ...embeddingStatus,
    model: embeddingStatus.model || getCurrentEmbedModel(),
  }
}

export async function checkEmbeddingStartup({ isAiConfigured = false } = {}) {
  const modelName = getCurrentEmbedModel()
  if ((process.env.AI_EMBED_MOCK_URL || '').trim() || process.env.AI_EMBED_PROVIDER === 'local-hash') {
    embeddingStatus = { ready: true, checked: true, model: modelName, reason: '' }
    console.log(`Embedding model: ${modelName} (ready)`)
    return getEmbeddingStatus()
  }

  try {
    const mod = await import('@huggingface/transformers')
    if (mod.env) {
      mod.env.cacheDir = resolveCacheDir()
    }
    const prevAllowRemote = mod.env?.allowRemoteModels
    if (mod.env) mod.env.allowRemoteModels = false
    try {
      const extractor = await mod.pipeline('feature-extraction', modelName, { local_files_only: true })
      cachedExtractorPromise = Promise.resolve(extractor)
      embeddingStatus = { ready: true, checked: true, model: modelName, reason: '' }
      console.log(`Embedding model: ${modelName} (ready)`)
      return getEmbeddingStatus()
    } finally {
      if (mod.env && prevAllowRemote !== undefined) {
        mod.env.allowRemoteModels = prevAllowRemote
      }
    }
  } catch (err) {
    const reason = err?.message || 'Embedding model unavailable'
    embeddingStatus = { ready: false, checked: true, model: modelName, reason }
    console.log(`Embedding model: ${modelName} (not downloaded)`)
    if (isAiConfigured) {
      console.error(`ERROR: AI is configured, but embedding model "${modelName}" failed to load (${reason}). Class Memory is not ready.`)
    }
    return getEmbeddingStatus()
  }
}

function fnv1aHash(str, seed = 2166136261) {
  let h = seed >>> 0
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/**
 * Deterministic pure-Node L2-normalized embedding ONLY for tests with AI_EMBED_PROVIDER=local-hash.
 */
function localHashEmbed(text, dim = LOCAL_HASH_DIM) {
  const vec = new Float32Array(dim)
  const clean = String(text || '').toLowerCase()
  const tokens = clean.match(/[a-z0-9_]+/g) || []

  for (const tok of tokens) {
    const idx = fnv1aHash(`w:${tok}`) % dim
    const sign = (fnv1aHash(`s:${tok}`) & 1) ? 1 : -1
    vec[idx] += sign * 1.0

    if (tok.length >= 3) {
      for (let i = 0; i <= tok.length - 3; i++) {
        const tri = tok.slice(i, i + 3)
        const tidx = fnv1aHash(`c:${tri}`) % dim
        const tsign = (fnv1aHash(`cs:${tri}`) & 1) ? 1 : -1
        vec[tidx] += tsign * 0.45
      }
    }
  }

  let normSq = 0
  for (let i = 0; i < dim; i++) normSq += vec[i] * vec[i]
  const norm = Math.sqrt(normSq) || 1
  for (let i = 0; i < dim; i++) vec[i] = vec[i] / norm
  return vec
}

async function getTransformersExtractor() {
  if (cachedExtractorPromise) return cachedExtractorPromise
  const modelName = getCurrentEmbedModel()
  cachedExtractorPromise = (async () => {
    try {
      const mod = await import('@huggingface/transformers')
      if (mod.env) {
        mod.env.cacheDir = resolveCacheDir()
      }
      const extractor = await mod.pipeline('feature-extraction', modelName)
      embeddingStatus = { ready: true, checked: true, model: modelName, reason: '' }
      return extractor
    } catch (err) {
      cachedExtractorPromise = null
      throw err
    }
  })()
  return cachedExtractorPromise
}

/**
 * Compute normalized embedding Float32Arrays for an array of strings.
 * NEVER falls back silently to local-hash on real model errors.
 */
export async function embedTexts(texts) {
  const list = Array.isArray(texts) ? texts.map((t) => String(t || '')) : []
  if (list.length === 0) return []

  const mockUrl = (process.env.AI_EMBED_MOCK_URL || '').trim()
  if (mockUrl) {
    const res = await fetch(mockUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inputs: list }),
    })
    if (!res.ok) {
      throw new Error(`Embedding mock server failed with HTTP ${res.status}`)
    }
    const data = await res.json()
    if (!Array.isArray(data?.vectors) || data.vectors.length !== list.length) {
      throw new Error('Embedding mock server returned invalid vectors payload')
    }
    return data.vectors.map((v) => Float32Array.from(v))
  }

  if (process.env.AI_EMBED_PROVIDER === 'local-hash') {
    return list.map((t) => localHashEmbed(t))
  }

  const extractor = await getTransformersExtractor()
  const out = []
  for (const item of list) {
    const tensor = await extractor(item, { pooling: 'mean', normalize: true })
    out.push(new Float32Array(tensor.data))
  }
  return out
}

export async function embedText(text) {
  const [vec] = await embedTexts([text])
  return vec
}

export function vectorToBuffer(vec) {
  const f32 = vec instanceof Float32Array ? vec : Float32Array.from(Array.isArray(vec) ? vec : [])
  return Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength)
}

export function bufferToFloat32(buf) {
  if (!buf || !Buffer.isBuffer(buf) || buf.byteLength < 4) return new Float32Array(0)
  if ((buf.byteOffset % 4) === 0 && (buf.byteLength % 4) === 0) {
    return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)
  }
  const aligned = new Uint8Array(buf.byteLength)
  aligned.set(buf)
  return new Float32Array(aligned.buffer)
}

export function cosineSimilarity(a, b) {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    const av = a[i]
    const bv = b[i]
    dot += av * bv
    na += av * av
    nb += bv * bv
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb)
  return denom > 0 ? dot / denom : 0
}

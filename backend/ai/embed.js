const DEFAULT_EMBED_MODEL = 'Xenova/all-MiniLM-L6-v2'
const LOCAL_HASH_DIM = 384

let cachedExtractorPromise = null

function fnv1aHash(str, seed = 2166136261) {
  let h = seed >>> 0
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/**
 * Deterministic pure-Node L2-normalized embedding fallback using word + char 3-gram features.
 * Keeps offline mode, environments without ONNX downloads, and unit tests fast and reliable.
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
  const out = new Array(dim)
  for (let i = 0; i < dim; i++) out[i] = vec[i] / norm
  return out
}

async function getTransformersExtractor() {
  if (cachedExtractorPromise) return cachedExtractorPromise
  cachedExtractorPromise = (async () => {
    const modelName = (process.env.AI_EMBED_MODEL || DEFAULT_EMBED_MODEL).trim() || DEFAULT_EMBED_MODEL
    const { pipeline } = await import('@huggingface/transformers')
    return pipeline('feature-extraction', modelName)
  })()
  return cachedExtractorPromise
}

/**
 * Compute normalized embedding vectors for an array of strings.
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
      throw new Error(`Mock embedder failed with HTTP ${res.status}`)
    }
    const data = await res.json()
    return Array.isArray(data?.vectors) ? data.vectors : list.map((t) => localHashEmbed(t))
  }

  if (process.env.AI_EMBED_MOCK === '1' || process.env.AI_EMBED_PROVIDER === 'local-hash') {
    return list.map((t) => localHashEmbed(t))
  }

  try {
    const extractor = await getTransformersExtractor()
    const out = []
    for (const item of list) {
      const tensor = await extractor(item, { pooling: 'mean', normalize: true })
      out.push(Array.from(tensor.data))
    }
    return out
  } catch {
    return list.map((t) => localHashEmbed(t))
  }
}

export async function embedText(text) {
  const [vec] = await embedTexts([text])
  return vec || localHashEmbed(text)
}

export function vectorToBuffer(vec) {
  const arr = Float32Array.from(Array.isArray(vec) ? vec : [])
  return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength)
}

export function bufferToVector(buf) {
  if (!buf || !Buffer.isBuffer(buf) || buf.byteLength < 4) return []
  const copy = new Uint8Array(buf).buffer
  return Array.from(new Float32Array(copy))
}

export function cosineSimilarity(a, b) {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb)
  return denom > 0 ? dot / denom : 0
}

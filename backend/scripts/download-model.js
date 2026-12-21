import 'dotenv/config'

const modelName = (process.env.AI_EMBED_MODEL || '').trim() || 'Xenova/all-MiniLM-L6-v2'
const cacheDir = process.env.TRANSFORMERS_CACHE || '/app/.transformers-cache'

async function main() {
  const mod = await import('@huggingface/transformers')
  if (mod.env) {
    mod.env.cacheDir = cacheDir
  }
  console.log(`Downloading embedding model ${modelName} into ${cacheDir}...`)
  await mod.pipeline('feature-extraction', modelName)
  console.log(`Model ${modelName} cached successfully.`)
}

main().catch((err) => {
  console.error('Failed to preload embedding model:', err?.message || err)
  process.exit(1)
})

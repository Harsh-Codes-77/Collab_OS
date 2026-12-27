import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const defaultLocalCache = path.resolve(__dirname, '../.transformers-cache')
const modelName = (process.env.AI_EMBED_MODEL || '').trim() || 'Xenova/all-MiniLM-L6-v2'
const cacheDir = (process.env.TRANSFORMERS_CACHE || '').trim()
  || (fs.existsSync('/app/.transformers-cache') ? '/app/.transformers-cache' : defaultLocalCache)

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

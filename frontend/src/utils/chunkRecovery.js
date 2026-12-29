const RELOAD_KEY = 'collabos-chunk-reload-ts'
const RELOAD_WINDOW_MS = 15_000

export function isChunkLoadError(err) {
  const msg = String(err?.message || err || '')
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk [\w-]+ failed|Unable to preload CSS/i.test(msg)
}

export function tryReloadOnceForStaleChunks() {
  if (typeof window === 'undefined') return false
  try {
    const prev = Number(window.sessionStorage.getItem(RELOAD_KEY) || '0')
    const now = Date.now()
    if (!Number.isFinite(prev) || now - prev > RELOAD_WINDOW_MS) {
      window.sessionStorage.setItem(RELOAD_KEY, String(now))
      window.location.reload()
      return true
    }
  } catch {
    window.location.reload()
    return true
  }
  return false
}

/**
 * Retries a dynamic ES module import briefly, then forces a single clean page
 * reload if the deployment updated hashed chunk filenames while a tab was open.
 */
export async function retryChunk(importer) {
  try {
    return await importer()
  } catch (err) {
    if (!isChunkLoadError(err)) throw err
    await new Promise((r) => setTimeout(r, 120))
    try {
      return await importer()
    } catch (err2) {
      if (isChunkLoadError(err2) && tryReloadOnceForStaleChunks()) {
        return new Promise(() => {})
      }
      throw err2
    }
  }
}

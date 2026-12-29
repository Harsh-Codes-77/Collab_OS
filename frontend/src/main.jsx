import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './app/App.jsx'
import { reportFrontendError } from './utils/errorReporter.js'
import { tryReloadOnceForStaleChunks } from './utils/chunkRecovery.js'

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event?.preventDefault?.()
    tryReloadOnceForStaleChunks()
  })
  window.addEventListener('error', (event) => {
    if (event?.error) {
      void reportFrontendError(event.error, { context: { source: 'window-error' } })
    }
  })
  window.addEventListener('unhandledrejection', (event) => {
    const err = event?.reason instanceof Error ? event.reason : new Error(String(event?.reason || 'Unhandled promise rejection'))
    void reportFrontendError(err, { context: { source: 'unhandled-rejection' } })
  })
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

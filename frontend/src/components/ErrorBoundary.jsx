import { Component } from 'react'
import { reportFrontendError } from '../utils/errorReporter.js'
import { isChunkLoadError, tryReloadOnceForStaleChunks } from '../utils/chunkRecovery.js'

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error }
  }

  componentDidCatch(error, info) {
    if (isChunkLoadError(error) && tryReloadOnceForStaleChunks()) {
      return
    }
    void reportFrontendError(error, {
      context: {
        source: 'error-boundary',
        componentStack: info?.componentStack,
      },
    })
  }

  handleReset = () => {
    if (isChunkLoadError(this.state.error)) {
      window.location.reload()
      return
    }
    this.setState({ hasError: false, error: null })
  }

  render() {
    if (this.state.hasError) {
      const staleChunk = isChunkLoadError(this.state.error)
      return (
        <div
          className="min-h-screen flex items-center justify-center p-6"
          style={{ background: 'var(--color-bg)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}
        >
          <div
            className="max-w-md w-full rounded-lg p-6 space-y-4 text-center"
            style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <div className="text-lg font-semibold" style={{ color: 'var(--color-error)' }}>
              {staleChunk ? 'App updated — reload required' : 'Something went wrong'}
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-3)' }}>
              {staleChunk
                ? 'A newer version of CollabOS was deployed. Reload this tab to fetch the latest workspace assets.'
                : (this.state.error?.message || 'An unexpected UI error occurred while rendering this view.')}
            </p>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={this.handleReset}
                className="px-3.5 py-2 rounded-md text-xs font-medium cursor-pointer"
                style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
              >
                {staleChunk ? 'Reload Page' : 'Try Again'}
              </button>
              <a
                href="/"
                className="px-3.5 py-2 rounded-md text-xs font-semibold no-underline"
                style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)' }}
              >
                Back Home
              </a>
            </div>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

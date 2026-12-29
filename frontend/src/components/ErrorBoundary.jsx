import { Component } from 'react'
import { reportFrontendError } from '../utils/errorReporter.js'

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error }
  }

  componentDidCatch(error, info) {
    void reportFrontendError(error, {
      context: {
        source: 'error-boundary',
        componentStack: info?.componentStack,
      },
    })
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null })
  }

  render() {
    if (this.state.hasError) {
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
              Something went wrong
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-3)' }}>
              {this.state.error?.message || 'An unexpected UI error occurred while rendering this view.'}
            </p>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={this.handleReset}
                className="px-3.5 py-2 rounded-md text-xs font-medium cursor-pointer"
                style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
              >
                Try Again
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

import { useRef } from 'react'
import { Link } from 'react-router-dom'
import { Code2, ArrowLeft } from 'lucide-react'
import { usePageAnimations } from '../utils/usePageAnimations'

export default function NotFoundPage() {
  const containerRef = useRef(null)
  usePageAnimations(containerRef, 'not-found')

  return (
    <div
      ref={containerRef}
      className="min-h-screen flex items-center justify-center p-6"
      style={{ background: 'var(--color-bg)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}
    >
      <div
        data-gsap="card"
        className="max-w-md w-full rounded-lg p-8 text-center space-y-4"
        style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
      >
        <div
          className="mx-auto w-10 h-10 rounded-md flex items-center justify-center"
          style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}
        >
          <Code2 size={18} style={{ color: 'var(--color-accent)' }} />
        </div>
        <div className="font-mono text-2xl font-bold" style={{ color: 'var(--color-text-6)' }}>
          404
        </div>
        <h1 className="text-base font-semibold" style={{ color: 'var(--color-text)' }}>
          Page not found
        </h1>
        <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-3)' }}>
          The workspace or page URL you requested does not exist or may have moved.
        </p>
        <div className="pt-2">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-semibold no-underline"
            style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)' }}
          >
            <ArrowLeft size={13} /> Return to CollabOS
          </Link>
        </div>
      </div>
    </div>
  )
}

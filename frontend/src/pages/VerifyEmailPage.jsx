import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CheckCircle2, AlertCircle, ArrowLeft, MailCheck } from 'lucide-react'

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000'

export default function VerifyEmailPage() {
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') || ''
  const [status, setStatus] = useState(token ? 'verifying' : 'missing') // 'verifying' | 'ok' | 'error' | 'missing'
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!token) return
    let cancelled = false
    fetch(`${BACKEND_URL}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    })
      .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
      .then(({ ok, body }) => {
        if (cancelled) return
        if (ok) {
          setStatus('ok')
          setMessage(body.message || 'Email verified successfully.')
        } else {
          setStatus('error')
          setMessage(body.error || 'Invalid or expired verification link.')
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStatus('error')
          setMessage('Unable to verify email right now.')
        }
      })
    return () => {
      cancelled = true
    }
  }, [token])

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}>
      <nav className="flex items-center justify-between px-4 sm:px-6 py-3.5" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <Link to="/login" className="flex items-center gap-2 text-xs no-underline" style={{ color: 'var(--color-text-3)' }}>
          <ArrowLeft size={14} /> Back to Sign In
        </Link>
      </nav>

      <main className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-xl p-6 space-y-4 text-center" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <MailCheck size={24} className="mx-auto" style={{ color: 'var(--color-accent)' }} />
          <h1 className="text-lg font-bold m-0" style={{ fontFamily: 'var(--font-display)' }}>Email Verification</h1>

          {status === 'verifying' && (
            <p className="text-xs" style={{ color: 'var(--color-text-3)' }}>Verifying your email token...</p>
          )}
          {status === 'missing' && (
            <p className="text-xs" style={{ color: 'var(--color-error)' }}>Missing verification token.</p>
          )}
          {status === 'ok' && (
            <div className="p-3 rounded text-xs flex items-center justify-center gap-2" style={{ background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.35)', color: '#34d399' }}>
              <CheckCircle2 size={15} />
              <span>{message}</span>
            </div>
          )}
          {status === 'error' && (
            <div className="p-3 rounded text-xs flex items-center justify-center gap-2" style={{ background: 'var(--color-error-muted)', border: '1px solid var(--color-error-border)', color: 'var(--color-error)' }}>
              <AlertCircle size={15} />
              <span>{message}</span>
            </div>
          )}

          <div className="pt-2">
            <Link to="/student" className="inline-block px-4 py-2 rounded-md text-xs font-semibold no-underline" style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}>
              Continue to Dashboard
            </Link>
          </div>
        </div>
      </main>
    </div>
  )
}

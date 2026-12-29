import { useRef, useState } from 'react'
import { useNavigate, useSearchParams, Link } from 'react-router-dom'
import { ArrowLeft, KeyRound, CheckCircle2 } from 'lucide-react'
import { BACKEND_URL } from '../utils/helpers'
import { usePageAnimations } from '../utils/usePageAnimations'

export default function ResetPasswordPage() {
  const navigate = useNavigate()
  const containerRef = useRef(null)
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') || ''

  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    if (!token) {
      setError('Missing reset token. Open the link from your email or ask your teacher/admin to reset your password.')
      return
    }
    if (password.length < 6 || password.length > 128) {
      setError('Password must be between 6 and 128 characters.')
      return
    }
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch(`${BACKEND_URL}/api/auth/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || 'Unable to reset password.')
        return
      }
      setDone(true)
    } catch {
      setError('Unable to reach server. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  usePageAnimations(containerRef, 'reset-pw', String(done))

  return (
    <div ref={containerRef} className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}>
      <nav data-gsap="nav" className="flex items-center justify-between px-4 sm:px-6 py-3.5" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <Link to="/login" className="flex items-center gap-2 text-xs no-underline" style={{ color: 'var(--color-text-3)' }}>
          <ArrowLeft size={14} /> Back to Sign In
        </Link>
      </nav>

      <main className="flex-1 flex items-center justify-center p-4">
        <div data-gsap="card" className="w-full max-w-md rounded-xl p-6 space-y-4" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <div className="flex items-center gap-2">
            <KeyRound size={18} style={{ color: 'var(--color-accent)' }} />
            <h1 className="text-lg font-bold m-0" style={{ fontFamily: 'var(--font-display)' }}>Reset Password</h1>
          </div>

          {done ? (
            <div className="space-y-4">
              <div className="p-3 rounded text-xs flex items-start gap-2" style={{ background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.35)', color: '#34d399' }}>
                <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
                <span>Your password has been updated and all older sessions were signed out.</span>
              </div>
              <button
                type="button"
                onClick={() => navigate('/login')}
                className="w-full py-2.5 rounded-md font-semibold text-xs cursor-pointer border-none"
                style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}
              >
                Sign In with New Password
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div className="space-y-1">
                <label htmlFor="reset-password-input" className="eyebrow" style={{ fontSize: '10px' }}>New Password</label>
                <input
                  id="reset-password-input"
                  type="password"
                  required
                  minLength={6}
                  maxLength={128}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="6-128 characters"
                  className="w-full px-3 py-2.5 rounded-md outline-none text-xs"
                  style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="reset-confirm-input" className="eyebrow" style={{ fontSize: '10px' }}>Confirm Password</label>
                <input
                  id="reset-confirm-input"
                  type="password"
                  required
                  minLength={6}
                  maxLength={128}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Repeat new password"
                  className="w-full px-3 py-2.5 rounded-md outline-none text-xs"
                  style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                />
              </div>
              {error && (
                <div className="p-2.5 rounded text-xs" style={{ background: 'var(--color-error-muted)', border: '1px solid var(--color-error-border)', color: 'var(--color-error)' }}>
                  {error}
                </div>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 rounded-md font-semibold text-xs cursor-pointer border-none disabled:opacity-60"
                style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}
              >
                {submitting ? 'Updating...' : 'Update Password'}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  )
}

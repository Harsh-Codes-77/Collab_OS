import { useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { BACKEND_URL } from '../utils/helpers'
import { GraduationCap, BookOpen, Users, ShieldCheck, Code2, ArrowLeft, ArrowRight } from 'lucide-react'
import { usePageAnimations } from '../utils/usePageAnimations'

const PORTALS = [
  {
    id: 'student',
    label: 'Student',
    icon: BookOpen,
    desc: 'Take exams, submit assignments, track grades & study notes (limited student access).',
    canRegister: true,
    defaultRoute: '/student',
  },
  {
    id: 'teacher',
    label: 'Teacher',
    icon: GraduationCap,
    desc: 'Create exams, upload PDFs/notes, run live interviews & grade tasks (exam marks locked to Admin).',
    canRegister: true,
    defaultRoute: '/teacher',
  },
  {
    id: 'friends',
    label: 'Friends Squad',
    icon: Users,
    desc: 'Team up with friends, manage a shared problem queue & code together on one shared screen.',
    canRegister: true,
    defaultRoute: '/friends',
  },
]

const ADMIN_PORTAL = {
  id: 'admin',
  label: 'Administrator',
  icon: ShieldCheck,
  desc: 'Restricted system administration portal. Authorized administrators only.',
  canRegister: false,
  defaultRoute: '/admin',
}

export default function AuthPage({ adminOnly = false }) {
  const navigate = useNavigate()
  const containerRef = useRef(null)
  const [searchParams] = useSearchParams()
  const { user, login, register, logout } = useAuth()

  const initialPortal = adminOnly
    ? 'admin'
    : (PORTALS.some(p => p.id === searchParams.get('portal')) ? searchParams.get('portal') : 'student')
  const [portal, setPortal] = useState(initialPortal)
  const [mode, setMode] = useState('login') // 'login' | 'register' | 'forgot'
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const currentPortal = adminOnly ? ADMIN_PORTAL : (PORTALS.find(p => p.id === portal) || PORTALS[0])
  const PortalIcon = currentPortal.icon

  usePageAnimations(containerRef, adminOnly ? 'auth-admin' : 'auth', `${portal}-${mode}`)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setNotice('')
    setSubmitting(true)
    try {
      if (mode === 'forgot') {
        const res = await fetch(`${BACKEND_URL}/api/auth/forgot`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(data.error || 'Ask your teacher or admin to reset your password')
        }
        setNotice(data.message || 'If an active account matches that email, a reset link has been sent.')
        return
      }
      if (mode === 'register' && currentPortal.canRegister) {
        const regRole = portal === 'teacher' ? 'teacher' : 'student'
        const res = await register({ username, email, password, role: regRole })
        if (res?.pendingApproval) {
          setNotice('Teacher registration submitted! Your account is pending administrator approval before sign-in.')
          setMode('login')
          return
        }
        const u = res?.user || res
        navigate(portal === 'friends' ? '/friends' : (u.role === 'teacher' ? '/teacher' : '/student'))
      } else {
        const u = await login({ identifier: email, password, portalRole: portal })
        if (portal === 'friends') navigate('/friends')
        else if (u.role === 'admin') navigate('/admin')
        else if (u.role === 'teacher') navigate('/teacher')
        else navigate('/student')
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div ref={containerRef} className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}>
      <nav data-gsap="nav" className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-3.5" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <button onClick={() => navigate('/')} className="flex items-center gap-2 text-xs cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }}>
          <ArrowLeft size={14} /> Back to Home
        </button>
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-md flex items-center justify-center" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}>
            <Code2 size={14} style={{ color: 'var(--color-accent)' }} />
          </div>
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '15px' }}>CollabOS Portals</span>
        </div>
      </nav>

      <main className="flex-1 flex items-center justify-center p-4 md:p-8">
        <div data-gsap="card" className="w-full max-w-xl rounded-xl overflow-hidden" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          {/* Public Role Portal Selector (hidden on dedicated Admin login) */}
          {!adminOnly && (
            <div className="grid grid-cols-3 gap-1 p-2" style={{ background: 'var(--color-bg)', borderBottom: '1px solid var(--color-border)' }}>
              {PORTALS.map(p => {
                const Icon = p.icon
                const active = portal === p.id
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setPortal(p.id)
                      setError('')
                      if (!p.canRegister) setMode('login')
                    }}
                    className="py-2.5 px-2 rounded-lg flex flex-col items-center gap-1 cursor-pointer transition-colors"
                    style={{
                      background: active ? 'var(--color-accent-muted)' : 'transparent',
                      border: `1px solid ${active ? 'var(--color-accent-border)' : 'transparent'}`,
                      color: active ? 'var(--color-accent)' : 'var(--color-text-3)',
                    }}
                  >
                    <Icon size={16} />
                    <span style={{ fontSize: '12px', fontWeight: 600 }}>{p.label}</span>
                  </button>
                )
              })}
            </div>
          )}

          <div data-gsap="swap" className="p-6 space-y-5">
            {user && (
              <div className="p-3 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-accent-border)' }}>
                <span style={{ color: 'var(--color-text-4)' }}>
                  Signed in as <strong style={{ color: 'var(--color-text)' }}>{user.username}</strong> ({user.role})
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigate(user.role === 'admin' ? '/admin' : user.role === 'teacher' ? '/teacher' : '/student')}
                    className="px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer border-none"
                    style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}
                  >
                    Open {user.role} Portal
                  </button>
                  <button
                    type="button"
                    onClick={() => logout()}
                    className="px-2.5 py-1 rounded text-[11px] cursor-pointer bg-transparent"
                    style={{ border: '1px solid var(--color-border)', color: 'var(--color-text-3)' }}
                  >
                    Sign Out
                  </button>
                </div>
              </div>
            )}
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <PortalIcon size={18} style={{ color: 'var(--color-accent)' }} />
                  <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '20px', fontWeight: 700 }}>
                    {mode === 'forgot' ? 'Reset Password' : `${currentPortal.label} ${mode === 'register' ? 'Sign Up' : 'Sign In'}`}
                  </h1>
                </div>
                <p className="mt-1" style={{ fontSize: '12px', color: 'var(--color-text-3)', lineHeight: 1.5 }}>
                  {currentPortal.desc}
                </p>
              </div>
              {currentPortal.canRegister && (
                <div className="flex rounded-md p-0.5 shrink-0" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                  <button type="button" onClick={() => setMode('login')} className="px-2.5 py-1 rounded text-xs cursor-pointer border-none" style={{ background: mode === 'login' ? 'var(--color-accent)' : 'transparent', color: mode === 'login' ? '#0a0a0a' : 'var(--color-text-3)', fontWeight: 600 }}>
                    Login
                  </button>
                  <button type="button" onClick={() => setMode('register')} className="px-2.5 py-1 rounded text-xs cursor-pointer border-none" style={{ background: mode === 'register' ? 'var(--color-accent)' : 'transparent', color: mode === 'register' ? '#0a0a0a' : 'var(--color-text-3)', fontWeight: 600 }}>
                    Register
                  </button>
                </div>
              )}
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              {mode === 'register' && (
                <div className="space-y-1">
                  <label htmlFor="auth-username-input" className="eyebrow" style={{ fontSize: '10px' }}>Full Name / Username</label>
                  <input
                    id="auth-username-input"
                    type="text"
                    required
                    value={username}
                    onChange={e => setUsername(e.target.value)}
                    placeholder={portal === 'teacher' ? 'e.g. Prof. Ada' : 'e.g. Rahul Sharma'}
                    className="w-full px-3 py-2.5 rounded-md outline-none"
                    style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '13px' }}
                  />
                </div>
              )}

              <div className="space-y-1">
                <label htmlFor="auth-email-input" className="eyebrow" style={{ fontSize: '10px' }}>
                  {mode === 'register' || mode === 'forgot' ? 'Email Address' : 'Email or Username'}
                </label>
                <input
                  id="auth-email-input"
                  type={mode === 'register' || mode === 'forgot' ? 'email' : 'text'}
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder={portal === 'admin' ? 'Administrator email or username' : 'you@example.com'}
                  className="w-full px-3 py-2.5 rounded-md outline-none"
                  style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '13px' }}
                />
              </div>

              {mode !== 'forgot' && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label htmlFor="auth-password-input" className="eyebrow" style={{ fontSize: '10px' }}>Password</label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => { setMode('forgot'); setError(''); setNotice('') }}
                        className="text-[11px] cursor-pointer bg-transparent border-none p-0 hover:underline"
                        style={{ color: 'var(--color-accent)' }}
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <input
                    id="auth-password-input"
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full px-3 py-2.5 rounded-md outline-none"
                    style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '13px' }}
                  />
                </div>
              )}

              {notice && (
                <div className="p-2.5 rounded text-xs" style={{ background: 'rgba(56,189,248,0.12)', border: '1px solid rgba(56,189,248,0.35)', color: '#38bdf8' }}>
                  {notice}
                </div>
              )}

              {error && (
                <div className="p-2.5 rounded text-xs" style={{ background: 'var(--color-error-muted)', border: '1px solid var(--color-error-border)', color: 'var(--color-error)' }}>
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 rounded-md font-semibold flex items-center justify-center gap-2 cursor-pointer border-none"
                style={{ background: 'var(--color-accent)', color: '#0a0a0a', fontSize: '13px', opacity: submitting ? 0.6 : 1 }}
              >
                {submitting
                  ? 'Please wait...'
                  : mode === 'forgot'
                  ? 'Send Reset Link'
                  : (mode === 'register' ? `Create ${currentPortal.label} Account` : `Enter ${currentPortal.label} Panel`)}
                <ArrowRight size={14} />
              </button>
              {mode === 'forgot' && (
                <button
                  type="button"
                  onClick={() => { setMode('login'); setError(''); setNotice('') }}
                  className="w-full py-1.5 text-xs cursor-pointer bg-transparent border-none hover:underline"
                  style={{ color: 'var(--color-text-3)' }}
                >
                  Back to Sign In
                </button>
              )}
            </form>
          </div>
        </div>
      </main>
    </div>
  )
}

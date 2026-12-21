import { useState } from 'react'
import { useNavigate, useLocation, Link } from 'react-router-dom'
import { Code2, History, Menu, X } from 'lucide-react'
import { useAuth } from '../context/AuthContext'

export function GithubIcon({ size = 16, className = '', style = {} }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} style={style}>
      <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
      <path d="M9 18c-4.51 2-5-2-7-2" />
    </svg>
  )
}

const INFO_PAGES = [
  { to: '/modes', label: 'Modes' },
  { to: '/ai-assistant', label: 'Class AI' },
  { to: '/security', label: 'Security & Stack' },
]

export default function PublicShell({ children }) {
  const navigate = useNavigate()
  const location = useLocation()
  const { user } = useAuth()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [savedUsername] = useState(() => localStorage.getItem('collabos-username') || '')

  const openPortal = (portalId) => {
    setMobileMenuOpen(false)
    if (user && (user.role === portalId || (portalId === 'friends' && user.role === 'student'))) {
      navigate(`/${portalId}`)
    } else {
      navigate(`/login?portal=${portalId}`)
    }
  }

  return (
    <div className="min-h-screen overflow-x-hidden relative flex flex-col" style={{ background: 'var(--color-bg)', color: 'var(--color-text)' }}>
      <div className="fixed top-[-15%] left-[-12%] w-[45%] h-[45%] rounded-full pointer-events-none opacity-[0.12]" style={{ background: 'radial-gradient(circle, var(--color-accent) 0%, transparent 70%)', filter: 'blur(110px)' }} />
      <div className="fixed bottom-[-15%] right-[-10%] w-[40%] h-[50%] rounded-full pointer-events-none opacity-[0.09]" style={{ background: 'radial-gradient(circle, #22c55e 0%, transparent 70%)', filter: 'blur(120px)' }} />

      <nav className="fixed top-0 left-0 right-0 z-50 px-4 sm:px-6 md:px-8 py-3" style={{ background: 'rgba(10,10,10,0.86)', backdropFilter: 'blur(20px)', borderBottom: '1px solid var(--color-border)' }}>
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
          <Link to="/" className="flex items-center gap-2.5 shrink-0 no-underline">
            <div className="flex items-center justify-center w-7 h-7 rounded-md" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}>
              <Code2 size={14} style={{ color: 'var(--color-accent)' }} />
            </div>
            <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '15px', color: 'var(--color-text-6)' }}>CollabOS</span>
          </Link>

          <div className="hidden lg:flex items-center gap-1 px-1.5 py-1 rounded-md" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            {INFO_PAGES.map((item) => {
              const active = location.pathname === item.to
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className="px-3 py-1 rounded text-[12px] font-medium no-underline transition-colors"
                  style={{
                    background: active ? 'var(--color-accent-muted)' : 'transparent',
                    color: active ? 'var(--color-accent)' : 'var(--color-text-4)',
                    fontFamily: 'var(--font-ui)',
                  }}
                >
                  {item.label}
                </Link>
              )
            })}
          </div>

          <div className="hidden md:flex items-center gap-2">
            {[
              { id: 'student', label: 'Student' },
              { id: 'teacher', label: 'Teacher' },
              { id: 'friends', label: 'Friends Squad' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => openPortal(p.id)}
                className="px-2.5 py-1.5 rounded-md cursor-pointer text-[12px] font-medium transition-colors hover:bg-white/[0.06]"
                style={{
                  background: 'var(--color-surface)',
                  border: '1px solid var(--color-border)',
                  color: 'var(--color-text-4)',
                  fontFamily: 'var(--font-ui)',
                }}
              >
                {p.label}
              </button>
            ))}
            {savedUsername && (
              <button
                type="button"
                onClick={() => navigate('/dashboard')}
                className="px-2 py-1.5 cursor-pointer bg-transparent border-none flex items-center gap-1.5"
                style={{ fontSize: '13px', color: 'var(--color-accent)', fontFamily: 'var(--font-ui)', fontWeight: 500 }}
              >
                <History size={13} />
                My Sessions
              </button>
            )}
            <a
              href="https://github.com/Harsh-Codes-77/Collab_OS"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center w-8 h-8 rounded-md"
              style={{ border: '1px solid var(--color-border)', color: 'var(--color-text-4)' }}
              aria-label="GitHub repository"
            >
              <GithubIcon size={15} />
            </a>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((o) => !o)}
            className="md:hidden p-2 rounded-md cursor-pointer"
            style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text-4)' }}
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X size={16} /> : <Menu size={16} />}
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden mt-3 pt-3 flex flex-col gap-2.5" style={{ borderTop: '1px solid var(--color-border)' }}>
            <div className="grid grid-cols-3 gap-1.5">
              {INFO_PAGES.map((item) => {
                const active = location.pathname === item.to
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileMenuOpen(false)}
                    className="py-2 px-2 rounded-md text-xs font-medium text-center no-underline"
                    style={{
                      background: active ? 'var(--color-accent-muted)' : 'var(--color-surface)',
                      border: `1px solid ${active ? 'var(--color-accent-border)' : 'var(--color-border)'}`,
                      color: active ? 'var(--color-accent)' : 'var(--color-text-4)',
                    }}
                  >
                    {item.label}
                  </Link>
                )
              })}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { id: 'student', label: 'Student' },
                { id: 'teacher', label: 'Teacher' },
                { id: 'friends', label: 'Squad' },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => openPortal(p.id)}
                  className="py-2 px-2 rounded-md cursor-pointer text-xs font-medium text-center"
                  style={{
                    background: 'var(--color-surface)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-text-4)',
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between pt-1">
              {savedUsername ? (
                <button
                  type="button"
                  onClick={() => { setMobileMenuOpen(false); navigate('/dashboard') }}
                  className="py-1.5 cursor-pointer bg-transparent border-none flex items-center gap-1.5 text-xs font-medium"
                  style={{ color: 'var(--color-accent)' }}
                >
                  <History size={13} /> My Sessions
                </button>
              ) : <span />}
              <a
                href="https://github.com/Harsh-Codes-77/Collab_OS"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 text-xs py-1"
                style={{ color: 'var(--color-text-4)', textDecoration: 'none' }}
              >
                <GithubIcon size={14} /> GitHub
              </a>
            </div>
          </div>
        )}
      </nav>

      <div className="flex-1 relative z-10">{children}</div>

      <footer className="relative z-10 px-5 md:px-8 py-10 mt-8" style={{ borderTop: '1px solid var(--color-border)', background: 'var(--color-surface)' }}>
        <div className="max-w-6xl mx-auto flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <Code2 size={15} style={{ color: 'var(--color-accent)' }} />
              <span style={{ fontSize: '14px', fontWeight: 600, fontFamily: 'var(--font-display)', color: 'var(--color-text-6)' }}>CollabOS</span>
              <span style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>· Real-time collaborative engineering & classrooms</span>
            </div>
            <p className="text-xs" style={{ color: 'var(--color-text-3)' }}>
              Yjs CRDT sync, isolated sandbox execution, peer-to-peer WebRTC interviews, and Class Memory RAG.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs" style={{ color: 'var(--color-text-4)' }}>
            <Link to="/modes" className="no-underline hover:underline" style={{ color: 'var(--color-text-4)' }}>Workspace Modes</Link>
            <Link to="/ai-assistant" className="no-underline hover:underline" style={{ color: 'var(--color-text-4)' }}>AI & Class Memory</Link>
            <Link to="/security" className="no-underline hover:underline" style={{ color: 'var(--color-text-4)' }}>Security & Stack</Link>
            <Link to="/privacy" className="no-underline hover:underline" style={{ color: 'var(--color-text-4)' }}>Privacy</Link>
            <span style={{ color: 'var(--color-text-2)' }}>·</span>
            <a href="https://github.com/Harsh-Codes-77/Collab_OS" target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 no-underline hover:underline" style={{ color: 'var(--color-text-4)' }}>
              <GithubIcon size={13} /> GitHub
            </a>
            <span style={{ color: 'var(--color-text-2)' }}>·</span>
            <span style={{ color: 'var(--color-text-3)' }}>MIT Licensed</span>
          </div>
        </div>
      </footer>
    </div>
  )
}

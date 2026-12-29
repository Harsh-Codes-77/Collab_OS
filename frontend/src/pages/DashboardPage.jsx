import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { Code2, ArrowLeft, Clock, Users, Search, Play, Lock, Trash2, Plus } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { BACKEND_URL } from '../utils/helpers'
import { usePageAnimations } from '../utils/usePageAnimations'

export default function DashboardPage() {
  const navigate = useNavigate()
  const containerRef = useRef(null)
  const { user: authUser, loading: authLoading } = useAuth()
  const [sessions, setSessions] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [search, setSearch] = useState('')
  const [modeFilter, setModeFilter] = useState('all')

  const username = authUser?.username

  useEffect(() => {
    if (authLoading) return
    if (!username) {
      navigate('/login')
      return
    }

    const fetchSessions = async () => {
      try {
        const res = await fetch(`${BACKEND_URL}/api/users/${encodeURIComponent(username)}/sessions`, {
          credentials: 'include',
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || 'Failed to load sessions')
        setSessions(data.sessions || [])
      } catch (err) {
        setError(err.message)
      } finally {
        setLoading(false)
      }
    }

    fetchSessions()
  }, [authLoading, username, navigate])

  const handleRemoveSession = async (e, roomId) => {
    e.stopPropagation()
    try {
      const csrfMatch = document.cookie.match(/(?:^|;\s*)collabos_csrf=([^;]+)/)
      const res = await fetch(`${BACKEND_URL}/api/users/${encodeURIComponent(username)}/sessions/${encodeURIComponent(roomId)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: csrfMatch?.[1] ? { 'X-CSRF-Token': decodeURIComponent(csrfMatch[1]) } : undefined,
      })
      if (res.ok) {
        setSessions(prev => prev.filter(s => s.id !== roomId))
      }
    } catch (err) { console.error('Failed to remove session:', err) }
  }

  const filteredSessions = sessions.filter(s => {
    const matchesSearch =
      (s.name || '').toLowerCase().includes(search.toLowerCase()) ||
      s.id.toLowerCase().includes(search.toLowerCase())
    const matchesMode = modeFilter === 'all' || (s.mode || 'pairing') === modeFilter
    return matchesSearch && matchesMode
  })

  usePageAnimations(containerRef, `${loading}-${modeFilter}`)

  if (!username) return null

  return (
    <div ref={containerRef} className="min-h-screen relative flex flex-col" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}>
      <div className="absolute top-[-20%] left-[-10%] w-[50%] h-[50%] rounded-full pointer-events-none opacity-[0.1]" style={{ background: 'radial-gradient(circle, var(--color-accent) 0%, transparent 70%)', filter: 'blur(100px)' }} />

      <nav data-gsap="nav" className="relative z-10 flex flex-wrap items-center justify-between gap-3 px-4 sm:px-8 py-4" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-3 sm:gap-4">
          <button onClick={() => navigate('/')} className="p-1.5 rounded-md cursor-pointer transition-colors hover:bg-white/5 bg-transparent border-none" style={{ color: 'var(--color-text-3)' }}>
            <ArrowLeft size={16} />
          </button>
          <div className="flex items-center gap-2.5">
            <div className="flex items-center justify-center w-7 h-7 rounded-md" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}>
              <Code2 size={14} style={{ color: 'var(--color-accent)' }} />
            </div>
            <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '15px', color: 'var(--color-text-6)' }}>CollabOS</span>
          </div>
        </div>
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <button
            onClick={() => navigate('/')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md cursor-pointer border-none font-medium"
            style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)', fontSize: '12px' }}
          >
            <Plus size={13} /> New Room
          </button>
          <span className="hidden sm:inline eyebrow" style={{ color: 'var(--color-text-3)' }}>Signed in as</span>
          <span className="px-2.5 py-1 rounded-md" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', fontSize: '12px', fontWeight: 500 }}>{username}</span>
        </div>
      </nav>

      <main className="relative z-10 flex-1 max-w-5xl w-full mx-auto px-5 md:px-8 py-10 md:py-16">
        <div data-gsap="hero" className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
          <div>
            <h1 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 'clamp(2rem, 4vw, 2.5rem)', color: 'var(--color-text-6)', letterSpacing: '-0.02em' }}>
              My Sessions
            </h1>
            <p className="mt-2" style={{ color: 'var(--color-text-3)', fontSize: '15px' }}>
              Jump back into your recent workspaces, interviews, and exams.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full md:w-auto">
            <label htmlFor="dashboard-mode-filter" className="sr-only">Filter sessions by mode</label>
            <select
              id="dashboard-mode-filter"
              value={modeFilter}
              onChange={(e) => setModeFilter(e.target.value)}
              className="px-2.5 py-2 rounded-md outline-none"
              style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '13px' }}
            >
              <option value="all">All Modes</option>
              <option value="pairing">Pairing</option>
              <option value="friends">Friends Squad</option>
              <option value="teaching">Teaching</option>
              <option value="interview">Interview</option>
              <option value="exam">Exam</option>
            </select>
            <div className="relative flex-1 md:w-64">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--color-text-4)' }} />
              <label htmlFor="dashboard-search" className="sr-only">Search rooms</label>
              <input
                id="dashboard-search"
                type="text"
                placeholder="Search rooms..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 rounded-md outline-none"
                style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '13px' }}
              />
            </div>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center gap-3 text-sm" style={{ color: 'var(--color-text-3)' }}>
            <div className="w-4 h-4 border-2 border-current rounded-full border-t-transparent animate-spin" />
            Loading sessions...
          </div>
        ) : error ? (
          <div className="p-4 rounded-md" style={{ background: 'var(--color-error-muted)', border: '1px solid var(--color-error-border)', color: 'var(--color-error)' }}>
            {error}
          </div>
        ) : filteredSessions.length === 0 ? (
          <div className="text-center py-20 rounded-lg" style={{ border: '1px dashed var(--color-border)' }}>
            <p style={{ color: 'var(--color-text-3)', fontSize: '15px' }}>No sessions found.</p>
            <button onClick={() => navigate('/')} className="mt-4 px-4 py-2 rounded-md font-medium cursor-pointer border-none" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)', fontSize: '13px' }}>
              Create a new room
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredSessions.map(session => (
              <div
                key={session.id}
                data-gsap="card"
                className="flex flex-col p-4 rounded-lg transition-colors group cursor-pointer"
                style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
                onClick={() => navigate(`/room/${encodeURIComponent(session.id)}?username=${encodeURIComponent(username)}`)}
                onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--color-border-hover)'}
                onMouseLeave={e => e.currentTarget.style.borderColor = 'rgba(255,255,255,0.08)'}
              >
                <div className="flex items-start justify-between mb-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="flex items-center justify-center w-8 h-8 rounded-md shrink-0" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
                      <Code2 size={14} style={{ color: 'var(--color-text-2)' }} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h3 className="truncate max-w-[140px]" style={{ fontSize: '14px', fontWeight: 600, color: 'var(--color-text)' }} title={session.name}>{session.name}</h3>
                        {!!session.has_password && <Lock size={11} style={{ color: 'var(--color-text-3)' }} />}
                      </div>
                      <p className="truncate max-w-[160px]" style={{ fontSize: '11px', color: 'var(--color-text-4)', fontFamily: 'var(--font-mono)' }}>{session.id}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={(e) => handleRemoveSession(e, session.id)}
                      className="opacity-0 group-hover:opacity-100 p-1.5 rounded-md transition-all cursor-pointer bg-transparent border-none hover:bg-white/10"
                      style={{ color: 'var(--color-text-3)' }}
                      title="Remove from history"
                    >
                      <Trash2 size={12} />
                    </button>
                    <button className="opacity-0 group-hover:opacity-100 p-1.5 rounded-md transition-all border-none" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)' }}>
                      <Play size={12} style={{ fill: 'currentColor' }} />
                    </button>
                  </div>
                </div>

                <div className="mb-3 flex items-center gap-1.5">
                  <span className="pill uppercase" style={{ fontSize: '9px', padding: '1px 6px' }}>{session.mode || 'pairing'}</span>
                  {session.role === 'host' && (
                    <span className="pill pill--accent" style={{ padding: '1px 6px', fontSize: '9px' }}>HOST</span>
                  )}
                </div>

                <div className="mt-auto pt-3 flex items-center justify-between" style={{ borderTop: '1px solid var(--color-border)', fontSize: '11px', color: 'var(--color-text-3)' }}>
                  <div className="flex items-center gap-1.5" title="Last joined">
                    <Clock size={11} />
                    {formatDistanceToNow(new Date(session.last_joined), { addSuffix: true })}
                  </div>
                  <span className="flex items-center gap-1">
                    <Users size={11} />
                    {session.participant_count}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  )
}

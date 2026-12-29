import { useEffect, useRef, useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Lenis from 'lenis'
import {
  ArrowRight, Users, MessageSquare, Play, History,
  FolderTree, Shield, Terminal, File, Folder, GraduationCap,
  Video, FileText, ChevronDown, ChevronUp, Lock, Sparkles, Radio
} from 'lucide-react'
import { parseRoomInput, BACKEND_URL } from '../utils/helpers'
import { useAuth } from '../context/AuthContext'
import PublicShell, { GithubIcon } from '../components/PublicShell'
import VenomButton from '../components/originkit/ui/venom-button-custom-style'

gsap.registerPlugin(ScrollTrigger)

const FEATURES = [
  { icon: FolderTree, title: 'Multi-File Workspace', desc: 'Create nested files and folders with live Yjs CRDT syncing, inline comments, and language overrides.' },
  { icon: GraduationCap, title: 'Exam & Activity Signals', desc: 'Timed coding & MCQ assessments with isolated per-student editors, hidden test cases, and tab/paste signals.' },
  { icon: Sparkles, title: 'AI Help & Class Memory', desc: 'Two-mode AI assistant combining cited RAG over teacher-shared notes/docs with hints-only code tutoring.' },
  { icon: Video, title: 'Live Interview Suite', desc: 'Peer-to-peer WebRTC audio/video & screen sharing, coding prompt bank, synced timer, and private host rubric.' },
  { icon: FileText, title: 'Shared & Private Notes', desc: 'Room-wide collaborative notes, PDF/DOCX extraction, personal SQLite notes, and host-only rubrics.' },
  { icon: Play, title: 'Sandboxed Execution', desc: 'Run JavaScript, TypeScript, Python, C, and C++ inside isolated containers with custom Stdin input.' },
  { icon: Shield, title: 'Passwords & RBAC Controls', desc: 'Require Login room locks, httpOnly CSRF auth, server read-only mode, kick controls, and ban persistence.' },
  { icon: Users, title: 'Cursors, Blame & Whiteboard', desc: 'Real-time cursors, author blame heatmap, follow-me spotlight, and collaborative drawing canvas.' },
  { icon: History, title: 'Checkpoints & Live Forking', desc: 'Auto-checkpoints with diff preview, manual save points, away-summary, and instant live room forking.' },
]

const DEEP_DIVE_PAGES = [
  {
    to: '/modes',
    icon: Radio,
    title: 'Explore Workspace Modes',
    subtitle: 'Pairing · Teaching · Squad · Interview · Exam',
    desc: 'Compare access locks, Yjs document isolation, AI policies, and live room controls across all 5 room modes.',
  },
  {
    to: '/ai-assistant',
    icon: Sparkles,
    title: 'AI Help & Class Memory (RAG)',
    subtitle: 'Hybrid FTS5 + Vector Retrieval',
    desc: 'See how teacher notes, PDFs, and host chat become searchable with [1] citations and strict exam locks.',
  },
  {
    to: '/security',
    icon: Shield,
    title: 'Security, Sandbox & Shortcuts',
    subtitle: 'Isolated Docker · Yjs Guards · Keybindings',
    desc: 'Inspect containerized execution limits, httpOnly cookie + CSRF guards, supported runtimes, and keyboard workflows.',
  },
]

export default function LandingPage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const containerRef = useRef(null)
  const [roomInputVal, setRoomInputVal] = useState(() => new URLSearchParams(window.location.search).get('room') || '')
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [creating, setCreating] = useState(false)
  const [formError, setFormError] = useState('')

  // Lenis smooth scroll (single RAF via GSAP ticker, cleanly removed on unmount)
  useEffect(() => {
    const lenis = new Lenis({ duration: 1.0, easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)), smoothWheel: true })
    lenis.on('scroll', ScrollTrigger.update)
    const tick = (time) => lenis.raf(time * 1000)
    gsap.ticker.add(tick)
    gsap.ticker.lagSmoothing(0)
    return () => {
      gsap.ticker.remove(tick)
      lenis.destroy()
    }
  }, [])

  useEffect(() => {
    const ctx = gsap.context(() => {
      gsap.fromTo('.hero-badge', { y: -12, opacity: 0 }, { y: 0, opacity: 1, duration: 0.35, delay: 0.05, ease: 'power2.out' })
      gsap.fromTo('.hero-line-1', { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4, delay: 0.1, ease: 'power2.out' })
      gsap.fromTo('.hero-line-2', { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4, delay: 0.2, ease: 'power2.out' })
      gsap.fromTo('.hero-subtitle', { y: 12, opacity: 0 }, { y: 0, opacity: 1, duration: 0.35, delay: 0.35, ease: 'power2.out' })
      gsap.fromTo('.hero-ctas', { y: 15, opacity: 0 }, { y: 0, opacity: 1, duration: 0.35, delay: 0.45, ease: 'power2.out' })
      gsap.fromTo('.hero-form', { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4, delay: 0.5, ease: 'power2.out' })

      gsap.utils.toArray('.feature-card').forEach((card) => {
        gsap.fromTo(card, { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.35, ease: 'power2.out', scrollTrigger: { trigger: card, start: 'top 90%', toggleActions: 'play none none none' } })
      })

      gsap.utils.toArray('.step-card').forEach((card, i) => {
        gsap.fromTo(card, { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, delay: i * 0.12, ease: 'power2.out', scrollTrigger: { trigger: card, start: 'top 90%' } })
      })

      gsap.utils.toArray('.section-heading').forEach(h => {
        gsap.fromTo(h, { y: 15, opacity: 0 }, { y: 0, opacity: 1, duration: 0.35, ease: 'power2.out', scrollTrigger: { trigger: h, start: 'top 92%' } })
      })

      gsap.fromTo('.preview-panel', { y: 25, opacity: 0 }, { y: 0, opacity: 1, duration: 0.45, ease: 'power2.out', scrollTrigger: { trigger: '.preview-panel', start: 'top 88%' } })
    }, containerRef)
    return () => ctx.revert()
  }, [])

  const handleJoin = async (e) => {
    e.preventDefault()
    setFormError('')
    const fd = new FormData(e.target)
    const rawUsername = fd.get('username')?.trim()
    const username = rawUsername || user?.username
    const roomInput = fd.get('room')?.trim()
    const rawMode = fd.get('mode') || 'pairing'
    const mode = (user?.role === 'student' && ['exam', 'teaching', 'interview'].includes(rawMode)) ? 'pairing' : rawMode
    const roomName = fd.get('roomName')?.trim()
    const password = fd.get('password')?.trim()
    const maxParticipants = fd.get('maxParticipants')
    const defaultLanguage = fd.get('defaultLanguage') || 'javascript'

    if (!username) return

    // If joining an existing specified room ID or pasted invite URL (preserve server room mode!)
    if (roomInput) {
      const parsed = parseRoomInput(roomInput)
      if (!parsed.valid) {
        setFormError('Room ID can only contain letters, numbers, hyphens, and underscores (or a valid invite URL).')
        return
      }
      setCreating(true)
      try {
        const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(parsed.roomId)}`, {
          credentials: 'include',
        })
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}))
          setFormError(errData.error || `Room "${parsed.roomId}" was not found. Enter a valid Room ID or leave Room ID blank to create a new room.`)
          return
        }
        if (password) sessionStorage.setItem(`collabos-pw-${parsed.roomId}`, password)
        navigate(`/room/${encodeURIComponent(parsed.roomId)}?username=${encodeURIComponent(username)}`)
      } catch {
        setFormError('Unable to reach server to verify room.')
      } finally {
        setCreating(false)
      }
      return
    }

    // Creating a new room via backend API so password, maxParticipants, name & mode are persisted
    setCreating(true)
    try {
      const csrfMatch = document.cookie.match(/(?:^|;\s*)collabos_csrf=([^;]+)/)
      const headers = {
        'Content-Type': 'application/json',
        ...(csrfMatch?.[1] ? { 'X-CSRF-Token': decodeURIComponent(csrfMatch[1]) } : {}),
      }
      const res = await fetch(`${BACKEND_URL}/api/rooms`, {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          name: roomName || undefined,
          password: password || undefined,
          maxParticipants: maxParticipants ? Number(maxParticipants) : 10,
          defaultLanguage,
          mode,
          username,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to create room')
      if (password) sessionStorage.setItem(`collabos-pw-${data.roomId}`, password)
      navigate(`/room/${encodeURIComponent(data.roomId)}?username=${encodeURIComponent(username)}&mode=${mode}`)
    } catch (err) {
      setFormError(err.message)
    } finally {
      setCreating(false)
    }
  }

  return (
    <PublicShell>
      <main ref={containerRef} className="relative">
      <section className="pt-22 sm:pt-28 pb-12 md:pb-24 px-4 sm:px-5 md:px-8">
        <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-8 items-center">
          <div>
            <div className="hero-badge mb-5 opacity-0">
              <span className="pill pill--success" style={{ fontSize: '12px' }}>
                <span className="status-dot status-dot--online" />
                Pairing · Teaching · Live Interview · Exam
              </span>
            </div>

            <h1 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, lineHeight: 1.08, letterSpacing: '-0.03em' }}>
              <span className="hero-line-1 block opacity-0" style={{ fontSize: 'clamp(2.2rem, 5vw + 0.5rem, 4.5rem)', color: 'var(--color-text-6)' }}>
                Start shipping
              </span>
              <span className="hero-line-2 block opacity-0 mt-0.5" style={{ fontSize: 'clamp(2.2rem, 5vw + 0.5rem, 4.5rem)' }}>
                <span style={{ fontFamily: 'var(--font-serif-accent, "Instrument Serif")', fontStyle: 'italic', color: 'var(--color-accent)', fontWeight: 400 }}>real code</span>
                <span style={{ color: 'var(--color-text-6)' }}> together.</span>
              </span>
            </h1>

            <p className="hero-subtitle opacity-0 mt-5 max-w-lg" style={{ fontSize: '15px', color: 'var(--color-text-3)', lineHeight: 1.65 }}>
              A real-time collaborative workspace with live WebRTC interviews, timed coding exams with automated grading, notes, whiteboard, and multi-language execution.
            </p>

            <div className="hero-ctas flex flex-wrap items-center gap-3 mt-8 opacity-0">
              <button onClick={() => document.getElementById('username-input')?.focus()} className="flex items-center gap-2 px-5 py-2.5 rounded-md cursor-pointer" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)', fontSize: '13px', fontWeight: 600, fontFamily: 'var(--font-ui)', border: 'none' }}>
                Get Started <ArrowRight size={14} />
              </button>
              <Link to="/modes" className="flex items-center gap-2 px-4 py-2.5 rounded-md no-underline" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '13px', fontWeight: 500, fontFamily: 'var(--font-ui)' }}>
                Explore Modes
              </Link>
              <a href="https://github.com/Harsh-Codes-77/Collab_OS" target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 px-5 py-2.5 rounded-md cursor-pointer" style={{ border: '1px solid var(--color-border-hover)', color: 'var(--color-text-4)', fontSize: '13px', fontWeight: 500, fontFamily: 'var(--font-ui)', background: 'transparent', textDecoration: 'none' }}>
                <GithubIcon size={14} /> View on GitHub
              </a>
            </div>
          </div>

          <div className="hero-form opacity-0 w-full max-w-md mx-auto lg:mx-0 lg:ml-auto">
            <div className="rounded-lg overflow-hidden" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              <div className="flex items-center gap-3 px-4 py-2.5" style={{ borderBottom: '1px solid var(--color-border)' }}>
                <div className="terminal-dots">
                  <span className="dot-red" />
                  <span className="dot-yellow" />
                  <span className="dot-green" />
                </div>
                <span style={{ fontSize: '12px', color: 'var(--color-text-2)', fontFamily: 'var(--font-ui)' }}>Join or Create Workspace</span>
              </div>
              <form onSubmit={handleJoin} className="p-5 space-y-3.5" style={{ fontFamily: 'var(--font-ui)' }}>
                <div className="space-y-1.5">
                  <label htmlFor="username-input" className="eyebrow" style={{ fontSize: '11px' }}>
                    Your Name
                  </label>
                  <input id="username-input" type="text" name="username" defaultValue="" required autoComplete="off" placeholder="e.g. Ada Lovelace" className="w-full rounded-md px-3 py-2.5 outline-none" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)', fontSize: '13px' }} />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="room-input" className="eyebrow" style={{ fontSize: '11px' }}>Room ID or Invite Link <span style={{ color: 'var(--color-text-3)', fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>— optional</span></label>
                  <input id="room-input" type="text" name="room" value={roomInputVal} onChange={e => setRoomInputVal(e.target.value)} autoComplete="off" placeholder="Leave empty to create a new room" className="w-full rounded-md px-3 py-2.5 outline-none" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)', fontSize: '13px' }} />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="mode-select" className="eyebrow" style={{ fontSize: '11px' }}>
                    Room Mode {roomInputVal.trim() && <span style={{ color: 'var(--color-text-3)', fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>— inherited from room</span>}
                  </label>
                  <select id="mode-select" name="mode" disabled={!!roomInputVal.trim()} className="w-full rounded-md px-3 py-2.5 outline-none disabled:opacity-50" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)', fontSize: '13px' }}>
                    <option value="pairing">Pairing (Equal collaborative access)</option>
                    <option value="friends">Friends Squad (Shared Coding Screen)</option>
                    {user?.role !== 'student' && (
                      <>
                        <option value="teaching">Teaching (Broadcast & Read-only)</option>
                        <option value="interview">Live Interview (WebRTC, Rubric & Restrictions)</option>
                        <option value="exam">Exam (Timed Coding/MCQ & Auto-Grading)</option>
                      </>
                    )}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => setShowAdvanced(s => !s)}
                  className="flex items-center gap-1.5 text-xs cursor-pointer bg-transparent border-none p-0"
                  style={{ color: 'var(--color-text-3)' }}
                >
                  <Lock size={11} />
                  Advanced room options (password, limit, language)
                  {showAdvanced ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                </button>

                {showAdvanced && (
                  <div className="p-3 rounded-md space-y-2.5" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                    <div className="space-y-1">
                      <label htmlFor="adv-room-name" className="eyebrow" style={{ fontSize: '10px' }}>Workspace Name</label>
                      <input id="adv-room-name" type="text" name="roomName" placeholder="e.g. Backend Interview #4" className="w-full rounded px-2.5 py-1.5 outline-none" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '12px' }} />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="adv-room-password" className="eyebrow" style={{ fontSize: '10px' }}>Room Password (optional)</label>
                      <input id="adv-room-password" type="password" name="password" placeholder="Leave blank for open room" className="w-full rounded px-2.5 py-1.5 outline-none" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '12px' }} />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label htmlFor="adv-max-users" className="eyebrow" style={{ fontSize: '10px' }}>Max Users</label>
                        <input id="adv-max-users" type="number" name="maxParticipants" defaultValue={10} min={2} max={100} className="w-full rounded px-2.5 py-1.5 outline-none" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '12px' }} />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="adv-default-lang" className="eyebrow" style={{ fontSize: '10px' }}>Default Lang</label>
                        <select id="adv-default-lang" name="defaultLanguage" defaultValue="javascript" className="w-full rounded px-2.5 py-1.5 outline-none" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '12px' }}>
                          <option value="javascript">JavaScript</option>
                          <option value="typescript">TypeScript</option>
                          <option value="python">Python</option>
                          <option value="cpp">C++</option>
                          <option value="c">C</option>
                        </select>
                      </div>
                    </div>
                  </div>
                )}

                {formError && (
                  <div className="text-xs px-2.5 py-1.5 rounded" style={{ background: 'var(--color-error-muted)', border: '1px solid var(--color-error-border)', color: 'var(--color-error)' }}>
                    {formError}
                  </div>
                )}

                <div className="pt-1">
                  <VenomButton
                    type="submit"
                    disabled={creating}
                    label={creating ? 'Creating Room...' : 'Enter Workspace'}
                    background="transparent"
                    gooColor="#040507"
                    textColor="#F5F5F4"
                    size={50}
                    reach={115}
                    strands={5}
                    cursor="native"
                    autoplay
                    advanced={{
                      shine: '#D2E0FF',
                      rim: 135,
                      glint: 120,
                      shadow: 35,
                    }}
                    font={{
                      fontFamily: 'var(--font-ui)',
                      fontSize: '15px',
                      fontWeight: 600,
                      letterSpacing: '0.01em',
                      lineHeight: 1,
                      padding: '0 40px',
                    }}
                    style={{
                      width: '100%',
                      minWidth: 0,
                      height: 100,
                      minHeight: 100,
                      marginTop: -10,
                      marginBottom: -12,
                    }}
                  />
                </div>
              </form>
            </div>
          </div>
        </div>
      </section>

      <section id="preview" className="px-5 md:px-8 pb-16 md:pb-24">
        <div className="max-w-5xl mx-auto">
          <div className="section-heading mb-6">
            <div className="flex items-center gap-3 mb-3">
              <span className="eyebrow" style={{ color: 'var(--color-text-2)' }}>Live Editor Preview</span>
              <div className="flex-1 h-px" style={{ background: 'var(--color-border)' }} />
            </div>
          </div>

          <div className="preview-panel rounded-lg overflow-hidden opacity-0" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex items-center gap-3 px-4 py-2.5" style={{ borderBottom: '1px solid var(--color-border)' }}>
              <div className="terminal-dots">
                <span className="dot-red" />
                <span className="dot-yellow" />
                <span className="dot-green" />
              </div>
              <span style={{ fontSize: '12px', color: 'var(--color-text-2)' }}>collabos — workspace</span>
              <div className="ml-auto flex items-center gap-2">
                <span className="pill pill--success" style={{ fontSize: '10px' }}>
                  <span className="status-dot status-dot--online" /> 3 online
                </span>
              </div>
            </div>

            <div className="flex" style={{ minHeight: 320 }}>
              <div className="hidden md:flex flex-col shrink-0" style={{ width: 200, borderRight: '1px solid var(--color-border)' }}>
                <div className="flex items-center justify-between px-3 py-2">
                  <span className="eyebrow" style={{ fontSize: '10px' }}>Files</span>
                  <span className="pill" style={{ fontSize: '9px', padding: '1px 6px' }}>4</span>
                </div>
                {[
                  { name: 'src/', isFolder: true, active: false },
                  { name: '  index.ts', isFolder: false, active: true },
                  { name: '  utils.ts', isFolder: false, active: false },
                  { name: 'package.json', isFolder: false, active: false },
                ].map((f, i) => (
                  <div key={i} className="flex items-center gap-2 px-3 py-1.5" style={{ background: f.active ? 'var(--color-accent-muted)' : 'transparent', color: f.active ? 'var(--color-accent)' : 'var(--color-text-4)', fontSize: '12px' }}>
                    {f.isFolder ? <Folder size={12} style={{ color: 'var(--color-accent)' }} /> : <File size={12} />}
                    <span>{f.name.trim()}</span>
                  </div>
                ))}
                <div className="mt-auto px-3 py-2" style={{ borderTop: '1px solid var(--color-border)' }}>
                  <span className="eyebrow" style={{ fontSize: '10px' }}>Users</span>
                  {['Ada', 'Linus', 'Grace'].map((name, i) => (
                    <div key={i} className="flex items-center gap-2 py-1" style={{ fontSize: '12px', color: 'var(--color-text-4)' }}>
                      <span className="status-dot status-dot--online" />
                      {name}
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex-1 min-w-0 flex flex-col">
                <div className="flex items-center overflow-x-auto" style={{ borderBottom: '1px solid var(--color-border)', minHeight: 32 }}>
                  <div className="flex items-center gap-2 px-3 py-1.5" style={{ background: 'var(--color-surface-raised)', borderRight: '1px solid var(--color-border)', fontSize: '12px', color: 'var(--color-text)' }}>
                    <File size={11} style={{ color: 'var(--color-accent)' }} />
                    index.ts
                  </div>
                  <div className="flex items-center gap-2 px-3 py-1.5" style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>
                    <File size={11} />
                    utils.ts
                  </div>
                </div>
                <div className="flex-1 p-4 overflow-x-auto" style={{ fontFamily: 'var(--font-mono)', fontSize: '13px', lineHeight: 1.7 }}>
                  <div><span style={{ color: '#c792ea' }}>import</span> <span style={{ color: '#82aaff' }}>{'{ createRoom }'}</span> <span style={{ color: '#c792ea' }}>from</span> <span style={{ color: '#c3e88d' }}>'./server'</span></div>
                  <div><span style={{ color: '#c792ea' }}>import</span> <span style={{ color: '#82aaff' }}>{'{ broadcast }'}</span> <span style={{ color: '#c792ea' }}>from</span> <span style={{ color: '#c3e88d' }}>'./ws'</span></div>
                  <div style={{ height: 8 }} />
                  <div><span style={{ color: '#c792ea' }}>const</span> <span style={{ color: '#82aaff' }}>room</span> = <span style={{ color: '#82aaff' }}>createRoom</span>(<span style={{ color: '#c3e88d' }}>'demo-session'</span>)</div>
                  <div><span style={{ color: '#82aaff' }}>room</span>.<span style={{ color: '#82aaff' }}>onJoin</span>((<span style={{ color: '#f78c6c' }}>user</span>) {'=> {'}</div>
                  <div>  <span style={{ color: '#82aaff' }}>broadcast</span>(<span style={{ color: '#c3e88d' }}>`${'{'}<span style={{ color: '#f78c6c' }}>user.name</span>{'}'} joined`</span>)</div>
                  <div>{'})'}</div>
                </div>

                <div style={{ borderTop: '1px solid var(--color-border)' }}>
                  <div className="flex items-center gap-3 px-3 py-1.5" style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
                    <Terminal size={11} style={{ color: 'var(--color-text-3)' }} />
                    <span style={{ fontSize: '11px', color: 'var(--color-text-2)' }}>Terminal</span>
                    <span className="pill pill--success" style={{ fontSize: '9px', padding: '1px 5px', marginLeft: 'auto' }}>exit: 0</span>
                  </div>
                  <div className="px-3 py-2" style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', lineHeight: 1.6, color: 'var(--color-text-3)' }}>
                    <div style={{ color: 'var(--color-accent)' }}>$ node index.ts</div>
                    <div style={{ color: 'var(--color-teal)' }}>✓ Room 'demo-session' created</div>
                    <div style={{ color: 'var(--color-teal)' }}>✓ Ada joined</div>
                    <div style={{ color: 'var(--color-text-3)' }}>Listening on ws://localhost:5000</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="px-5 md:px-8 pb-16 md:pb-24">
        <div className="max-w-5xl mx-auto">
          <div className="section-heading mb-16 text-center">
            <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 'clamp(1.5rem, 3vw + 0.5rem, 2.5rem)', color: 'var(--color-text-6)' }}>
              How it <span style={{ fontFamily: 'var(--font-serif-accent)', fontStyle: 'italic', color: 'var(--color-accent)', fontWeight: 400 }}>works</span>
            </h2>
            <p className="mt-4 max-w-xl mx-auto" style={{ color: 'var(--color-text-3)', fontSize: '15px' }}>
              Jump into a session in seconds. No complex setup, no sign-up walls.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-6 relative">
            <div className="hidden md:block absolute top-[24px] left-[10%] right-[10%] h-px" style={{ background: 'linear-gradient(90deg, transparent, var(--color-border), transparent)' }}></div>

            {[
              { step: '01', title: 'Create Workspace', desc: 'Pick Pairing, Teaching, Live Interview, or Exam mode with optional password & participant limits.' },
              { step: '02', title: 'Share the Link', desc: 'Send the invite URL or QR code. Teammates, candidates, or students join right away.' },
              { step: '03', title: 'Collaborate & Grade', desc: 'Code together with live cursors, WebRTC video, notes, whiteboard, and automated test execution.' }
            ].map((s, i) => (
              <div key={i} className="step-card relative pt-12 md:pt-16 opacity-0">
                <div className="absolute top-0 left-1/2 md:left-0 -translate-x-1/2 md:translate-x-0 w-12 h-12 rounded-full flex items-center justify-center font-bold font-mono" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-accent)', fontSize: '14px', zIndex: 2 }}>
                  {s.step}
                </div>
                <div className="text-center md:text-left">
                  <h3 className="mb-2" style={{ fontWeight: 600, fontSize: '16px', color: 'var(--color-text)' }}>{s.title}</h3>
                  <p style={{ color: 'var(--color-text-3)', fontSize: '14px', lineHeight: 1.6 }}>{s.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="features" className="px-5 md:px-8 pb-16 md:pb-24">
        <div className="max-w-5xl mx-auto">
          <div className="section-heading mb-8">
            <div className="flex items-center gap-3 mb-3">
              <span className="eyebrow" style={{ color: 'var(--color-text-2)' }}>Features</span>
              <div className="flex-1 h-px" style={{ background: 'var(--color-border)' }} />
            </div>
            <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 'clamp(1.5rem, 3vw + 0.5rem, 2.5rem)', lineHeight: 1.15, color: 'var(--color-text-6)', letterSpacing: '-0.02em' }}>
              Everything you need to <br />
              <span style={{ fontFamily: 'var(--font-serif-accent)', fontStyle: 'italic', color: 'var(--color-accent)', fontWeight: 400 }}>collaborate</span> on code.
            </h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {FEATURES.map((f, i) => (
              <div key={i} className="feature-card p-4 rounded-lg transition-colors group opacity-0" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }} onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--color-border-hover)'} onMouseLeave={e => e.currentTarget.style.borderColor = 'rgba(255,255,255,0.08)'}>
                <div className="flex items-center gap-2.5 mb-3">
                  <div className="flex items-center justify-center w-7 h-7 rounded-md" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}>
                    <f.icon size={14} style={{ color: 'var(--color-accent)' }} />
                  </div>
                  <h3 style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}>{f.title}</h3>
                </div>
                <p style={{ fontSize: '12px', color: 'var(--color-text-3)', lineHeight: 1.55 }}>{f.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Deep-Dive Informational Pages */}
      <section className="px-5 md:px-8 pb-16 md:pb-24">
        <div className="max-w-5xl mx-auto">
          <div className="section-heading mb-8">
            <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 'clamp(1.5rem, 3vw + 0.5rem, 2.25rem)', color: 'var(--color-text-6)', letterSpacing: '-0.02em' }}>
              Dive deeper into <span style={{ fontFamily: 'var(--font-serif-accent)', fontStyle: 'italic', color: 'var(--color-accent)', fontWeight: 400 }}>how CollabOS works</span>.
            </h2>
            <p className="mt-2 text-sm" style={{ color: 'var(--color-text-3)', maxWidth: '58ch' }}>
              Detailed guides covering room access rules, Class Memory retrieval, sandbox isolation, and editor workflows.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {DEEP_DIVE_PAGES.map((page) => {
              const PIcon = page.icon
              return (
                <Link
                  key={page.to}
                  to={page.to}
                  className="p-5 rounded-xl flex flex-col justify-between gap-4 no-underline transition-colors hover:bg-white/[0.03]"
                  style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="w-8 h-8 rounded-md flex items-center justify-center" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}>
                        <PIcon size={15} style={{ color: 'var(--color-accent)' }} />
                      </div>
                      <ArrowRight size={14} style={{ color: 'var(--color-text-3)' }} />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>{page.title}</h3>
                      <div className="text-[11px] mt-0.5" style={{ color: 'var(--color-accent)' }}>{page.subtitle}</div>
                    </div>
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-3)' }}>{page.desc}</p>
                  </div>
                  <span className="text-xs font-medium flex items-center gap-1" style={{ color: 'var(--color-text-4)' }}>
                    Read page <ArrowRight size={12} />
                  </span>
                </Link>
              )
            })}
          </div>
        </div>
      </section>
      </main>
    </PublicShell>
  )
}

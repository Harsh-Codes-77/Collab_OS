import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../components/Toast'
import { parseRoomInput, BACKEND_URL } from '../utils/helpers'
import {
  BookOpen, LogOut, Users, ClipboardList, Award, ArrowRight,
  Code2, Calendar, Clock, Sparkles, Download, Trash2, ShieldCheck
} from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { usePageAnimations } from '../utils/usePageAnimations'

export default function StudentPanel() {
  const navigate = useNavigate()
  const containerRef = useRef(null)
  const { user, loading, logout, authFetch } = useAuth()
  const { addToast } = useToast()
  const [data, setData] = useState({ rooms: [], examMarks: [], assignmentMarks: [], availableAssignments: [], groups: [] })
  const [roomInput, setRoomInput] = useState('')
  const [roomPasswordInput, setRoomPasswordInput] = useState('')
  const [joiningRoom, setJoiningRoom] = useState(false)
  const [fetching, setFetching] = useState(true)
  const [showDeleteAccountModal, setShowDeleteAccountModal] = useState(false)
  const [deletePassword, setDeletePassword] = useState('')
  const [deletingAccount, setDeletingAccount] = useState(false)

  usePageAnimations(containerRef, `${loading}-${fetching}-${Boolean(user)}`)

  useEffect(() => {
    if (loading) return
    if (!user) {
      navigate('/login?portal=student')
      return
    }
    if (user.role !== 'student') {
      setFetching(false)
      return
    }
    authFetch('/api/student/overview')
      .then(res => setData(res))
      .catch(err => addToast(err.message || 'Failed to load student overview', 'error'))
      .finally(() => setFetching(false))
  }, [user, loading, navigate, authFetch, addToast])

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-xs" style={{ background: 'var(--color-bg)', color: 'var(--color-text-3)', fontFamily: 'var(--font-ui)' }}>
        Verifying session...
      </div>
    )
  }
  if (!user) return null

  if (user.role !== 'student') {
    return (
      <div className="min-h-screen flex items-center justify-center p-6" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}>
        <div className="max-w-md w-full rounded-lg p-6 space-y-4 text-center" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <div className="text-base font-semibold">Signed in as {user.role} ({user.username})</div>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-3)' }}>
            Sessions are shared across tabs in the same browser. Sign out and sign in with a Student account (or use an Incognito window) to join as a student with student restrictions.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => navigate(user.role === 'admin' ? '/admin' : '/teacher')}
              className="px-3.5 py-2 rounded-md text-xs font-semibold cursor-pointer border-none"
              style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}
            >
              Open {user.role} Panel
            </button>
            <button
              type="button"
              onClick={async () => { await logout(); navigate('/login?portal=student') }}
              className="px-3.5 py-2 rounded-md text-xs font-medium cursor-pointer bg-transparent"
              style={{ border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
            >
              Sign Out &amp; Switch to Student
            </button>
          </div>
        </div>
      </div>
    )
  }

  const joinRoom = async (e) => {
    e.preventDefault()
    const parsed = parseRoomInput(roomInput)
    if (!parsed.valid) {
      addToast('Enter a valid Room ID or paste a CollabOS invite link', 'error')
      return
    }
    setJoiningRoom(true)
    try {
      const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(parsed.roomId)}`)
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        addToast(errData.error || `Room "${parsed.roomId}" not found. Enter the Room ID or invite link from your teacher (not the password).`, 'error')
        return
      }
      const pw = roomPasswordInput.trim()
      if (pw) {
        sessionStorage.setItem(`collabos-pw-${parsed.roomId}`, pw)
      }
      navigate(`/room/${encodeURIComponent(parsed.roomId)}?username=${encodeURIComponent(user.username)}`)
    } catch {
      addToast('Unable to verify room. Please try again.', 'error')
    } finally {
      setJoiningRoom(false)
    }
  }

  const openAiHelp = async () => {
    const eligible = (data.rooms || []).find((r) => !['exam', 'interview'].includes(r.mode))
    if (eligible) {
      navigate(`/room/${encodeURIComponent(eligible.id)}?panel=ai`)
      return
    }
    try {
      const created = await authFetch('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({ name: `${user.username} Study Session`, mode: 'pairing' }),
      })
      navigate(`/room/${encodeURIComponent(created.roomId)}?panel=ai`)
    } catch (err) {
      addToast(err.message || 'Unable to open AI Help session', 'error')
    }
  }

  const handleDownloadMyData = async () => {
    try {
      const exportPayload = await authFetch('/api/student/export-data')
      const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `collabos-${user.username}-data.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      addToast('Downloaded your CollabOS data archive', 'success')
    } catch (err) {
      addToast(err.message || 'Unable to download data', 'error')
    }
  }

  const handleDeleteAiHistory = async () => {
    if (!confirm('Delete all of your stored AI question logs? This cannot be undone.')) return
    try {
      await authFetch('/api/student/ai-history', { method: 'DELETE' })
      addToast('Deleted your AI question history', 'info')
    } catch (err) {
      addToast(err.message || 'Unable to delete AI history', 'error')
    }
  }

  const handleDeleteAccount = async () => {
    setDeletingAccount(true)
    try {
      await authFetch('/api/account', {
        method: 'DELETE',
        body: JSON.stringify({ password: deletePassword }),
      })
      addToast('Account deleted', 'info')
      await logout()
      navigate('/')
    } catch (err) {
      addToast(err.message || 'Unable to delete account', 'error')
    } finally {
      setDeletingAccount(false)
      setDeletePassword('')
      setShowDeleteAccountModal(false)
    }
  }

  return (
    <div ref={containerRef} className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}>
      <nav data-gsap="nav" className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="w-7 h-7 rounded-md flex items-center justify-center shrink-0" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}>
            <BookOpen size={14} style={{ color: 'var(--color-accent)' }} />
          </div>
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '15px' }}>CollabOS · Student</span>
          <span className="pill pill--accent" style={{ fontSize: '10px' }}>LIMITED ACCESS</span>
        </div>
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <button type="button" onClick={openAiHelp} className="px-3 py-1.5 rounded-md flex items-center gap-1.5 cursor-pointer text-xs font-medium" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)', color: 'var(--color-accent)' }}>
            <Sparkles size={13} /> AI Help
          </button>
          <button onClick={() => navigate('/friends')} className="px-3 py-1.5 rounded-md flex items-center gap-1.5 cursor-pointer text-xs font-medium" style={{ background: 'var(--color-teal-muted)', border: '1px solid var(--color-teal-border)', color: 'var(--color-teal)' }}>
            <Users size={13} /> Friends Squad ({data.groups?.length || 0})
          </button>
          <span className="text-xs px-2.5 py-1 rounded" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>{user.username}</span>
          <button onClick={() => { logout(); navigate('/login') }} className="p-1.5 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }} title="Sign out">
            <LogOut size={15} />
          </button>
        </div>
      </nav>

      <main className="max-w-6xl w-full mx-auto px-4 sm:px-5 py-6 sm:py-8 space-y-6">
        {/* Quick Join Classroom / Exam */}
        <form data-gsap="hero" onSubmit={joinRoom} className="p-4 rounded-lg flex flex-col sm:flex-row items-stretch sm:items-center gap-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <div className="flex-1 min-w-0">
            <div style={{ fontSize: '13px', fontWeight: 600 }}>Join a Classroom, Exam, or Interview Room</div>
            <div style={{ fontSize: '11px', color: 'var(--color-text-3)' }}>Enter the Room ID shared by your teacher or interviewer.</div>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
            <input
              type="text"
              value={roomInput}
              onChange={e => setRoomInput(e.target.value)}
              placeholder="Room ID or invite URL..."
              className="flex-1 sm:w-52 min-w-0 px-3 py-2 rounded-md outline-none text-xs font-mono"
              style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
            />
            <input
              type="password"
              value={roomPasswordInput}
              onChange={e => setRoomPasswordInput(e.target.value)}
              placeholder="Password (optional)"
              className="flex-1 sm:w-36 min-w-0 px-3 py-2 rounded-md outline-none text-xs"
              style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
            />
            <button type="submit" disabled={joiningRoom} className="px-4 py-2 rounded-md cursor-pointer border-none font-semibold text-xs flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-60" style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}>
              {joiningRoom ? 'Checking...' : 'Join'} <ArrowRight size={13} />
            </button>
          </div>
        </form>

        {fetching ? (
          <div className="text-xs" style={{ color: 'var(--color-text-3)' }}>Loading student dashboard...</div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Assignments */}
            <section data-gsap="card" className="p-4 rounded-lg space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-sm font-semibold"><ClipboardList size={15} style={{ color: 'var(--color-accent)' }} /> Available Assignments</span>
                <span className="pill">{data.availableAssignments.length}</span>
              </div>
              {data.availableAssignments.length === 0 ? (
                <p className="text-xs py-4" style={{ color: 'var(--color-text-3)' }}>Join a teacher's room to see assignments here.</p>
              ) : (
                <div className="space-y-2">
                  {data.availableAssignments.map(a => (
                    <div key={a.id} onClick={() => navigate(`/room/${encodeURIComponent(a.room_id)}?username=${encodeURIComponent(user.username)}`)} className="p-3 rounded-md flex items-center justify-between cursor-pointer hover:bg-white/[0.02]" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                      <div>
                        <div className="text-xs font-semibold">{a.title}</div>
                        <div className="text-[11px] flex items-center gap-2 mt-0.5" style={{ color: 'var(--color-text-3)' }}>
                          <span>Room: {a.room_name}</span>
                          <span>· {a.max_points} pts</span>
                          {a.due_at && <span className="flex items-center gap-1"><Calendar size={10} /> {a.due_at}</span>}
                        </div>
                      </div>
                      <ArrowRight size={14} style={{ color: 'var(--color-accent)' }} />
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Marks & Grades Transcript */}
            <section data-gsap="card" className="p-4 rounded-lg space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-sm font-semibold"><Award size={15} style={{ color: 'var(--color-teal)' }} /> My Marks & Grades</span>
                <span className="pill pill--success">{data.examMarks.length + data.assignmentMarks.length} records</span>
              </div>
              {data.examMarks.length === 0 && data.assignmentMarks.length === 0 ? (
                <p className="text-xs py-4" style={{ color: 'var(--color-text-3)' }}>No graded exams or assignments yet.</p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {data.examMarks.map(m => (
                    <div key={m.id} className="p-2.5 rounded flex items-center justify-between" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                      <div>
                        <div className="text-xs font-medium">{m.item_title} <span className="pill" style={{ fontSize: '9px' }}>EXAM</span></div>
                        <div className="text-[10px]" style={{ color: 'var(--color-text-3)' }}>
                          Room: {m.room_id} · {m.resultsPending || m.score == null ? 'Pending release' : `${m.passed_tests}/${m.total_tests} tests`}
                        </div>
                      </div>
                      <span className="pill pill--success font-mono">
                        {m.resultsPending || m.score == null ? `--/${m.max_score}` : `${m.score}/${m.max_score}`}
                      </span>
                    </div>
                  ))}
                  {data.assignmentMarks.map(m => (
                    <div key={m.id} className="p-2.5 rounded space-y-1" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="text-xs font-medium">{m.item_title} <span className="pill" style={{ fontSize: '9px' }}>TASK</span></div>
                          <div className="text-[10px]" style={{ color: 'var(--color-text-3)' }}>Room: {m.room_id}</div>
                        </div>
                        <span className={`pill ${m.status === 'graded' ? 'pill--success' : 'pill--accent'} font-mono`}>
                          {m.status === 'graded' ? `${m.score}/${m.max_score}` : 'Pending'}
                        </span>
                      </div>
                      {m.feedback && <div className="text-[11px]" style={{ color: 'var(--color-text-4)' }}>Feedback: {m.feedback}</div>}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* My Rooms */}
            <section data-gsap="card" className="lg:col-span-2 p-4 rounded-lg space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              <span className="flex items-center gap-2 text-sm font-semibold"><Code2 size={15} style={{ color: 'var(--color-accent)' }} /> Recent Classrooms & Sessions</span>
              {data.rooms.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--color-text-3)' }}>No rooms joined yet.</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {data.rooms.map(r => (
                    <div key={r.id} onClick={() => navigate(`/room/${encodeURIComponent(r.id)}?username=${encodeURIComponent(user.username)}`)} className="p-3 rounded-md cursor-pointer hover:bg-white/[0.02]" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold truncate">{r.name}</span>
                        <span className="pill uppercase" style={{ fontSize: '9px' }}>{r.mode}</span>
                      </div>
                      <div className="text-[10px] font-mono mt-1" style={{ color: 'var(--color-text-4)' }}>{r.id}</div>
                      <div className="text-[10px] mt-2 flex items-center gap-1" style={{ color: 'var(--color-text-3)' }}>
                        <Clock size={10} /> {formatDistanceToNow(new Date(r.last_joined), { addSuffix: true })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Privacy & Self-Service Data Rights */}
            <section data-gsap="card" className="lg:col-span-2 p-4 rounded-lg space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <ShieldCheck size={15} style={{ color: 'var(--color-teal)' }} /> Privacy &amp; My Data
                </span>
                {user.emailVerified === false && (
                  <span className="text-[11px]" style={{ color: '#f0c35a' }}>
                    Email unverified (password reset requires verified email)
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleDownloadMyData}
                  className="px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                  style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                >
                  <Download size={13} /> Download my data
                </button>
                <button
                  type="button"
                  onClick={handleDeleteAiHistory}
                  className="px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                  style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: '#f0c35a' }}
                >
                  <Trash2 size={13} /> Delete my AI history
                </button>
                <button
                  type="button"
                  onClick={() => setShowDeleteAccountModal(true)}
                  className="px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                  style={{ background: 'var(--color-error-muted)', border: '1px solid var(--color-error-border)', color: 'var(--color-error)' }}
                >
                  <Trash2 size={13} /> Delete my account
                </button>
              </div>
            </section>
          </div>
        )}
      </main>

      {showDeleteAccountModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.65)' }} onClick={() => setShowDeleteAccountModal(false)}>
          <div className="w-full max-w-md p-5 rounded-lg space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }} onClick={e => e.stopPropagation()}>
            <h3 className="text-sm font-semibold m-0" style={{ color: 'var(--color-error)' }}>Delete Your Account?</h3>
            <p className="text-xs leading-relaxed m-0" style={{ color: 'var(--color-text-4)' }}>
              This permanently removes your account, AI question logs, AI usage rows, personal notes, and group memberships. Grades are removed for standard rooms and kept anonymized only in rooms where your teacher enabled <strong>keep records</strong>.
            </p>
            <div className="space-y-1">
              <label htmlFor="student-delete-password" className="eyebrow" style={{ fontSize: '10px' }}>Current Password</label>
              <input
                id="student-delete-password"
                type="password"
                value={deletePassword}
                onChange={e => setDeletePassword(e.target.value)}
                placeholder="Enter your password to confirm"
                className="w-full px-3 py-1.5 rounded text-xs outline-none"
                style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => { setShowDeleteAccountModal(false); setDeletePassword('') }} className="px-3 py-1.5 rounded text-xs cursor-pointer bg-transparent" style={{ border: '1px solid var(--color-border)', color: 'var(--color-text-3)' }}>
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingAccount || !deletePassword}
                onClick={handleDeleteAccount}
                className="px-4 py-1.5 rounded text-xs font-semibold cursor-pointer border-none disabled:opacity-50"
                style={{ background: 'var(--color-error)', color: '#fff' }}
              >
                {deletingAccount ? 'Deleting...' : 'Confirm Delete Account'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

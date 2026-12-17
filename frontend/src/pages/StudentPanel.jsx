import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../components/Toast'
import { parseRoomInput } from '../utils/helpers'
import {
  BookOpen, LogOut, Users, ClipboardList, Award, ArrowRight,
  Code2, GraduationCap, Calendar, Clock
} from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'

export default function StudentPanel() {
  const navigate = useNavigate()
  const { user, loading, logout, authFetch } = useAuth()
  const { addToast } = useToast()
  const [data, setData] = useState({ rooms: [], examMarks: [], assignmentMarks: [], availableAssignments: [], groups: [] })
  const [roomInput, setRoomInput] = useState('')
  const [fetching, setFetching] = useState(true)

  useEffect(() => {
    if (loading) return
    if (!user) {
      navigate('/login?portal=student')
      return
    }
    authFetch('/api/student/overview')
      .then(res => setData(res))
      .catch(err => addToast(err.message || 'Failed to load student overview', 'error'))
      .finally(() => setFetching(false))
  }, [user, loading, navigate, authFetch, addToast])

  if (loading || !user) return null

  const joinRoom = (e) => {
    e.preventDefault()
    const parsed = parseRoomInput(roomInput)
    if (!parsed.valid) {
      addToast('Enter a valid Room ID or paste a CollabOS invite link', 'error')
      return
    }
    navigate(`/room/${encodeURIComponent(parsed.roomId)}?username=${encodeURIComponent(user.username)}`)
  }

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}>
      <nav className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="w-7 h-7 rounded-md flex items-center justify-center shrink-0" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}>
            <BookOpen size={14} style={{ color: 'var(--color-accent)' }} />
          </div>
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '15px' }}>CollabOS · Student</span>
          <span className="pill pill--accent" style={{ fontSize: '10px' }}>LIMITED ACCESS</span>
        </div>
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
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
        <form onSubmit={joinRoom} className="p-4 rounded-lg flex flex-col sm:flex-row items-stretch sm:items-center gap-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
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
              className="flex-1 sm:w-56 min-w-0 px-3 py-2 rounded-md outline-none text-xs font-mono"
              style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
            />
            <button type="submit" className="px-4 py-2 rounded-md cursor-pointer border-none font-semibold text-xs flex items-center justify-center gap-1.5 shrink-0" style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}>
              Join <ArrowRight size={13} />
            </button>
          </div>
        </form>

        {fetching ? (
          <div className="text-xs" style={{ color: 'var(--color-text-3)' }}>Loading student dashboard...</div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Assignments */}
            <section className="p-4 rounded-lg space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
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
            <section className="p-4 rounded-lg space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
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
                        <div className="text-[10px]" style={{ color: 'var(--color-text-3)' }}>Room: {m.room_id} · {m.passed_tests}/{m.total_tests} tests</div>
                      </div>
                      <span className="pill pill--success font-mono">{m.score}/{m.max_score}</span>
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
            <section className="lg:col-span-2 p-4 rounded-lg space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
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
          </div>
        )}
      </main>
    </div>
  )
}

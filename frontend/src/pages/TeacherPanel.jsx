import { useEffect, useRef, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../components/Toast'
import { getSessionToken } from '../utils/helpers'
import {
  GraduationCap, LogOut, Plus, Lock, ArrowRight, ShieldAlert,
  Users, Send, CheckCircle2, Clock, Video, BookOpen, Copy,
  Sparkles, Trash2, AlertTriangle, Eye, X
} from 'lucide-react'
import { usePageAnimations } from '../utils/usePageAnimations'

export default function TeacherPanel() {
  const navigate = useNavigate()
  const containerRef = useRef(null)
  const { user, loading, logout, authFetch } = useAuth()
  const { addToast } = useToast()

  const [data, setData] = useState({
    rooms: [],
    examMarks: [],
    assignmentMarks: [],
    gradeRequests: [],
    aiInsights: { topQuestions: [], topicGaps: [], studentUsage: [], retentionDays: 90 },
  })
  const [fetching, setFetching] = useState(true)
  const [roomName, setRoomName] = useState('')
  const [roomMode, setRoomMode] = useState('exam')
  const [roomPassword, setRoomPassword] = useState('')
  const [creating, setCreating] = useState(false)
  const [deletingHistory, setDeletingHistory] = useState(false)
  const [insightDetail, setInsightDetail] = useState(null) // { question, roomName, loading, entries }

  // Grade change request modal state
  const [reqTarget, setReqTarget] = useState(null) // { targetType, submissionId, student_username, item_title, currentScore, max_score, room_id }
  const [reqScore, setReqScore] = useState('')
  const [reqReason, setReqReason] = useState('')
  const [showDeleteAccountModal, setShowDeleteAccountModal] = useState(false)
  const [deleteNeedsRoomAction, setDeleteNeedsRoomAction] = useState(false)
  const [transferTarget, setTransferTarget] = useState('')
  const [deletePassword, setDeletePassword] = useState('')
  const [deletingAccount, setDeletingAccount] = useState(false)
  const [transferringRooms, setTransferringRooms] = useState(false)
  const [purgingRooms, setPurgingRooms] = useState(false)

  usePageAnimations(containerRef, `${loading}-${fetching}-${Boolean(user)}`)

  const loadOverview = useCallback(() => {
    authFetch('/api/teacher/overview')
      .then(res => setData(res))
      .catch(err => addToast(err.message, 'error'))
      .finally(() => setFetching(false))
  }, [authFetch, addToast])

  useEffect(() => {
    if (loading) return
    if (!user) {
      navigate('/login?portal=teacher')
      return
    }
    if (!['teacher', 'admin'].includes(user.role)) {
      navigate('/student')
      return
    }
    loadOverview()
  }, [user, loading, navigate, loadOverview])

  const handleCreateRoom = async (e) => {
    e.preventDefault()
    setCreating(true)
    try {
      const sessionToken = getSessionToken()
      const res = await authFetch('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({
          name: roomName.trim() || `${roomMode}-session`,
          mode: roomMode,
          password: roomPassword.trim() || undefined,
          maxParticipants: 40,
          sessionToken,
          username: user.username,
        }),
      })
      if (roomPassword.trim()) sessionStorage.setItem(`collabos-pw-${res.roomId}`, roomPassword.trim())
      navigate(`/room/${encodeURIComponent(res.roomId)}?username=${encodeURIComponent(user.username)}&mode=${roomMode}`)
    } catch (err) {
      addToast(err.message, 'error')
    } finally {
      setCreating(false)
    }
  }

  const handleSubmitGradeRequest = async (e) => {
    e.preventDefault()
    if (!reqTarget || !reqReason.trim()) return
    try {
      await authFetch('/api/teacher/grade-requests', {
        method: 'POST',
        body: JSON.stringify({
          roomId: reqTarget.room_id,
          targetType: reqTarget.targetType,
          submissionId: reqTarget.submissionId,
          requestedScore: Number(reqScore),
          reason: reqReason.trim(),
        }),
      })
      addToast('Grade change request submitted to Admin', 'success')
      setReqTarget(null)
      setReqReason('')
      loadOverview()
    } catch (err) {
      addToast(err.message, 'error')
    }
  }

  const handleDeleteAiHistory = async () => {
    if (!window.confirm('Delete all AI question logs for your hosted rooms? This cannot be undone.')) return
    setDeletingHistory(true)
    try {
      await authFetch('/api/teacher/ai-history', { method: 'DELETE' })
      addToast('AI question history deleted', 'success')
      setInsightDetail(null)
      loadOverview()
    } catch (err) {
      addToast(err.message, 'error')
    } finally {
      setDeletingHistory(false)
    }
  }

  const openInsightDetail = async (item) => {
    setInsightDetail({ question: item.question, roomName: item.roomName, loading: true, entries: [] })
    try {
      const url = `/api/teacher/ai-insights/detail?roomId=${encodeURIComponent(item.roomId)}&question=${encodeURIComponent(item.question)}`
      const res = await authFetch(url)
      setInsightDetail({ question: item.question, roomName: item.roomName, loading: false, entries: res.entries || [] })
    } catch (err) {
      addToast(err.message, 'error')
      setInsightDetail(null)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-xs" style={{ background: 'var(--color-bg)', color: 'var(--color-text-3)', fontFamily: 'var(--font-ui)' }}>
        Verifying session...
      </div>
    )
  }
  if (!user) return null

  return (
    <div ref={containerRef} className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}>
      <nav data-gsap="nav" className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="w-7 h-7 rounded-md flex items-center justify-center shrink-0" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}>
            <GraduationCap size={14} style={{ color: 'var(--color-accent)' }} />
          </div>
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '15px' }}>CollabOS · Teacher</span>
          <span className="pill" style={{ fontSize: '10px', color: '#f0c35a', borderColor: 'rgba(240,195,90,0.3)' }}>
            <Lock size={9} /> Marks Locked to Admin
          </span>
        </div>
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          {user.role === 'admin' && (
            <button onClick={() => navigate('/admin')} className="px-2.5 py-1 rounded text-xs cursor-pointer" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)', color: 'var(--color-accent)' }}>
              Admin Console
            </button>
          )}
          <span className="text-xs px-2.5 py-1 rounded" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>{user.username}</span>
          <button
            type="button"
            onClick={() => {
              setDeleteNeedsRoomAction(data.rooms.length > 0)
              setShowDeleteAccountModal(true)
            }}
            className="px-2.5 py-1 rounded text-[11px] cursor-pointer flex items-center gap-1"
            style={{ background: 'transparent', border: '1px solid var(--color-border)', color: 'var(--color-text-3)' }}
            title="Delete my account"
          >
            <Trash2 size={12} /> Delete my account
          </button>
          <button onClick={() => { logout(); navigate('/login') }} className="p-1.5 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }}>
            <LogOut size={15} />
          </button>
        </div>
      </nav>

      <main className="max-w-6xl w-full mx-auto px-4 sm:px-5 py-6 sm:py-8 space-y-6">
        {/* Create Classroom / Exam / Interview */}
        <form data-gsap="hero" onSubmit={handleCreateRoom} className="p-4 rounded-lg grid grid-cols-1 md:grid-cols-5 gap-3 items-end" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <div className="md:col-span-2 space-y-1">
            <label htmlFor="teacher-session-title" className="eyebrow" style={{ fontSize: '10px' }}>Session Title</label>
            <input id="teacher-session-title" type="text" value={roomName} onChange={e => setRoomName(e.target.value)} placeholder="e.g. CS101 Midterm Exam" className="w-full px-3 py-2 rounded-md outline-none text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
          </div>
          <div className="space-y-1">
            <label htmlFor="teacher-session-mode" className="eyebrow" style={{ fontSize: '10px' }}>Mode</label>
            <select id="teacher-session-mode" value={roomMode} onChange={e => setRoomMode(e.target.value)} className="w-full px-3 py-2 rounded-md outline-none text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
              <option value="exam">Exam (Timed + Activity Signals)</option>
              <option value="teaching">Teaching (Broadcast)</option>
              <option value="interview">Live Interview (WebRTC)</option>
              <option value="pairing">Pairing Lab</option>
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="teacher-session-pw" className="eyebrow" style={{ fontSize: '10px' }}>Password (Optional)</label>
            <input id="teacher-session-pw" type="password" value={roomPassword} onChange={e => setRoomPassword(e.target.value)} placeholder="Open room" className="w-full px-3 py-2 rounded-md outline-none text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
          </div>
          <button type="submit" disabled={creating} className="py-2 px-4 rounded-md cursor-pointer border-none font-semibold text-xs flex items-center justify-center gap-1.5" style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}>
            <Plus size={14} /> {creating ? 'Launching...' : 'Create Session'}
          </button>
        </form>

        {fetching ? (
          <div className="text-xs" style={{ color: 'var(--color-text-3)' }}>Loading teacher workspace...</div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Hosted Rooms */}
            <section data-gsap="card" className="p-4 rounded-lg space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold flex items-center gap-2"><BookOpen size={15} style={{ color: 'var(--color-accent)' }} /> My Hosted Sessions</span>
                <span className="pill">{data.rooms.length}</span>
              </div>
              {data.rooms.length === 0 ? (
                <p className="text-xs py-4" style={{ color: 'var(--color-text-3)' }}>Create your first Exam, Teaching, or Interview session above.</p>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {data.rooms.map(r => (
                    <div key={r.id} onClick={() => navigate(`/room/${encodeURIComponent(r.id)}?username=${encodeURIComponent(user.username)}`)} className="p-3 rounded-md flex items-center justify-between gap-2 cursor-pointer hover:bg-white/[0.02]" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold">{r.name}</span>
                          <span className="pill uppercase" style={{ fontSize: '9px' }}>{r.mode}</span>
                        </div>
                        <div className="text-[11px] flex items-center gap-2.5 flex-wrap mt-1" style={{ color: 'var(--color-text-3)' }}>
                          <span className="font-mono" style={{ color: 'var(--color-accent)' }}>ID: {r.id}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              navigator.clipboard?.writeText(r.id)
                              addToast(`Copied Room ID: ${r.id}`, 'success')
                            }}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] cursor-pointer bg-transparent"
                            style={{ border: '1px solid var(--color-border)', color: 'var(--color-text-3)' }}
                            title="Copy Room ID for students"
                          >
                            <Copy size={9} /> Copy ID
                          </button>
                          <span className="flex items-center gap-1"><Users size={10} /> {r.participant_count}</span>
                          <span>Exam subs: {r.exam_sub_count}</span>
                          {r.proctor_count > 0 && <span className="flex items-center gap-1" style={{ color: 'var(--color-error)' }}><ShieldAlert size={10} /> {r.proctor_count}</span>}
                        </div>
                      </div>
                      <ArrowRight size={14} className="shrink-0" style={{ color: 'var(--color-accent)' }} />
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Marks Governance (Locked — Request Admin Change) */}
            <section data-gsap="card" className="p-4 rounded-lg space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold flex items-center gap-2"><Lock size={14} style={{ color: '#f0c35a' }} /> Student Marks (Read-Only)</span>
                <span className="text-[11px]" style={{ color: 'var(--color-text-3)' }}>Admin approval required to alter</span>
              </div>
              {data.examMarks.length === 0 && data.assignmentMarks.length === 0 ? (
                <p className="text-xs py-4" style={{ color: 'var(--color-text-3)' }}>No student submissions recorded yet.</p>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {data.examMarks.map(m => (
                    <div key={m.id} className="p-2.5 rounded flex items-center justify-between gap-2" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{m.student_username} · {m.item_title}</div>
                        <div className="text-[10px]" style={{ color: 'var(--color-text-3)' }}>Exam · {m.room_id} · Score: {m.score}/{m.max_score}</div>
                      </div>
                      <button
                        onClick={() => {
                          setReqTarget({ targetType: 'exam', submissionId: m.id, ...m, currentScore: m.score })
                          setReqScore(String(m.score))
                        }}
                        className="px-2 py-1 rounded text-[10px] cursor-pointer shrink-0"
                        style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-accent)' }}
                      >
                        Request Change
                      </button>
                    </div>
                  ))}
                  {data.assignmentMarks.filter(a => a.status === 'graded').map(m => (
                    <div key={m.id} className="p-2.5 rounded flex items-center justify-between gap-2" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{m.student_username} · {m.item_title}</div>
                        <div className="text-[10px]" style={{ color: 'var(--color-text-3)' }}>Assignment · {m.room_id} · Score: {m.score}/{m.max_score} (Locked)</div>
                      </div>
                      <button
                        onClick={() => {
                          setReqTarget({ targetType: 'assignment', submissionId: m.id, ...m, currentScore: m.score })
                          setReqScore(String(m.score))
                        }}
                        className="px-2 py-1 rounded text-[10px] cursor-pointer shrink-0"
                        style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-accent)' }}
                      >
                        Request Change
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* AI Insights: Top Questions, Topic Gaps & Per-Student Usage */}
            <section data-gsap="card" className="lg:col-span-2 p-4 rounded-lg space-y-4" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold flex items-center gap-2">
                    <Sparkles size={15} style={{ color: 'var(--color-accent)' }} /> AI Insights (This Week)
                  </span>
                  <span className="text-[11px]" style={{ color: 'var(--color-text-3)' }}>
                    Student names hidden until detail opened · History auto-deleted after {data.aiInsights?.retentionDays || 90} days
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleDeleteAiHistory}
                  disabled={deletingHistory}
                  className="px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer flex items-center gap-1.5 bg-transparent"
                  style={{ border: '1px solid var(--color-error-border)', color: 'var(--color-error)' }}
                >
                  <Trash2 size={12} /> {deletingHistory ? 'Deleting...' : 'Delete AI History'}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Top Questions */}
                <div className="p-3 rounded-md space-y-2" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">Top Questions</span>
                    <span className="pill">{data.aiInsights?.topQuestions?.length || 0}</span>
                  </div>
                  {!data.aiInsights?.topQuestions?.length ? (
                    <p className="text-[11px] py-2" style={{ color: 'var(--color-text-3)' }}>No AI questions recorded this week.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-56 overflow-y-auto">
                      {data.aiInsights.topQuestions.map((q, idx) => (
                        <div key={`${q.roomId}-${idx}`} className="p-2 rounded text-[11px] space-y-1" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                          <div className="font-medium line-clamp-2" style={{ color: 'var(--color-text)' }}>{q.question}</div>
                          <div className="flex items-center justify-between gap-2" style={{ color: 'var(--color-text-3)' }}>
                            <span>{q.roomName} · {q.count}×</span>
                            <button
                              type="button"
                              onClick={() => openInsightDetail(q)}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] cursor-pointer bg-transparent"
                              style={{ border: '1px solid var(--color-border)', color: 'var(--color-accent)' }}
                            >
                              <Eye size={10} /> Details
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Topic Gaps */}
                <div className="p-3 rounded-md space-y-2" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold flex items-center gap-1.5">
                      <AlertTriangle size={12} style={{ color: '#f0c35a' }} /> Topic Gaps
                    </span>
                    <span className="pill">{data.aiInsights?.topicGaps?.length || 0}</span>
                  </div>
                  {!data.aiInsights?.topicGaps?.length ? (
                    <p className="text-[11px] py-2" style={{ color: 'var(--color-text-3)' }}>No "not covered in class" topic gaps flagged.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-56 overflow-y-auto">
                      {data.aiInsights.topicGaps.map((g, idx) => (
                        <div key={`${g.roomId}-gap-${idx}`} className="p-2 rounded text-[11px] space-y-1" style={{ background: 'var(--color-surface)', border: '1px solid rgba(240,195,90,0.3)' }}>
                          <div className="font-medium line-clamp-2" style={{ color: 'var(--color-text)' }}>{g.question}</div>
                          <div className="flex items-center justify-between gap-2" style={{ color: 'var(--color-text-3)' }}>
                            <span>Not covered · {g.count}×</span>
                            <button
                              type="button"
                              onClick={() => openInsightDetail(g)}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] cursor-pointer bg-transparent"
                              style={{ border: '1px solid var(--color-border)', color: '#f0c35a' }}
                            >
                              <Eye size={10} /> Details
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Per-student usage counts */}
                <div className="p-3 rounded-md space-y-2" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">Student Usage Counts</span>
                    <span className="pill">{data.aiInsights?.studentUsage?.length || 0}</span>
                  </div>
                  {!data.aiInsights?.studentUsage?.length ? (
                    <p className="text-[11px] py-2" style={{ color: 'var(--color-text-3)' }}>No student AI usage recorded yet.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-56 overflow-y-auto">
                      {data.aiInsights.studentUsage.map((s) => (
                        <div key={s.userId} className="p-2 rounded text-[11px] flex items-center justify-between gap-2" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                          <div className="min-w-0">
                            <div className="font-medium truncate">{s.username}</div>
                            <div className="text-[10px]" style={{ color: 'var(--color-text-3)' }}>
                              Class: {s.classQuestions} · Coding: {s.codingQuestions}
                            </div>
                          </div>
                          <span className="pill font-mono shrink-0">{s.questionCount} asks</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* Grade Change Requests Sent to Admin */}
            <section data-gsap="card" className="lg:col-span-2 p-4 rounded-lg space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              <span className="text-sm font-semibold">My Grade Change Requests to Admin ({data.gradeRequests.length})</span>
              {data.gradeRequests.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--color-text-3)' }}>No grade modification requests submitted.</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {data.gradeRequests.map(r => (
                    <div key={r.id} className="p-3 rounded space-y-1" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                      <div className="flex items-center justify-between text-xs font-medium">
                        <span>{r.student_username} ({r.target_type})</span>
                        <span className={`pill ${r.status === 'approved' ? 'pill--success' : r.status === 'rejected' ? 'pill--danger' : 'pill--accent'}`}>
                          {r.status.toUpperCase()}
                        </span>
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--color-text-4)' }}>
                        {r.current_score} → <strong>{r.requested_score}</strong> / {r.max_score} · Reason: {r.reason}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </main>

      {insightDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.65)' }} onClick={() => setInsightDetail(null)}>
          <div className="w-full max-w-lg p-5 rounded-lg space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }} onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">Question Breakdown</h3>
                <p className="text-xs mt-1" style={{ color: 'var(--color-text-2)' }}>{insightDetail.question}</p>
              </div>
              <button type="button" onClick={() => setInsightDetail(null)} className="p-1 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }} aria-label="Close detail">
                <X size={15} />
              </button>
            </div>
            {insightDetail.loading ? (
              <div className="text-xs py-4" style={{ color: 'var(--color-text-3)' }}>Loading student details...</div>
            ) : !insightDetail.entries?.length ? (
              <div className="text-xs py-4" style={{ color: 'var(--color-text-3)' }}>No entries found.</div>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {insightDetail.entries.map((entry) => (
                  <div key={entry.id} className="p-2.5 rounded text-xs space-y-1" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{entry.username}</span>
                      <span className="text-[10px]" style={{ color: 'var(--color-text-3)' }}>
                        {entry.roomName} · {entry.mode}
                        {entry.modelUsed ? ` · ${entry.modelUsed}` : ''}
                        {entry.fallbackUsed ? ' (fallback)' : ''} · {entry.createdAt}
                      </span>
                    </div>
                    {entry.answerPreview && (
                      <p className="text-[11px] line-clamp-2" style={{ color: 'var(--color-text-3)' }}>{entry.answerPreview}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {reqTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.65)' }} onClick={() => setReqTarget(null)}>
          <form onSubmit={handleSubmitGradeRequest} className="w-full max-w-md p-5 rounded-lg space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }} onClick={e => e.stopPropagation()}>
            <h3 className="text-sm font-semibold">Request Admin Grade Override</h3>
            <p className="text-xs" style={{ color: 'var(--color-text-3)' }}>
              Teachers cannot directly modify locked marks. Submit a justification for <strong>{reqTarget.student_username}</strong> ({reqTarget.item_title}).
            </p>
            <div className="space-y-1">
              <label htmlFor="teacher-proposed-score" className="eyebrow" style={{ fontSize: '10px' }}>Proposed Score (max {reqTarget.max_score})</label>
              <input id="teacher-proposed-score" type="number" step="0.01" min={0} max={reqTarget.max_score} required value={reqScore} onChange={e => setReqScore(e.target.value)} className="w-full px-3 py-2 rounded outline-none text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
            </div>
            <div className="space-y-1">
              <label htmlFor="teacher-grade-reason" className="eyebrow" style={{ fontSize: '10px' }}>Justification Reason</label>
              <textarea id="teacher-grade-reason" rows={3} required value={reqReason} onChange={e => setReqReason(e.target.value)} placeholder="Explain why the mark should be updated..." className="w-full px-3 py-2 rounded outline-none text-xs resize-y" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReqTarget(null)} className="px-3 py-1.5 rounded text-xs cursor-pointer bg-transparent" style={{ border: '1px solid var(--color-border)', color: 'var(--color-text-3)' }}>Cancel</button>
              <button type="submit" className="px-4 py-1.5 rounded text-xs cursor-pointer border-none font-semibold flex items-center gap-1" style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}>
                <Send size={12} /> Send to Admin
              </button>
            </div>
          </form>
        </div>
      )}

      {showDeleteAccountModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.65)' }} onClick={() => setShowDeleteAccountModal(false)}>
          <div className="w-full max-w-md p-5 rounded-lg space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }} onClick={e => e.stopPropagation()}>
            <h3 className="text-sm font-semibold flex items-center gap-2" style={{ color: '#ef4444' }}>
              <AlertTriangle size={16} /> Delete Teacher Account
            </h3>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-4)' }}>
              Deleting your account removes your personal credentials, notes, checkpoints, and AI logs permanently. Your username will be retired so nobody else can claim it.
            </p>

            {deleteNeedsRoomAction && data.rooms.length > 0 && (
              <div className="p-3 rounded space-y-2.5" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                <p className="text-[11px] font-medium" style={{ color: '#f59e0b' }}>
                  You still host {data.rooms.length} classroom{data.rooms.length === 1 ? '' : 's'}. Transfer ownership or purge your rooms + Class Memory before deleting your account:
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={transferTarget}
                    onChange={e => setTransferTarget(e.target.value)}
                    placeholder="Colleague teacher username"
                    className="flex-1 px-2.5 py-1.5 rounded text-xs outline-none"
                    style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                  />
                  <button
                    type="button"
                    disabled={transferringRooms || !transferTarget.trim()}
                    onClick={async () => {
                      setTransferringRooms(true)
                      try {
                        const res = await authFetch('/api/teacher/transfer-rooms', {
                          method: 'POST',
                          body: JSON.stringify({ targetUsername: transferTarget.trim() }),
                        })
                        addToast(`Transferred ${res.transferredCount} room(s) to ${res.targetUsername}`, 'success')
                        setDeleteNeedsRoomAction(false)
                        loadOverview()
                      } catch (err) {
                        addToast(err.message || 'Transfer failed', 'error')
                      } finally {
                        setTransferringRooms(false)
                      }
                    }}
                    className="px-3 py-1.5 rounded text-xs font-medium cursor-pointer border-none shrink-0"
                    style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}
                  >
                    {transferringRooms ? 'Transferring...' : 'Transfer Rooms'}
                  </button>
                </div>
                <button
                  type="button"
                  disabled={purgingRooms}
                  onClick={async () => {
                    setPurgingRooms(true)
                    try {
                      const res = await authFetch('/api/teacher/rooms', { method: 'DELETE' })
                      addToast(`Deleted ${res.deletedCount} room(s) and Class Memory`, 'info')
                      setDeleteNeedsRoomAction(false)
                      loadOverview()
                    } catch (err) {
                      addToast(err.message || 'Unable to delete rooms', 'error')
                    } finally {
                      setPurgingRooms(false)
                    }
                  }}
                  className="w-full py-1.5 rounded text-[11px] font-medium cursor-pointer"
                  style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', color: '#ef4444' }}
                >
                  {purgingRooms ? 'Deleting rooms...' : 'Delete My Rooms & Class Memory Instead'}
                </button>
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="teacher-delete-password" className="eyebrow" style={{ fontSize: '10px' }}>Current Password</label>
              <input
                id="teacher-delete-password"
                type="password"
                value={deletePassword}
                onChange={e => setDeletePassword(e.target.value)}
                placeholder="Enter your password to confirm"
                className="w-full px-3 py-1.5 rounded text-xs outline-none"
                style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => { setShowDeleteAccountModal(false); setDeletePassword('') }}
                className="px-3 py-1.5 rounded text-xs cursor-pointer bg-transparent"
                style={{ border: '1px solid var(--color-border)', color: 'var(--color-text-3)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingAccount || !deletePassword}
                onClick={async () => {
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
                    if (/owned rooms/i.test(err.message || '')) {
                      setDeleteNeedsRoomAction(true)
                      loadOverview()
                    }
                    addToast(err.message || 'Unable to delete account', 'error')
                  } finally {
                    setDeletingAccount(false)
                  }
                }}
                className="px-4 py-1.5 rounded text-xs font-semibold cursor-pointer border-none disabled:opacity-50"
                style={{ background: '#ef4444', color: '#ffffff' }}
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

import { useEffect, useRef, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../components/Toast'
import {
  ShieldCheck, LogOut, Users, Code2, Award, FileCheck2,
  Trash2, Check, X, Edit3, ArrowRight, Ban, CheckCircle2, HardDrive
} from 'lucide-react'
import { usePageAnimations } from '../utils/usePageAnimations'

export default function AdminPanel() {
  const navigate = useNavigate()
  const containerRef = useRef(null)
  const { user, loading, logout, authFetch } = useAuth()
  const { addToast } = useToast()

  const [tab, setTab] = useState('requests') // 'requests' | 'marks' | 'rooms' | 'users' | 'audit'
  const [overview, setOverview] = useState(null)
  const [fetching, setFetching] = useState(true)
  const [backingUp, setBackingUp] = useState(false)
  const [lastBackup, setLastBackup] = useState(null)
  const [backupStatus, setBackupStatus] = useState(null)

  // Direct Admin Override Modal
  const [overrideTarget, setOverrideTarget] = useState(null)
  const [overrideScore, setOverrideScore] = useState('')
  const [overrideReason, setOverrideReason] = useState('')

  const loadData = useCallback(() => {
    authFetch('/api/admin/overview')
      .then(res => setOverview(res))
      .catch(err => addToast(err.message, 'error'))
      .finally(() => setFetching(false))
    authFetch('/api/admin/backups')
      .then(res => setBackupStatus(res))
      .catch(() => {})
  }, [authFetch, addToast])

  useEffect(() => {
    if (loading) return
    if (!user) {
      navigate('/admin/login')
      return
    }
    if (user.role !== 'admin') {
      navigate(user.role === 'teacher' ? '/teacher' : '/student')
      return
    }
    loadData()
  }, [user, loading, navigate, loadData])

  usePageAnimations(containerRef, `${loading}-${fetching}-${Boolean(user)}`, tab)

  const handleResolveRequest = async (requestId, approve) => {
    try {
      await authFetch(`/api/admin/grade-requests/${requestId}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ approve, resolutionNote: approve ? 'Approved by Admin' : 'Rejected by Admin' }),
      })
      addToast(`Request ${approve ? 'approved & mark updated' : 'rejected'}`, approve ? 'success' : 'info')
      loadData()
    } catch (err) {
      addToast(err.message, 'error')
    }
  }

  const handleOverrideSubmit = async (e) => {
    e.preventDefault()
    if (!overrideTarget || !overrideReason.trim()) return
    try {
      await authFetch('/api/admin/marks/override', {
        method: 'POST',
        body: JSON.stringify({
          roomId: overrideTarget.room_id,
          targetType: overrideTarget.targetType,
          submissionId: overrideTarget.id,
          newScore: Number(overrideScore),
          reason: overrideReason.trim(),
        }),
      })
      addToast('Mark overridden & logged in audit trail', 'success')
      setOverrideTarget(null)
      setOverrideReason('')
      loadData()
    } catch (err) {
      addToast(err.message, 'error')
    }
  }

  const handleUserUpdate = async (userId, updates) => {
    try {
      await authFetch(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      })
      addToast('User updated', 'success')
      loadData()
    } catch (err) {
      addToast(err.message, 'error')
    }
  }

  const handleDeleteUser = async (userId, username) => {
    if (!confirm(`Delete user "${username}"?`)) return
    try {
      await authFetch(`/api/admin/users/${userId}`, { method: 'DELETE' })
      addToast(`Deleted user ${username}`, 'info')
      loadData()
    } catch (err) {
      addToast(err.message, 'error')
    }
  }

  const handleDeleteRoom = async (roomId) => {
    if (!confirm(`Force delete room "${roomId}" and disconnect all participants?`)) return
    try {
      await authFetch(`/api/admin/rooms/${encodeURIComponent(roomId)}`, { method: 'DELETE' })
      addToast(`Deleted room ${roomId}`, 'info')
      loadData()
    } catch (err) {
      addToast(err.message, 'error')
    }
  }

  const handleBackupNow = async () => {
    setBackingUp(true)
    try {
      const res = await authFetch('/api/admin/backup', { method: 'POST' })
      setLastBackup(res)
      addToast(`Backup created: ${res.filename} (${res.retainedCount} kept)`, 'info')
      loadData()
    } catch (err) {
      addToast(err.message || 'Backup failed', 'error')
    } finally {
      setBackingUp(false)
      loadData()
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-xs" style={{ background: 'var(--color-bg)', color: 'var(--color-text-3)', fontFamily: 'var(--font-ui)' }}>
        Verifying session...
      </div>
    )
  }
  if (!user || user.role !== 'admin') return null

  const stats = overview?.stats || {}

  return (
    <div ref={containerRef} className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}>
      <nav data-gsap="nav" className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="w-7 h-7 rounded-md flex items-center justify-center shrink-0" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}>
            <ShieldCheck size={14} style={{ color: 'var(--color-accent)' }} />
          </div>
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '15px' }}>CollabOS · Admin</span>
          <span className="pill pill--success" style={{ fontSize: '10px' }}>FULL AUTHORITY</span>
        </div>
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <button
            onClick={handleBackupNow}
            disabled={backingUp}
            className="px-2.5 py-1 rounded text-xs cursor-pointer flex items-center gap-1.5 font-medium disabled:opacity-50"
            style={{ background: 'var(--color-teal-muted, rgba(45, 212, 191, 0.14))', border: '1px solid var(--color-teal)', color: 'var(--color-teal)' }}
            title={lastBackup ? `Last backup: ${lastBackup.filename}` : 'Create SQLite VACUUM INTO snapshot now'}
          >
            <HardDrive size={12} /> {backingUp ? 'Backing up...' : 'Backup now'}
          </button>
          <button onClick={() => navigate('/teacher')} className="px-2.5 py-1 rounded text-xs cursor-pointer" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text-4)' }}>Teacher View</button>
          <button onClick={() => navigate('/friends')} className="px-2.5 py-1 rounded text-xs cursor-pointer" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text-4)' }}>Friends Squads</button>
          <span className="text-xs px-2.5 py-1 rounded" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>{user.username}</span>
          <button onClick={() => { logout(); navigate('/admin/login') }} className="p-1.5 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }}>
            <LogOut size={15} />
          </button>
        </div>
      </nav>

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-5 py-6 sm:py-8 space-y-6">
        {(backupStatus?.lastError || backupStatus?.sameDiskWarning) && (
          <div
            className="p-3 rounded-lg text-xs flex flex-wrap items-center justify-between gap-2"
            style={{
              background: backupStatus.lastError ? 'rgba(239,68,68,0.12)' : 'rgba(245,158,11,0.12)',
              border: `1px solid ${backupStatus.lastError ? 'rgba(239,68,68,0.35)' : 'rgba(245,158,11,0.35)'}`,
              color: backupStatus.lastError ? '#fca5a5' : '#fcd34d',
            }}
          >
            <div>
              {backupStatus.lastError
                ? `Backup error (${backupStatus.consecutiveFailures || 1} failure): ${backupStatus.lastError}`
                : backupStatus.sameDiskWarning}
            </div>
            <span className="font-mono text-[11px] opacity-80">Dir: {backupStatus.backupDir}</span>
          </div>
        )}

        {/* Stats Row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3">
          {[
            { label: 'Total Users', val: stats.totalUsers ?? 0 },
            { label: 'Active Rooms', val: stats.totalRooms ?? 0 },
            { label: 'Exam & Task Subs', val: (stats.examSubmissions ?? 0) + (stats.assignmentSubmissions ?? 0) },
            { label: 'Pending Grade Reqs', val: stats.pendingGradeRequests ?? 0, highlight: (stats.pendingGradeRequests ?? 0) > 0 },
            { label: 'Activity Signals', val: stats.proctorAlerts ?? 0 },
          ].map(s => (
            <div key={s.label} data-gsap="card" className="p-3.5 rounded-lg" style={{ background: 'var(--color-surface)', border: `1px solid ${s.highlight ? 'var(--color-accent-border)' : 'var(--color-border)'}` }}>
              <div className="eyebrow" style={{ fontSize: '10px' }}>{s.label}</div>
              <div className="mt-1 font-bold" style={{ fontSize: '22px', color: s.highlight ? 'var(--color-accent)' : 'var(--color-text)' }}>{s.val}</div>
            </div>
          ))}
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'requests', label: `Grade Requests (${stats.pendingGradeRequests ?? 0})` },
            { id: 'marks', label: 'All Marks & Overrides' },
            { id: 'rooms', label: `All Sessions (${overview?.rooms?.length || 0})` },
            { id: 'users', label: `Users (${overview?.users?.length || 0})` },
            { id: 'audit', label: `Audit Logs (${(overview?.adminAuditLogs?.length || 0) + (overview?.auditLogs?.length || 0)})` },
            { id: 'ai', label: `AI Usage (${overview?.aiLogs?.length || 0})` },
          ].map(t => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className="px-3.5 py-2 rounded-md text-xs font-medium cursor-pointer"
              style={{
                background: tab === t.id ? 'var(--color-accent-muted)' : 'var(--color-surface)',
                border: `1px solid ${tab === t.id ? 'var(--color-accent-border)' : 'var(--color-border)'}`,
                color: tab === t.id ? 'var(--color-accent)' : 'var(--color-text-3)',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {fetching ? (
          <div className="text-xs" style={{ color: 'var(--color-text-3)' }}>Loading system overview...</div>
        ) : (
          <div data-gsap="swap">
            {/* GRADE REQUESTS TAB */}
            {tab === 'requests' && (
              <div className="space-y-2.5">
                {overview?.gradeRequests?.length === 0 ? (
                  <div className="p-8 text-center rounded-lg text-xs" style={{ border: '1px dashed var(--color-border)', color: 'var(--color-text-3)' }}>
                    No teacher grade change requests yet.
                  </div>
                ) : (
                  overview?.gradeRequests.map(req => (
                    <div key={req.id} className="p-4 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-xs font-semibold">
                          <span>Teacher {req.requested_by}</span>
                          <span>→</span>
                          <span>Student {req.student_username}</span>
                          <span className="pill uppercase" style={{ fontSize: '9px' }}>{req.target_type}</span>
                          <span className={`pill ${req.status === 'approved' ? 'pill--success' : req.status === 'rejected' ? 'pill--danger' : 'pill--accent'}`}>{req.status}</span>
                        </div>
                        <div className="text-xs" style={{ color: 'var(--color-text-4)' }}>
                          Score change: <span className="font-mono">{req.current_score}</span> → <strong className="font-mono" style={{ color: 'var(--color-accent)' }}>{req.requested_score}</strong> / {req.max_score} · Room: <code>{req.room_id}</code>
                        </div>
                        <div className="text-xs" style={{ color: 'var(--color-text-3)' }}>Reason: {req.reason}</div>
                      </div>
                      {req.status === 'pending' && (
                        <div className="flex gap-2 shrink-0">
                          <button onClick={() => handleResolveRequest(req.id, true)} className="px-3 py-1.5 rounded flex items-center gap-1 cursor-pointer border-none text-xs font-semibold" style={{ background: 'var(--color-teal)', color: '#0a0a0a' }}>
                            <Check size={13} /> Approve
                          </button>
                          <button onClick={() => handleResolveRequest(req.id, false)} className="px-3 py-1.5 rounded flex items-center gap-1 cursor-pointer text-xs" style={{ background: 'var(--color-error-muted)', border: '1px solid var(--color-error-border)', color: 'var(--color-error)' }}>
                            <X size={13} /> Reject
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {/* ALL MARKS & OVERRIDES TAB */}
            {tab === 'marks' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-lg space-y-2.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                  <span className="text-sm font-semibold flex items-center gap-2"><Award size={14} style={{ color: 'var(--color-accent)' }} /> Exam Submissions</span>
                  {overview?.examMarks?.map(m => (
                    <div key={m.id} className="p-2.5 rounded flex items-center justify-between gap-2" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{m.student_username} — {m.item_title}</div>
                        <div className="text-[10px]" style={{ color: 'var(--color-text-3)' }}>Room: {m.room_id} · {m.passed_tests}/{m.total_tests} tests</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="pill pill--success font-mono">{m.score}/{m.max_score}</span>
                        <button onClick={() => { setOverrideTarget({ ...m, targetType: 'exam' }); setOverrideScore(String(m.score)) }} className="p-1 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-accent)' }} title="Admin Override Mark">
                          <Edit3 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="p-4 rounded-lg space-y-2.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                  <span className="text-sm font-semibold flex items-center gap-2"><FileCheck2 size={14} style={{ color: 'var(--color-teal)' }} /> Assignment Submissions</span>
                  {overview?.assignmentMarks?.map(m => (
                    <div key={m.id} className="p-2.5 rounded flex items-center justify-between gap-2" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{m.student_username} — {m.item_title}</div>
                        <div className="text-[10px]" style={{ color: 'var(--color-text-3)' }}>Room: {m.room_id} · Status: {m.status}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="pill pill--accent font-mono">{m.score ?? '-'}/{m.max_score}</span>
                        <button onClick={() => { setOverrideTarget({ ...m, targetType: 'assignment' }); setOverrideScore(String(m.score ?? 0)) }} className="p-1 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-accent)' }} title="Admin Override Mark">
                          <Edit3 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ALL SESSIONS / ROOMS TAB */}
            {tab === 'rooms' && (
              <div className="space-y-2">
                {overview?.rooms?.map(r => (
                  <div key={r.id} className="p-3 rounded-lg flex items-center justify-between gap-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold truncate">{r.name}</span>
                        <span className="pill uppercase" style={{ fontSize: '9px' }}>{r.mode}</span>
                        <span className="font-mono text-[10px]" style={{ color: 'var(--color-text-4)' }}>{r.id}</span>
                      </div>
                      <div className="text-[11px] mt-0.5" style={{ color: 'var(--color-text-3)' }}>
                        Host: {r.host_username || 'Unclaimed'} · {r.participant_count} participant(s)
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button onClick={() => navigate(`/room/${encodeURIComponent(r.id)}?username=${encodeURIComponent(user.username)}`)} className="px-2.5 py-1 rounded text-xs cursor-pointer flex items-center gap-1" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)', color: 'var(--color-accent)' }}>
                        Enter <ArrowRight size={11} />
                      </button>
                      <button onClick={() => handleDeleteRoom(r.id)} className="p-1.5 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-error)' }} title="Force delete room">
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* USERS MANAGEMENT TAB */}
            {tab === 'users' && (
              <div className="space-y-2">
                {overview?.users?.map(u => (
                  <div key={u.id} className="p-3 rounded-lg flex flex-wrap items-center justify-between gap-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold">{u.username}</span>
                        <span className="text-[11px]" style={{ color: 'var(--color-text-3)' }}>{u.email}</span>
                        <span className={`pill ${u.status === 'suspended' ? 'pill--danger' : u.status === 'pending' ? 'pill--accent' : 'pill--success'}`} style={{ fontSize: '9px' }}>{u.status}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={u.role}
                        disabled={u.id === user.id}
                        title={u.id === user.id ? 'Cannot change your own role' : 'Change role'}
                        onChange={e => handleUserUpdate(u.id, { role: e.target.value })}
                        className="px-2 py-1 rounded text-xs outline-none disabled:opacity-50 disabled:cursor-not-allowed"
                        style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                      >
                        <option value="student">Student</option>
                        <option value="teacher">Teacher</option>
                        <option value="admin">Admin</option>
                      </select>
                      <button
                        disabled={u.id === user.id}
                        title={u.id === user.id ? 'Cannot change your own status' : 'Toggle status'}
                        onClick={() => handleUserUpdate(u.id, { status: u.status === 'active' ? 'suspended' : 'active' })}
                        className="px-2.5 py-1 rounded text-xs cursor-pointer flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                        style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: u.status === 'active' ? '#f0c35a' : 'var(--color-teal)' }}
                      >
                        {u.status === 'pending' ? <><CheckCircle2 size={11} /> Approve</> : u.status === 'suspended' ? <><CheckCircle2 size={11} /> Activate</> : <><Ban size={11} /> Suspend</>}
                      </button>
                      {u.id !== user.id && (
                        <button onClick={() => handleDeleteUser(u.id, u.username)} className="p-1.5 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-error)' }}>
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* AUDIT LOGS TAB */}
            {tab === 'audit' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--color-text-3)' }}>System & Security Audit Log</h3>
                  {(!overview?.adminAuditLogs || overview.adminAuditLogs.length === 0) ? (
                    <div className="p-6 text-center rounded-lg text-xs" style={{ border: '1px dashed var(--color-border)', color: 'var(--color-text-3)' }}>
                      No administrative or security actions logged yet.
                    </div>
                  ) : (
                    overview.adminAuditLogs.map(log => (
                      <div key={`adm-${log.id}`} className="p-3 rounded-lg text-xs space-y-1" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span>
                            <strong>{log.who}</strong> ({log.actor_role}) · <code className="px-1.5 py-0.5 rounded" style={{ background: 'var(--color-bg)', color: 'var(--color-accent)' }}>{log.what}</code> → <span className="font-mono">{log.target}</span>
                          </span>
                          <span className="text-[10px]" style={{ color: 'var(--color-text-3)' }}>{new Date(log.when_iso || log.when_at).toLocaleString()}</span>
                        </div>
                        {log.details && <div style={{ color: 'var(--color-text-4)' }}>{log.details}</div>}
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--color-text-3)' }}>Grade Override History</h3>
                  {(!overview?.auditLogs || overview.auditLogs.length === 0) ? (
                    <div className="p-6 text-center rounded-lg text-xs" style={{ border: '1px dashed var(--color-border)', color: 'var(--color-text-3)' }}>
                      No mark overrides logged yet.
                    </div>
                  ) : (
                    overview.auditLogs.map(log => (
                      <div key={log.id} className="p-3 rounded-lg text-xs space-y-1" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                        <div className="flex items-center justify-between">
                          <span><strong>{log.actor_username}</strong> ({log.actor_role}) changed <strong>{log.student_username}</strong>'s {log.target_type} mark: <span className="font-mono">{log.old_score} → {log.new_score}</span></span>
                          <span className="text-[10px]" style={{ color: 'var(--color-text-3)' }}>{new Date(log.created_at_iso).toLocaleString()}</span>
                        </div>
                        <div style={{ color: 'var(--color-text-4)' }}>Reason: {log.reason}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
            {/* AI USAGE & MODEL ATTRIBUTION TAB */}
            {tab === 'ai' && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--color-text-3)' }}>Recent AI Requests &amp; Model Attribution</h3>
                {(!overview?.aiLogs || overview.aiLogs.length === 0) ? (
                  <div className="p-6 text-center rounded-lg text-xs" style={{ border: '1px dashed var(--color-border)', color: 'var(--color-text-3)' }}>
                    No AI requests logged yet.
                  </div>
                ) : (
                  overview.aiLogs.map(log => (
                    <div key={log.id} className="p-3 rounded-lg text-xs flex flex-wrap items-center justify-between gap-2" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong>{log.username}</strong>
                          <span className="pill" style={{ fontSize: '10px' }}>{log.mode}</span>
                          {log.modelUsed && <code className="font-mono text-[11px] px-1.5 py-0.5 rounded" style={{ background: 'var(--color-bg)', color: 'var(--color-accent)' }}>{log.modelUsed}</code>}
                          {log.fallbackUsed && <span className="pill pill--danger" style={{ fontSize: '10px' }}>Fallback</span>}
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--color-text-3)' }}>
                          Room: {log.roomName} · Tokens: {log.tokensIn} in / {log.tokensOut} out
                        </div>
                      </div>
                      <span className="text-[10px]" style={{ color: 'var(--color-text-3)' }}>{new Date(log.createdAt).toLocaleString()}</span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </main>

      {overrideTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.65)' }} onClick={() => setOverrideTarget(null)}>
          <form onSubmit={handleOverrideSubmit} className="w-full max-w-md p-5 rounded-lg space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }} onClick={e => e.stopPropagation()}>
            <h3 className="text-sm font-semibold">Admin Mark Override</h3>
            <p className="text-xs" style={{ color: 'var(--color-text-3)' }}>
              Modifying {overrideTarget.targetType} mark for <strong>{overrideTarget.student_username}</strong> ({overrideTarget.item_title}). Recorded in permanent audit log.
            </p>
            <input type="number" step="0.01" min={0} max={overrideTarget.max_score} required value={overrideScore} onChange={e => setOverrideScore(e.target.value)} className="w-full px-3 py-2 rounded outline-none text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
            <textarea rows={3} required value={overrideReason} onChange={e => setOverrideReason(e.target.value)} placeholder="Mandatory audit reason..." className="w-full px-3 py-2 rounded outline-none text-xs resize-y" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setOverrideTarget(null)} className="px-3 py-1.5 rounded text-xs cursor-pointer bg-transparent" style={{ border: '1px solid var(--color-border)', color: 'var(--color-text-3)' }}>Cancel</button>
              <button type="submit" className="px-4 py-1.5 rounded text-xs cursor-pointer border-none font-semibold" style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}>Confirm Override</button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}

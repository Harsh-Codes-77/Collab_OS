import { useEffect, useRef, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../components/Toast'
import {
  Users, Plus, LogOut, ArrowRight, Copy, CheckCircle2, Code2, Sparkles, MonitorPlay
} from 'lucide-react'
import { usePageAnimations } from '../utils/usePageAnimations'

export default function FriendsPanel() {
  const navigate = useNavigate()
  const containerRef = useRef(null)
  const { user, loading, logout, authFetch } = useAuth()
  const { addToast } = useToast()

  const [groups, setGroups] = useState([])
  const [fetching, setFetching] = useState(true)
  const [groupName, setGroupName] = useState('')
  const [groupDesc, setGroupDesc] = useState('')
  const [inviteInput, setInviteInput] = useState('')

  const [selectedGroupId, setSelectedGroupId] = useState(null)
  const [probTitle, setProbTitle] = useState('')
  const [probLang, setProbLang] = useState('javascript')

  const loadGroups = useCallback(() => {
    authFetch('/api/groups')
      .then(res => {
        setGroups(res.groups || [])
        if (res.groups?.length > 0) {
          setSelectedGroupId(prev => prev && res.groups.some(g => g.id === prev) ? prev : res.groups[0].id)
        }
      })
      .catch(err => addToast(err.message, 'error'))
      .finally(() => setFetching(false))
  }, [authFetch, addToast])

  useEffect(() => {
    if (loading) return
    if (!user) {
      navigate('/login?portal=friends')
      return
    }
    loadGroups()
  }, [user, loading, navigate, loadGroups])

  usePageAnimations(containerRef, `${loading}-${fetching}-${Boolean(user)}`, String(selectedGroupId || ''))

  const handleCreateGroup = async (e) => {
    e.preventDefault()
    if (!groupName.trim()) return
    try {
      const res = await authFetch('/api/groups', {
        method: 'POST',
        body: JSON.stringify({ name: groupName.trim(), description: groupDesc.trim() }),
      })
      setGroups(prev => [res.group, ...prev])
      setSelectedGroupId(res.group.id)
      setGroupName('')
      setGroupDesc('')
      addToast(`Squad "${res.group.name}" created! Share code: ${res.group.invite_code}`, 'success')
    } catch (err) {
      addToast(err.message, 'error')
    }
  }

  const handleJoinGroup = async (e) => {
    e.preventDefault()
    if (!inviteInput.trim()) return
    try {
      const res = await authFetch('/api/groups/join', {
        method: 'POST',
        body: JSON.stringify({ inviteCode: inviteInput.trim() }),
      })
      setGroups(prev => [res.group, ...prev.filter(g => g.id !== res.group.id)])
      setSelectedGroupId(res.group.id)
      setInviteInput('')
      addToast(`Joined squad "${res.group.name}"`, 'success')
    } catch (err) {
      addToast(err.message, 'error')
    }
  }

  const handleAddProblem = async (e) => {
    e.preventDefault()
    if (!selectedGroupId || !probTitle.trim()) return
    try {
      const res = await authFetch(`/api/groups/${selectedGroupId}/problems`, {
        method: 'POST',
        body: JSON.stringify({
          title: probTitle.trim(),
          language: probLang,
          starterCode: `// Squad Problem: ${probTitle.trim()}\n`,
        }),
      })
      setGroups(prev => prev.map(g => g.id === selectedGroupId ? res.group : g))
      setProbTitle('')
    } catch (err) {
      addToast(err.message, 'error')
    }
  }

  const handleToggleProblem = async (groupId, problem) => {
    const nextStatus = problem.status === 'solved' ? 'todo' : problem.status === 'todo' ? 'solving' : 'solved'
    try {
      const res = await authFetch(`/api/groups/${groupId}/problems/${problem.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus, assignedTo: nextStatus === 'solving' ? user.username : problem.assigned_to }),
      })
      setGroups(prev => prev.map(g => g.id === groupId ? res.group : g))
    } catch (err) {
      addToast(err.message, 'error')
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

  const activeGroup = groups.find(g => g.id === selectedGroupId) || groups[0] || null

  return (
    <div ref={containerRef} className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}>
      <nav data-gsap="nav" className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="w-7 h-7 rounded-md flex items-center justify-center shrink-0" style={{ background: 'var(--color-teal-muted)', border: '1px solid var(--color-teal-border)' }}>
            <Users size={14} style={{ color: 'var(--color-teal)' }} />
          </div>
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '15px' }}>CollabOS · Friends Squad</span>
        </div>
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <button onClick={() => navigate(user.role === 'teacher' ? '/teacher' : user.role === 'admin' ? '/admin' : '/student')} className="px-2.5 py-1 rounded text-xs cursor-pointer" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text-4)' }}>
            My Portal
          </button>
          <span className="text-xs px-2.5 py-1 rounded" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>{user.username}</span>
          <button onClick={() => { logout(); navigate('/login') }} className="p-1.5 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }}>
            <LogOut size={15} />
          </button>
        </div>
      </nav>

      <main className="max-w-6xl w-full mx-auto px-4 sm:px-5 py-6 sm:py-8 space-y-6">
        {/* Create or Join Squad */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <form data-gsap="card" onSubmit={handleCreateGroup} className="p-4 rounded-lg space-y-2.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="text-sm font-semibold flex items-center gap-2"><Sparkles size={14} style={{ color: 'var(--color-teal)' }} /> Create a Friends Study Squad</div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input type="text" required value={groupName} onChange={e => setGroupName(e.target.value)} placeholder="Squad name (e.g. DSA Grinders)" className="flex-1 min-w-0 px-3 py-2 rounded-md outline-none text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
              <button type="submit" className="px-4 py-2 rounded-md cursor-pointer border-none font-semibold text-xs flex items-center justify-center gap-1 shrink-0" style={{ background: 'var(--color-teal)', color: '#0a0a0a' }}>
                <Plus size={13} /> Create
              </button>
            </div>
            <input type="text" value={groupDesc} onChange={e => setGroupDesc(e.target.value)} placeholder="Goal / description (optional)" className="w-full px-3 py-1.5 rounded-md outline-none text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
          </form>

          <form data-gsap="card" onSubmit={handleJoinGroup} className="p-4 rounded-lg space-y-2.5 flex flex-col justify-between" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div>
              <div className="text-sm font-semibold">Join Friends Squad via Invite Code</div>
              <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-3)' }}>Code together on one shared screen, solve problems & share notes.</p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input type="text" required value={inviteInput} onChange={e => setInviteInput(e.target.value)} placeholder="e.g. SQD-7X2K" className="flex-1 min-w-0 px-3 py-2 rounded-md outline-none text-xs font-mono uppercase" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
              <button type="submit" className="px-4 py-2 rounded-md cursor-pointer border-none font-semibold text-xs flex items-center justify-center gap-1 shrink-0" style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}>
                Join Squad <ArrowRight size={13} />
              </button>
            </div>
          </form>
        </div>

        {/* Squad Workspace View */}
        {fetching ? (
          <div className="text-xs" style={{ color: 'var(--color-text-3)' }}>Loading squads...</div>
        ) : groups.length === 0 ? (
          <div className="text-center py-14 rounded-lg" style={{ border: '1px dashed var(--color-border)', color: 'var(--color-text-3)', fontSize: '13px' }}>
            Create a Squad or enter a friend's invite code to start solving problems together on one shared screen.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Group List */}
            <div className="space-y-2">
              <span className="eyebrow" style={{ fontSize: '10px' }}>Your Squads ({groups.length})</span>
              {groups.map(g => (
                <div
                  key={g.id}
                  onClick={() => setSelectedGroupId(g.id)}
                  className="p-3 rounded-lg cursor-pointer transition-colors"
                  style={{
                    background: activeGroup?.id === g.id ? 'var(--color-surface-raised)' : 'var(--color-surface)',
                    border: `1px solid ${activeGroup?.id === g.id ? 'var(--color-teal-border)' : 'var(--color-border)'}`,
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">{g.name}</span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded" style={{ background: 'var(--color-bg)', color: 'var(--color-teal)' }}>{g.invite_code}</span>
                  </div>
                  <div className="text-[11px] mt-1" style={{ color: 'var(--color-text-3)' }}>
                    {g.members?.length || 0} friends · {g.problems?.length || 0} problems
                  </div>
                </div>
              ))}
            </div>

            {/* Active Squad Details + Shared Screen Launch */}
            {activeGroup && (
              <div data-gsap="swap" className="lg:col-span-2 p-5 rounded-lg space-y-5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4" style={{ borderBottom: '1px solid var(--color-border)' }}>
                  <div>
                    <h2 style={{ fontSize: '18px', fontWeight: 700 }}>{activeGroup.name}</h2>
                    <div className="flex items-center gap-3 mt-1 text-xs" style={{ color: 'var(--color-text-3)' }}>
                      <span>Invite Code: <strong className="font-mono" style={{ color: 'var(--color-teal)' }}>{activeGroup.invite_code}</strong></span>
                      <button
                        onClick={() => { navigator.clipboard.writeText(activeGroup.invite_code); addToast('Squad invite code copied', 'success') }}
                        className="text-[11px] flex items-center gap-1 cursor-pointer bg-transparent border-none"
                        style={{ color: 'var(--color-accent)' }}
                      >
                        <Copy size={11} /> Copy
                      </button>
                    </div>
                  </div>

                  <button
                    onClick={() => navigate(`/room/${encodeURIComponent(activeGroup.room_id)}?username=${encodeURIComponent(user.username)}&mode=friends`)}
                    className="px-4 py-2.5 rounded-md cursor-pointer border-none font-semibold text-xs flex items-center gap-2 shrink-0"
                    style={{ background: 'var(--color-teal)', color: '#0a0a0a' }}
                  >
                    <MonitorPlay size={14} /> Open Shared Coding Screen
                  </button>
                </div>

                {/* Members */}
                <div className="space-y-1.5">
                  <span className="eyebrow" style={{ fontSize: '10px' }}>Squad Members ({activeGroup.members?.length || 0})</span>
                  <div className="flex flex-wrap gap-1.5">
                    {activeGroup.members?.map(m => (
                      <span key={m.username} className="pill" style={{ fontSize: '11px' }}>
                        <span className="status-dot status-dot--online" />
                        {m.username} {m.role === 'leader' ? '★' : ''}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Shared Problem Queue */}
                <div className="space-y-3">
                  <span className="eyebrow block" style={{ fontSize: '10px' }}>Shared Problem Queue</span>
                  <form onSubmit={handleAddProblem} className="flex flex-col sm:flex-row gap-2">
                    <input type="text" value={probTitle} onChange={e => setProbTitle(e.target.value)} placeholder="Add problem to solve together (e.g. Merge K Sorted Lists)" className="flex-1 min-w-0 px-3 py-1.5 rounded outline-none text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
                    <div className="flex gap-2">
                      <select value={probLang} onChange={e => setProbLang(e.target.value)} className="px-2 py-1.5 rounded outline-none text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
                        <option value="javascript">JS</option>
                        <option value="python">Python</option>
                        <option value="cpp">C++</option>
                      </select>
                      <button type="submit" className="flex-1 sm:flex-initial px-3 py-1.5 rounded cursor-pointer border-none text-xs font-semibold" style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}>
                        Add
                      </button>
                    </div>
                  </form>

                  <div className="space-y-1.5">
                    {activeGroup.problems?.length === 0 ? (
                      <p className="text-xs" style={{ color: 'var(--color-text-3)' }}>No problems queued yet. Add one above or inside the Shared Coding Screen.</p>
                    ) : (
                      activeGroup.problems.map(p => (
                        <div key={p.id} className="p-2.5 rounded flex items-center justify-between gap-2" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                          <div className="flex items-center gap-2 min-w-0">
                            <button onClick={() => handleToggleProblem(activeGroup.id, p)} className="cursor-pointer bg-transparent border-none p-0.5" title="Cycle status (todo -> solving -> solved)">
                              <CheckCircle2 size={14} style={{ color: p.status === 'solved' ? 'var(--color-teal)' : p.status === 'solving' ? '#f0c35a' : 'var(--color-text-3)' }} />
                            </button>
                            <span className="text-xs font-medium truncate" style={{ textDecoration: p.status === 'solved' ? 'line-through' : 'none' }}>{p.title}</span>
                            <span className="pill" style={{ fontSize: '9px' }}>{p.language}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 text-[10px]">
                            {p.assigned_to && <span style={{ color: 'var(--color-text-3)' }}>@{p.assigned_to}</span>}
                            <span className={`pill ${p.status === 'solved' ? 'pill--success' : p.status === 'solving' ? 'pill--accent' : ''}`} style={{ fontSize: '9px', textTransform: 'uppercase' }}>
                              {p.status}
                            </span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  )
}

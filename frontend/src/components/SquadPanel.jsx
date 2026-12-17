import { useEffect, useState } from 'react'
import { useRoom } from '../context/RoomContext'
import { useToast } from './Toast'
import { Users, X, Plus, CheckCircle2, Trash2, Code2, Copy } from 'lucide-react'

export default function SquadPanel({ isOpen, onClose }) {
  const { mainSocket, userName, createFile, files, openTab } = useRoom()
  const { addToast } = useToast()
  const [group, setGroup] = useState(null)
  const [title, setTitle] = useState('')
  const [language, setLanguage] = useState('javascript')

  useEffect(() => {
    if (!mainSocket) return
    const onState = ({ group: g }) => setGroup(g || null)
    const fetchSquad = () => mainSocket.emit('squad:get')
    mainSocket.on('squad:state', onState)
    mainSocket.on('room-joined', fetchSquad)
    mainSocket.on('connect', fetchSquad)
    if (isOpen) fetchSquad()
    return () => {
      mainSocket.off('squad:state', onState)
      mainSocket.off('room-joined', fetchSquad)
      mainSocket.off('connect', fetchSquad)
    }
  }, [mainSocket, isOpen])

  const handleAdd = (e) => {
    e.preventDefault()
    if (!group || !title.trim()) return
    mainSocket?.emit('squad:add-problem', {
      groupId: group.id,
      title: title.trim(),
      language,
      starterCode: `// Squad Problem: ${title.trim()}\n`,
    })
    setTitle('')
  }

  const openProblemFile = (p) => {
    const ext = p.language === 'python' ? 'py' : p.language === 'cpp' ? 'cpp' : 'js'
    const fname = `squad_${p.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 18)}.${ext}`
    const existing = files.find(f => f.name === fname)
    if (existing) openTab(existing.id)
    else createFile(fname, null, p.starter_code || `// ${p.title}\n`)
    addToast(`Opened ${fname} on shared screen`, 'success')
  }

  if (!isOpen) return null

  return (
    <div className="absolute inset-y-0 right-0 z-40 md:relative md:inset-auto h-full w-full md:w-80 flex flex-col shrink-0" style={{ background: 'var(--color-bg)', borderLeft: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }}>
      <div className="flex items-center justify-between px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2">
          <Users size={13} style={{ color: 'var(--color-teal)' }} />
          <span style={{ fontSize: '13px', fontWeight: 600 }}>Friends Squad</span>
        </div>
        <button onClick={onClose} className="p-1 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }}>
          <X size={14} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {!group ? (
          <div className="p-4 rounded-lg text-center space-y-2 text-xs" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text-3)' }}>
            <p>You are collaborating on a shared screen! Create a Squad in the <strong>Friends Panel</strong> to sync a persistent Squad Problem Queue & Invite Code here.</p>
          </div>
        ) : (
          <>
            <div className="p-3 rounded-lg space-y-1.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-teal-border)' }}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">{group.name}</span>
                <button
                  onClick={() => { navigator.clipboard.writeText(group.invite_code); addToast('Invite code copied', 'success') }}
                  className="text-[10px] font-mono flex items-center gap-1 cursor-pointer bg-transparent border-none"
                  style={{ color: 'var(--color-teal)' }}
                >
                  {group.invite_code} <Copy size={10} />
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {group.members?.map(m => (
                  <span key={m.username} className="pill" style={{ fontSize: '9px' }}>{m.username}</span>
                ))}
              </div>
            </div>

            <form onSubmit={handleAdd} className="flex gap-1.5">
              <input type="text" value={title} onChange={e => setTitle(e.target.value)} placeholder="Add shared problem..." className="flex-1 px-2 py-1.5 rounded outline-none text-xs" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
              <select value={language} onChange={e => setLanguage(e.target.value)} className="px-1.5 py-1.5 rounded outline-none text-[11px]" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
                <option value="javascript">JS</option>
                <option value="python">PY</option>
                <option value="cpp">C++</option>
              </select>
              <button type="submit" className="px-2 py-1.5 rounded cursor-pointer border-none" style={{ background: 'var(--color-teal)', color: '#0a0a0a' }}>
                <Plus size={13} />
              </button>
            </form>

            <div className="space-y-1.5">
              {group.problems?.map(p => {
                const nextStatus = p.status === 'solved' ? 'todo' : p.status === 'todo' ? 'solving' : 'solved'
                return (
                  <div key={p.id} className="p-2.5 rounded space-y-1.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                    <div className="flex items-center justify-between gap-1">
                      <button
                        onClick={() => mainSocket?.emit('squad:update-problem', { groupId: group.id, problemId: p.id, status: nextStatus, assignedTo: nextStatus === 'solving' ? userName : p.assigned_to })}
                        className="flex items-center gap-1.5 text-xs font-medium cursor-pointer bg-transparent border-none p-0 text-left min-w-0"
                        style={{ color: 'var(--color-text)' }}
                      >
                        <CheckCircle2 size={13} style={{ color: p.status === 'solved' ? 'var(--color-teal)' : p.status === 'solving' ? '#f0c35a' : 'var(--color-text-3)', flexShrink: 0 }} />
                        <span className="truncate" style={{ textDecoration: p.status === 'solved' ? 'line-through' : 'none' }}>{p.title}</span>
                      </button>
                      <button onClick={() => mainSocket?.emit('squad:delete-problem', { groupId: group.id, problemId: p.id })} className="p-0.5 cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-error)' }}>
                        <Trash2 size={11} />
                      </button>
                    </div>
                    <div className="flex items-center justify-between text-[10px]">
                      <span style={{ color: 'var(--color-text-3)' }}>{p.status.toUpperCase()} {p.assigned_to ? `· @${p.assigned_to}` : ''}</span>
                      <button onClick={() => openProblemFile(p)} className="flex items-center gap-1 cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-accent)' }}>
                        <Code2 size={10} /> Open in Editor
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

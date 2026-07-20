import { useState, useEffect, useCallback } from 'react'
import { useRoom } from '../context/RoomContext'
import { History, RotateCcw, Tag, Clock, User, X, Loader2 } from 'lucide-react'

export default function HistoryPanel({ isOpen, onClose }) {
  const { mainSocket, roomId } = useRoom()
  const [checkpoints, setCheckpoints] = useState([])
  const [saving, setSaving] = useState(false)
  const [label, setLabel] = useState('')

  useEffect(() => {
    if (!mainSocket || !isOpen) return
    mainSocket.emit('checkpoint:list', { roomId })
    const handleList = ({ checkpoints: cp }) => setCheckpoints(cp || [])
    const handleSaved = (cp) => { setCheckpoints(prev => [cp, ...prev]); setSaving(false); setLabel('') }
    mainSocket.on('checkpoint:list', handleList)
    mainSocket.on('checkpoint:saved', handleSaved)
    return () => { mainSocket.off('checkpoint:list', handleList); mainSocket.off('checkpoint:saved', handleSaved) }
  }, [mainSocket, roomId, isOpen])

  const handleSave = useCallback(() => {
    if (!mainSocket || saving) return
    setSaving(true)
    mainSocket.emit('checkpoint:save', { label: label.trim() || 'Manual save' })
  }, [mainSocket, saving, label])

  const handleRestore = useCallback((id) => {
    if (!mainSocket) return
    if (!confirm('Restore? This overwrites current workspace for all users.')) return
    mainSocket.emit('checkpoint:restore', { checkpointId: id })
  }, [mainSocket])

  if (!isOpen) return null

  return (
    <div className="absolute inset-y-0 right-0 z-40 md:relative md:inset-auto h-full w-full md:w-80 flex flex-col shrink-0" style={{ background: 'var(--color-base)', borderLeft: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }}>
      <div className="flex items-center justify-between px-4 py-3 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2">
          <History size={15} style={{ color: 'var(--color-accent)' }} />
          <span className="font-semibold" style={{ fontSize: 'var(--text-sm)' }}>Version History</span>
        </div>
        <button onClick={onClose} className="p-1 rounded-md cursor-pointer" style={{ color: 'var(--color-text-faint)' }} aria-label="Close history"><X size={16} /></button>
      </div>
      <div className="p-3 space-y-2 shrink-0" style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
        <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label (optional)" className="w-full bg-transparent outline-none rounded-lg p-2.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border-subtle)', color: 'var(--color-text-primary)', fontSize: 'var(--text-sm)' }} onKeyDown={(e) => e.key === 'Enter' && handleSave()} />
        <button onClick={handleSave} disabled={saving} className="w-full py-2 rounded-lg font-medium cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)', color: 'var(--color-accent)', fontSize: 'var(--text-sm)' }}>
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Tag size={14} />}
          {saving ? 'Saving...' : 'Create Save Point'}
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {checkpoints.length === 0 && <div className="text-center py-8" style={{ color: 'var(--color-text-faint)', fontSize: 'var(--text-sm)' }}><History size={32} className="mx-auto mb-3 opacity-30" /><p>No checkpoints yet</p></div>}
        {checkpoints.map(cp => (
          <div key={cp.id} className="p-3 rounded-lg group" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border-subtle)' }}>
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1 min-w-0">
                <div className="font-medium truncate" style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-primary)' }}>{cp.label || 'Untitled'}</div>
                <div className="flex items-center gap-3" style={{ fontSize: '10px', color: 'var(--color-text-faint)' }}>
                  <span className="flex items-center gap-1"><User size={10} />{cp.author}</span>
                  <span className="flex items-center gap-1"><Clock size={10} />{new Date(cp.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                </div>
              </div>
              <button onClick={() => handleRestore(cp.id)} className="p-1.5 rounded-md opacity-0 group-hover:opacity-100 cursor-pointer shrink-0" style={{ color: 'var(--color-accent)', background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }} aria-label="Restore" title="Restore this checkpoint"><RotateCcw size={13} /></button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

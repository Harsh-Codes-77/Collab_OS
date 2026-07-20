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

  const getRelativeTime = (dateStr) => {
    const diff = Date.now() - new Date(dateStr).getTime()
    const mins = Math.floor(diff / 60000)
    if (mins < 1) return 'just now'
    if (mins < 60) return `${mins}m ago`
    const hrs = Math.floor(mins / 60)
    if (hrs < 24) return `${hrs}h ago`
    return `${Math.floor(hrs / 24)}d ago`
  }

  return (
    <div className="absolute inset-y-0 right-0 z-40 md:relative md:inset-auto h-full w-full md:w-72 flex flex-col shrink-0" style={{ background: 'var(--color-bg)', borderLeft: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }}>
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2">
          <History size={13} style={{ color: 'var(--color-accent)' }} />
          <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-text)' }}>History</span>
          <span className="pill" style={{ fontSize: '9px', padding: '1px 5px' }}>{checkpoints.length}</span>
        </div>
        <button onClick={onClose} className="p-1 rounded cursor-pointer" style={{ color: 'var(--color-text-3)', background: 'none', border: 'none' }} aria-label="Close history"><X size={14} /></button>
      </div>

      {/* Save */}
      <div className="px-2.5 py-2 space-y-1.5 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Label (optional)"
          className="w-full bg-transparent outline-none rounded-md px-2.5 py-1.5"
          style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '12px' }}
          onKeyDown={(e) => e.key === 'Enter' && handleSave()}
        />
        <button
          onClick={handleSave}
          disabled={saving}
          className="w-full py-1.5 rounded-md font-medium cursor-pointer disabled:opacity-40 flex items-center justify-center gap-1.5"
          style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)', color: 'var(--color-accent)', fontSize: '12px' }}
        >
          {saving ? <Loader2 size={12} className="animate-spin" /> : <Tag size={12} />}
          {saving ? 'Saving...' : 'Create Save Point'}
        </button>
      </div>

      {/* Checkpoint list — kanban-card style */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-1.5">
        {checkpoints.length === 0 && (
          <div className="text-center py-8" style={{ color: 'var(--color-text-3)', fontSize: '12px' }}>
            <History size={28} className="mx-auto mb-2 opacity-20" />
            <p>No checkpoints yet</p>
          </div>
        )}
        {checkpoints.map(cp => (
          <div key={cp.id} className="rounded-md p-2.5 group" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium truncate" style={{ fontSize: '12px', color: 'var(--color-text)' }}>{cp.label || 'Untitled'}</span>
                  <span className={`pill ${cp.label === 'Auto-save' || cp.label?.startsWith('Auto') ? '' : 'pill--accent'}`} style={{ fontSize: '8px', padding: '0px 4px' }}>
                    {cp.label === 'Auto-save' || cp.label?.startsWith('Auto') ? 'Auto' : 'Manual'}
                  </span>
                </div>
                <div className="flex items-center gap-2.5" style={{ fontSize: '10px', color: 'var(--color-text-2)' }}>
                  <span className="flex items-center gap-1"><User size={9} />{cp.author}</span>
                  <span className="flex items-center gap-1"><Clock size={9} />{getRelativeTime(cp.created_at)}</span>
                </div>
              </div>
              <button
                onClick={() => handleRestore(cp.id)}
                className="p-1 rounded opacity-0 group-hover:opacity-100 cursor-pointer shrink-0"
                style={{ color: 'var(--color-accent)', background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}
                aria-label="Restore"
                title="Restore this checkpoint"
              >
                <RotateCcw size={11} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

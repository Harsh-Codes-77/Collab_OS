import { useState, useEffect, useCallback, useRef } from 'react'
import { useRoom } from '../context/RoomContext'
import { useToast } from './Toast'
import { History, RotateCcw, Tag, Clock, User, X, Loader2, FileDiff } from 'lucide-react'
import DiffViewer from './DiffViewer'

export default function HistoryPanel({ isOpen, onClose }) {
  const { mainSocket, roomId, files, activeFileId, getFileContent, isReadOnly } = useRoom()
  const { addToast } = useToast()
  const [checkpoints, setCheckpoints] = useState([])
  const [saving, setSaving] = useState(false)
  const [label, setLabel] = useState('')
  const [diffData, setDiffData] = useState(null)

  const saveTimerRef = useRef(null)

  useEffect(() => {
    if (!mainSocket || !isOpen) return
    mainSocket.emit('checkpoint:list', { roomId })

    const handleList = ({ checkpoints: cp }) => setCheckpoints(cp || [])
    const handleSaved = (cp) => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      setCheckpoints(prev => [cp, ...prev.filter(item => item.id !== cp.id)])
      setSaving(false)
      setLabel('')
      addToast(`Save point "${cp.label}" created`, 'success')
    }
    const handleError = ({ message }) => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      setSaving(false)
      addToast(message || 'Failed to create save point', 'error')
    }
    const handlePreview = ({ files: cpFiles }) => {
      if (!cpFiles || cpFiles.length === 0) {
        addToast('No files in checkpoint', 'info')
        return
      }
      const activeFile = files.find(f => f.id === activeFileId)
      const matched = (activeFile && cpFiles.find(f => f.id === activeFile.id || f.name === activeFile.name)) || cpFiles[0]
      const currentContent = (activeFile && getFileContent(activeFile.id)?.toString()) || ''
      setDiffData({
        filename: matched.name,
        language: matched.language || 'plaintext',
        original: matched.content || '',
        modified: currentContent,
      })
    }

    mainSocket.on('checkpoint:list', handleList)
    mainSocket.on('checkpoint:saved', handleSaved)
    mainSocket.on('checkpoint:error', handleError)
    mainSocket.on('checkpoint:preview', handlePreview)

    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      mainSocket.off('checkpoint:list', handleList)
      mainSocket.off('checkpoint:saved', handleSaved)
      mainSocket.off('checkpoint:error', handleError)
      mainSocket.off('checkpoint:preview', handlePreview)
    }
  }, [mainSocket, roomId, isOpen, addToast, files, activeFileId, getFileContent])

  const handleSave = useCallback(() => {
    if (saving || isReadOnly) return
    if (!mainSocket || !mainSocket.connected) {
      addToast('Connection lost. Please wait a moment and try again.', 'error')
      return
    }
    setSaving(true)
    mainSocket.emit('checkpoint:save', { label: label.trim() || 'Manual save' })

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      setSaving(prev => {
        if (prev) {
          addToast('Save point creation timed out. Please try again.', 'error')
          return false
        }
        return false
      })
    }, 5000)
  }, [mainSocket, saving, label, addToast, isReadOnly])

  const handleRestore = useCallback((id) => {
    if (isReadOnly) return
    if (!mainSocket || !mainSocket.connected) {
      addToast('Connection lost. Cannot restore checkpoint right now.', 'error')
      return
    }
    if (!confirm('Restore this save point? This will overwrite the current workspace for all participants.')) return
    mainSocket.emit('checkpoint:restore', { checkpointId: id })
  }, [mainSocket, addToast, isReadOnly])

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
    <>
      <div className="absolute inset-y-0 right-0 z-40 md:relative md:inset-auto h-full w-full md:w-72 flex flex-col shrink-0" style={{ background: 'var(--color-bg)', borderLeft: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }}>
        <div className="flex items-center justify-between px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
          <div className="flex items-center gap-2">
            <History size={13} style={{ color: 'var(--color-accent)' }} />
            <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-text)' }}>History</span>
            <span className="pill" style={{ fontSize: '9px', padding: '1px 5px' }}>{checkpoints.length}</span>
          </div>
          <button onClick={onClose} className="p-1 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }} aria-label="Close history"><X size={14} /></button>
        </div>

        {!isReadOnly && (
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
        )}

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
                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 shrink-0">
                  <button
                    onClick={() => mainSocket?.emit('checkpoint:preview', { checkpointId: cp.id })}
                    className="p-1 rounded cursor-pointer"
                    style={{ color: 'var(--color-text-4)', background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}
                    aria-label="Compare diff"
                    title="Compare diff against current file"
                  >
                    <FileDiff size={11} />
                  </button>
                  {!isReadOnly && (
                    <button
                      onClick={() => handleRestore(cp.id)}
                      className="p-1 rounded cursor-pointer"
                      style={{ color: 'var(--color-accent)', background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}
                      aria-label="Restore"
                      title="Restore this checkpoint"
                    >
                      <RotateCcw size={11} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {diffData && (
        <DiffViewer
          filename={`${diffData.filename} (Checkpoint → Current)`}
          language={diffData.language}
          original={diffData.original}
          modified={diffData.modified}
          onClose={() => setDiffData(null)}
        />
      )}
    </>
  )
}

import { useState, useEffect } from 'react'
import { useRoom } from '../context/RoomContext'
import { MessageSquarePlus, Check, RotateCcw, Trash2, X, Send, MapPin } from 'lucide-react'

export default function CommentsPanel({ isOpen, onClose, initialTarget = null }) {
  const {
    comments, addComment, replyComment, toggleResolveComment, deleteComment,
    files, activeFileId, openTab, isReadOnly
  } = useRoom()

  const [filter, setFilter] = useState('open') // 'open' | 'resolved' | 'all'
  const [newText, setNewText] = useState('')
  const [lineNumber, setLineNumber] = useState(initialTarget?.lineNumber || 1)
  const [replyTexts, setReplyTexts] = useState({})

  useEffect(() => {
    if (initialTarget?.lineNumber) {
      setLineNumber(initialTarget.lineNumber)
    }
  }, [initialTarget])

  const activeFile = files.find(f => f.id === activeFileId)

  const handleAdd = (e) => {
    e.preventDefault()
    if (!newText.trim() || !activeFile) return
    addComment({
      fileId: activeFile.id,
      fileName: activeFile.name,
      lineNumber,
      text: newText,
    })
    setNewText('')
  }

  const handleReply = (commentId) => {
    const txt = replyTexts[commentId]
    if (!txt?.trim()) return
    replyComment(commentId, txt)
    setReplyTexts(prev => ({ ...prev, [commentId]: '' }))
  }

  const jumpToComment = (c) => {
    if (c.fileId && c.fileId !== activeFileId) {
      openTab(c.fileId)
    }
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('collabos-reveal-line', { detail: { lineNumber: c.lineNumber } }))
    }, 80)
  }

  if (!isOpen) return null

  const filtered = (comments || []).filter(c => {
    if (filter === 'open') return !c.resolved
    if (filter === 'resolved') return !!c.resolved
    return true
  })

  return (
    <div className="absolute inset-y-0 right-0 z-40 md:relative md:inset-auto h-full w-full md:w-80 flex flex-col shrink-0" style={{ background: 'var(--color-bg)', borderLeft: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }}>
      <div className="flex items-center justify-between px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2">
          <MessageSquarePlus size={13} style={{ color: 'var(--color-accent)' }} />
          <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text)' }}>Code Comments</span>
          <span className="pill" style={{ fontSize: '9px', padding: '1px 5px' }}>{comments.length}</span>
        </div>
        <button onClick={onClose} className="p-1 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }} aria-label="Close comments">
          <X size={14} />
        </button>
      </div>

      {/* Add Comment Form (writable participants only) */}
      {!isReadOnly ? (
        <form onSubmit={handleAdd} className="p-2.5 space-y-2 shrink-0" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
          <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--color-text-3)' }}>
            <span className="truncate font-mono">{activeFile?.name || 'No file'}</span>
            <span className="ml-auto">Line:</span>
            <input
              type="number"
              min={1}
              value={lineNumber}
              onChange={(e) => setLineNumber(Number(e.target.value) || 1)}
              className="w-14 px-1.5 py-0.5 rounded outline-none font-mono"
              style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '11px' }}
            />
          </div>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              placeholder="Add line comment..."
              className="flex-1 px-2.5 py-1.5 rounded outline-none"
              style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '12px' }}
            />
            <button type="submit" disabled={!newText.trim() || !activeFile} className="px-2.5 py-1.5 rounded cursor-pointer border-none disabled:opacity-30" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)' }}>
              <Send size={12} />
            </button>
          </div>
        </form>
      ) : (
        <div className="px-3 py-2 text-[11px]" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)', color: 'var(--color-text-3)' }}>
          Read-only view — commenting disabled.
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex gap-1 px-2.5 py-1.5 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
        {['open', 'resolved', 'all'].map(f => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className="flex-1 py-1 rounded text-[11px] capitalize cursor-pointer"
            style={{
              background: filter === f ? 'var(--color-accent-muted)' : 'transparent',
              border: `1px solid ${filter === f ? 'var(--color-accent-border)' : 'transparent'}`,
              color: filter === f ? 'var(--color-accent)' : 'var(--color-text-3)',
            }}
          >
            {f}
          </button>
        ))}
      </div>

      {/* Threads */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {filtered.length === 0 ? (
          <div className="text-center py-8 text-xs" style={{ color: 'var(--color-text-3)' }}>
            No {filter} comments yet.
          </div>
        ) : (
          filtered.map(c => (
            <div key={c.id} className="rounded-md p-2.5 space-y-2" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', opacity: c.resolved ? 0.7 : 1 }}>
              <div className="flex items-center justify-between gap-2">
                <button onClick={() => jumpToComment(c)} className="flex items-center gap-1 text-[11px] font-mono cursor-pointer bg-transparent border-none p-0 hover:underline" style={{ color: 'var(--color-accent)' }}>
                  <MapPin size={10} /> {c.fileName}:L{c.lineNumber}
                </button>
                {!isReadOnly && (
                  <div className="flex items-center gap-1">
                    <button onClick={() => toggleResolveComment(c.id)} className="p-1 rounded cursor-pointer bg-transparent border-none hover:bg-white/10" style={{ color: c.resolved ? 'var(--color-teal)' : 'var(--color-text-3)' }} title={c.resolved ? 'Reopen' : 'Resolve'}>
                      {c.resolved ? <RotateCcw size={11} /> : <Check size={11} />}
                    </button>
                    <button onClick={() => deleteComment(c.id)} className="p-1 rounded cursor-pointer bg-transparent border-none hover:bg-white/10" style={{ color: 'var(--color-error)' }} title="Delete">
                      <Trash2 size={11} />
                    </button>
                  </div>
                )}
              </div>

              <div className="text-xs">
                <span className="font-medium" style={{ color: c.color || 'var(--color-accent)' }}>{c.author}: </span>
                <span style={{ color: 'var(--color-text-4)' }}>{c.text}</span>
              </div>

              {c.replies?.length > 0 && (
                <div className="pl-2.5 space-y-1" style={{ borderLeft: '2px solid var(--color-border)' }}>
                  {c.replies.map(r => (
                    <div key={r.id} className="text-[11px]">
                      <span className="font-medium" style={{ color: r.color || 'var(--color-text)' }}>{r.author}: </span>
                      <span style={{ color: 'var(--color-text-3)' }}>{r.text}</span>
                    </div>
                  ))}
                </div>
              )}

              {!isReadOnly && (
                <div className="flex gap-1 pt-1">
                  <input
                    type="text"
                    value={replyTexts[c.id] || ''}
                    onChange={(e) => setReplyTexts(prev => ({ ...prev, [c.id]: e.target.value }))}
                    onKeyDown={(e) => e.key === 'Enter' && handleReply(c.id)}
                    placeholder="Reply..."
                    className="flex-1 px-2 py-1 rounded outline-none text-[11px]"
                    style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                  />
                  <button onClick={() => handleReply(c.id)} className="px-2 py-1 rounded cursor-pointer border-none" style={{ background: 'var(--color-surface-raised)', color: 'var(--color-text-3)' }}>
                    <Send size={10} />
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  )
}

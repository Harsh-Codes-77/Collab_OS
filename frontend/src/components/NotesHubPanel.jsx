import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useRoom } from '../context/RoomContext'
import { useToast } from './Toast'
import { saveAs } from 'file-saver'
import { FileText, Plus, Trash2, Download, X, Eye, Edit3, Lock, Users, User, Code, Upload, Sparkles, Loader2 } from 'lucide-react'
import DocumentImportModal from './DocumentImportModal'
import { BACKEND_URL } from '../utils/helpers'

export default function NotesHubPanel({ isOpen, onClose }) {
  const { mainSocket, isHost, userRole, isReadOnly, roomId, userName, sessionToken, files, activeFileId } = useRoom()
  const { addToast } = useToast()
  const fileInputRef = useRef(null)

  const [scope, setScope] = useState('shared')
  const [notesData, setNotesData] = useState({ shared: [], personal: [], hostPrivate: [] })
  const [activeNoteId, setActiveNoteId] = useState(null)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [preview, setPreview] = useState(false)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [cursorLine, setCursorLine] = useState(1)
  const [extractModalOpen, setExtractModalOpen] = useState(false)
  const activeNoteIdRef = useRef(activeNoteId)
  activeNoteIdRef.current = activeNoteId

  useEffect(() => {
    const onCursor = (e) => {
      if (e.detail?.line) setCursorLine(e.detail.line)
    }
    window.addEventListener('collabos-cursor', onCursor)
    return () => window.removeEventListener('collabos-cursor', onCursor)
  }, [])

  useEffect(() => {
    if (!mainSocket || !isOpen) return
    const fetchList = () => mainSocket.emit('notes:list')
    fetchList()

    const onList = (data) => {
      setNotesData(data || { shared: [], personal: [], hostPrivate: [] })
    }
    const onUpdated = ({ scope: updatedScope, note }) => {
      const key = updatedScope === 'host_private' ? 'hostPrivate' : updatedScope
      setNotesData(prev => {
        const list = prev[key] || []
        const exists = list.some(n => n.id === note.id)
        const nextList = exists
          ? list.map(n => n.id === note.id ? note : n)
          : [note, ...list]
        return { ...prev, [key]: nextList }
      })
      setSaving(false)
    }
    const onDeleted = ({ id, scope: delScope }) => {
      const key = delScope === 'host_private' ? 'hostPrivate' : delScope
      setNotesData(prev => ({
        ...prev,
        [key]: (prev[key] || []).filter(n => n.id !== id),
      }))
      if (activeNoteIdRef.current === id) {
        setActiveNoteId(null)
        setTitle('')
        setContent('')
      }
    }

    mainSocket.on('notes:list', onList)
    mainSocket.on('notes:updated', onUpdated)
    mainSocket.on('notes:deleted', onDeleted)
    mainSocket.on('room-joined', fetchList)
    mainSocket.on('connect', fetchList)
    return () => {
      mainSocket.off('notes:list', onList)
      mainSocket.off('notes:updated', onUpdated)
      mainSocket.off('notes:deleted', onDeleted)
      mainSocket.off('room-joined', fetchList)
      mainSocket.off('connect', fetchList)
    }
  }, [mainSocket, isOpen])

  const currentList = useMemo(
    () => (scope === 'host_private' ? notesData.hostPrivate : (notesData[scope] || [])),
    [scope, notesData]
  )

  useEffect(() => {
    if (currentList.length > 0 && !currentList.some(n => n.id === activeNoteId)) {
      const first = currentList[0]
      setActiveNoteId(first.id)
      setTitle(first.title)
      setContent(first.content)
    } else if (currentList.length === 0) {
      setActiveNoteId(null)
      setTitle('')
      setContent('')
    }
  }, [scope, currentList, activeNoteId])

  const selectNote = (note) => {
    setActiveNoteId(note.id)
    setTitle(note.title)
    setContent(note.content)
  }

  const handleNewNote = () => {
    const newId = `note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const defaultTitle = scope === 'shared' ? 'Shared Note' : scope === 'host_private' ? 'Host Evaluation Note' : 'Personal Note'
    setActiveNoteId(newId)
    setTitle(defaultTitle)
    setContent('')
    mainSocket?.emit('notes:save', { id: newId, scope, title: defaultTitle, content: '' })
  }

  const handleSave = useCallback((nextTitle = title, nextContent = content) => {
    if (!mainSocket || !activeNoteId) return
    setSaving(true)
    mainSocket.emit('notes:save', {
      id: activeNoteId,
      scope,
      title: nextTitle || 'Untitled Note',
      content: nextContent,
    })
  }, [mainSocket, activeNoteId, scope, title, content])

  const handleUploadFile = async (file) => {
    if (!file) return
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('scope', scope)
      fd.append('username', userName)
      fd.append('sessionToken', sessionToken)

      const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/notes/upload`, {
        method: 'POST',
        credentials: 'include',
        headers: (() => {
          const m = document.cookie.match(/(?:^|;\s*)collabos_csrf=([^;]+)/)
          return m?.[1] ? { 'X-CSRF-Token': decodeURIComponent(m[1]) } : undefined
        })(),
        body: fd,
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Upload failed')

      const key = scope === 'host_private' ? 'hostPrivate' : scope
      setNotesData(prev => ({
        ...prev,
        [key]: [data.note, ...(prev[key] || []).filter(n => n.id !== data.note.id)],
      }))
      setActiveNoteId(data.note.id)
      setTitle(data.note.title)
      setContent(data.note.content)
      addToast(`Uploaded & extracted "${file.name}"`, 'success')
    } catch (err) {
      addToast(err.message, 'error')
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleDelete = (id) => {
    mainSocket?.emit('notes:delete', { id })
  }

  const insertFileRef = () => {
    const activeFile = files.find(f => f.id === activeFileId)
    if (!activeFile) return
    const snippet = `\n> Ref: \`${activeFile.name}:L${cursorLine}\`\n`
    const next = content + snippet
    setContent(next)
    if (activeNoteId) handleSave(title, next)
  }

  const handleExportMd = () => {
    const md = `# ${title || 'CollabOS Note'}\n\n${content}`
    saveAs(new Blob([md], { type: 'text/markdown' }), `${(title || 'note').replace(/\s+/g, '-').toLowerCase()}-${roomId}.md`)
    addToast('Note exported as Markdown', 'success')
  }

  if (!isOpen) return null

  const readOnlyScope = scope === 'shared' && isReadOnly

  return (
    <>
      <div className="absolute inset-y-0 right-0 z-40 md:relative md:inset-auto h-full w-full md:w-80 flex flex-col shrink-0" style={{ background: 'var(--color-bg)', borderLeft: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }}>
        <div className="flex items-center justify-between px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
          <div className="flex items-center gap-2">
            <FileText size={13} style={{ color: 'var(--color-accent)' }} />
            <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text)' }}>Notes Hub</span>
          </div>
          <div className="flex items-center gap-1">
            {activeNoteId && (
              <>
                <button onClick={() => setPreview(p => !p)} className="p-1 rounded cursor-pointer bg-transparent border-none hover:bg-white/5" style={{ color: preview ? 'var(--color-accent)' : 'var(--color-text-3)' }} title={preview ? 'Edit' : 'Preview'}>
                  {preview ? <Edit3 size={13} /> : <Eye size={13} />}
                </button>
                <button onClick={handleExportMd} className="p-1 rounded cursor-pointer bg-transparent border-none hover:bg-white/5" style={{ color: 'var(--color-text-3)' }} title="Export .md">
                  <Download size={13} />
                </button>
              </>
            )}
            <button onClick={onClose} className="p-1 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }} aria-label="Close notes">
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Scope Tabs */}
        <div className="flex gap-1 px-2.5 py-2 shrink-0" style={{ borderBottom: '1px solid var(--color-border)', background: 'var(--color-surface)' }}>
          <button onClick={() => setScope('shared')} className="flex-1 py-1 rounded flex items-center justify-center gap-1 text-[11px] cursor-pointer" style={{ background: scope === 'shared' ? 'var(--color-accent-muted)' : 'transparent', border: `1px solid ${scope === 'shared' ? 'var(--color-accent-border)' : 'transparent'}`, color: scope === 'shared' ? 'var(--color-accent)' : 'var(--color-text-3)' }}>
            <Users size={11} /> Shared
          </button>
          <button onClick={() => setScope('personal')} className="flex-1 py-1 rounded flex items-center justify-center gap-1 text-[11px] cursor-pointer" style={{ background: scope === 'personal' ? 'var(--color-accent-muted)' : 'transparent', border: `1px solid ${scope === 'personal' ? 'var(--color-accent-border)' : 'transparent'}`, color: scope === 'personal' ? 'var(--color-accent)' : 'var(--color-text-3)' }}>
            <User size={11} /> Personal
          </button>
          {isHost && (
            <button onClick={() => setScope('host_private')} className="flex-1 py-1 rounded flex items-center justify-center gap-1 text-[11px] cursor-pointer" style={{ background: scope === 'host_private' ? 'var(--color-accent-muted)' : 'transparent', border: `1px solid ${scope === 'host_private' ? 'var(--color-accent-border)' : 'transparent'}`, color: scope === 'host_private' ? 'var(--color-accent)' : 'var(--color-text-3)' }}>
              <Lock size={11} /> Host
            </button>
          )}
        </div>

        {/* Note Actions & List */}
        <div className="px-2.5 py-2 space-y-1.5 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
          <div className="flex items-center justify-between gap-1">
            <span className="eyebrow truncate" style={{ fontSize: '9px' }}>
              {scope === 'shared' ? 'Room Notes' : scope === 'personal' ? 'My Notes' : 'Host-Only'}
            </span>
            {!readOnlyScope && (
              <div className="flex items-center gap-1">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.docx,.txt,.md,.csv"
                  className="hidden"
                  onChange={(e) => handleUploadFile(e.target.files?.[0])}
                />
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  className="flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded cursor-pointer"
                  style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text-4)' }}
                  title="Upload PDF/DOCX/TXT/MD"
                >
                  {uploading ? <Loader2 size={10} className="animate-spin" /> : <Upload size={10} />}
                  Upload
                </button>
                <button onClick={handleNewNote} className="flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded cursor-pointer border-none" style={{ background: 'var(--color-accent-muted)', color: 'var(--color-accent)' }}>
                  <Plus size={10} /> New
                </button>
              </div>
            )}
          </div>

          {currentList.length > 0 && (
            <div className="flex gap-1 overflow-x-auto pb-0.5">
              {currentList.map(n => (
                <div
                  key={n.id}
                  onClick={() => selectNote(n)}
                  className="flex items-center gap-1.5 px-2 py-1 rounded text-[11px] cursor-pointer shrink-0 max-w-[145px]"
                  style={{
                    background: activeNoteId === n.id ? 'var(--color-surface-raised)' : 'var(--color-surface)',
                    border: `1px solid ${activeNoteId === n.id ? 'var(--color-accent-border)' : 'var(--color-border)'}`,
                    color: activeNoteId === n.id ? 'var(--color-text)' : 'var(--color-text-4)',
                  }}
                >
                  <span className="truncate">{n.title}</span>
                  {!readOnlyScope && (
                    <button
                      onClick={(e) => { e.stopPropagation(); handleDelete(n.id) }}
                      className="p-0.5 hover:text-red-400 cursor-pointer bg-transparent border-none"
                      style={{ color: 'var(--color-text-3)' }}
                    >
                      <Trash2 size={10} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Editor / Preview */}
        {!activeNoteId ? (
          <div className="flex-1 flex flex-col items-center justify-center p-4 text-center space-y-2.5">
            <FileText size={26} style={{ opacity: 0.25 }} />
            <p style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>
              Create a note or upload PDF / DOCX / Markdown lecture notes.
            </p>
            {!readOnlyScope && (
              <div className="flex gap-2">
                <button onClick={() => fileInputRef.current?.click()} className="px-3 py-1.5 rounded flex items-center gap-1 cursor-pointer" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '11px' }}>
                  <Upload size={11} /> Upload File
                </button>
                <button onClick={handleNewNote} className="px-3 py-1.5 rounded cursor-pointer border-none" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)', fontSize: '11px', fontWeight: 600 }}>
                  Blank Note
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 flex flex-col p-2.5 gap-2 min-h-0">
            <input
              type="text"
              value={title}
              readOnly={readOnlyScope}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => handleSave()}
              placeholder="Note title..."
              className="w-full px-2.5 py-1.5 rounded outline-none font-medium"
              style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '12px' }}
            />

            {preview ? (
              <div className="flex-1 overflow-y-auto p-2.5 rounded space-y-1.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', fontSize: '12px', color: 'var(--color-text-4)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                {content || <span style={{ color: 'var(--color-text-3)' }}>Empty note</span>}
              </div>
            ) : (
              <textarea
                value={content}
                readOnly={readOnlyScope}
                onChange={(e) => setContent(e.target.value)}
                onBlur={() => handleSave()}
                placeholder="Write markdown notes, todos, observations..."
                className="flex-1 w-full rounded p-2.5 outline-none resize-none font-mono"
                style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '12px', lineHeight: 1.6 }}
              />
            )}

            <div className="flex items-center justify-between gap-1.5 shrink-0 flex-wrap">
              {!readOnlyScope && (
                <button onClick={insertFileRef} className="px-2 py-1 rounded flex items-center gap-1 cursor-pointer" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text-3)', fontSize: '10px' }} title="Insert active file & line">
                  <Code size={10} /> + Ref
                </button>
              )}
              {isHost && userRole !== 'student' && content.trim() && (
                <button onClick={() => setExtractModalOpen(true)} className="px-2 py-1 rounded flex items-center gap-1 cursor-pointer" style={{ background: 'var(--color-teal-muted)', border: '1px solid var(--color-teal-border)', color: 'var(--color-teal)', fontSize: '10px', fontWeight: 500 }} title="Auto-create Exam from this Note">
                  <Sparkles size={10} /> To Exam
                </button>
              )}
              {!readOnlyScope && (
                <button onClick={() => handleSave()} className="px-3 py-1 rounded cursor-pointer border-none ml-auto" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)', fontSize: '11px', fontWeight: 600 }}>
                  {saving ? 'Saving...' : 'Save'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <DocumentImportModal
        isOpen={extractModalOpen}
        onClose={() => setExtractModalOpen(false)}
        initialText={content}
        initialFilename={`${title || 'notes'}.md`}
      />
    </>
  )
}

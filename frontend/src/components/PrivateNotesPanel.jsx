import { useState, useEffect } from 'react'
import { useRoom } from '../context/RoomContext'
import { FileText, X } from 'lucide-react'

export default function PrivateNotesPanel({ isOpen, onClose }) {
  const { yMeta } = useRoom()
  const [notes, setNotes] = useState('')

  useEffect(() => {
    const updateNotes = () => {
      setNotes(yMeta.get('private_notes') || '')
    }
    updateNotes()
    yMeta.observe(updateNotes)
    return () => yMeta.unobserve(updateNotes)
  }, [yMeta])

  const handleChange = (e) => {
    const text = e.target.value
    setNotes(text)
    yMeta.set('private_notes', text)
  }

  if (!isOpen) return null

  return (
    <div className="absolute inset-y-0 right-0 z-40 md:relative md:inset-auto h-full w-full md:w-72 flex flex-col shrink-0" style={{ background: 'var(--color-bg)', borderLeft: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }}>
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2">
          <FileText size={13} style={{ color: 'var(--color-accent)' }} />
          <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-text)' }}>Private Notes</span>
          <span className="pill pill--accent" style={{ fontSize: '9px', padding: '1px 5px' }}>Host only</span>
        </div>
        <button onClick={onClose} className="p-1 rounded cursor-pointer transition-colors hover:bg-white/10" style={{ color: 'var(--color-text-3)', background: 'none', border: 'none' }}>
          <X size={14} />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 flex flex-col p-2">
        <textarea
          value={notes}
          onChange={handleChange}
          placeholder="Notes about the candidate (only visible to you)..."
          className="flex-1 w-full rounded-md p-2 outline-none resize-none"
          style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '12px', lineHeight: 1.6 }}
        />
      </div>
    </div>
  )
}

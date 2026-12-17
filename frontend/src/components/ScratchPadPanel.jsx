import { useEffect, useState } from 'react'
import { Editor } from '@monaco-editor/react'
import { X } from 'lucide-react'
import { useRoom } from '../context/RoomContext'
import { configureLocalMonaco } from '../utils/monacoSetup'

configureLocalMonaco()

export default function ScratchPadPanel({ isOpen, onClose }) {
  const { roomId, userName } = useRoom()
  const [content, setContent] = useState('')
  
  const storageKey = `collabos-scratchpad-${roomId}-${userName}`

  useEffect(() => {
    if (isOpen) {
      setContent(localStorage.getItem(storageKey) || '')
    }
  }, [isOpen, storageKey])

  const handleChange = (val) => {
    setContent(val || '')
    localStorage.setItem(storageKey, val || '')
  }

  if (!isOpen) return null

  return (
    <div className="absolute inset-y-0 right-0 z-40 md:relative md:inset-auto h-full w-full md:w-80 flex flex-col shrink-0" style={{ background: 'var(--color-bg)', borderLeft: '1px solid var(--color-border)' }}>
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2.5 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--color-text)' }}>Private Scratchpad</span>
        <button onClick={onClose} className="p-1 rounded cursor-pointer transition-colors hover:bg-white/5" style={{ color: 'var(--color-text-3)', border: 'none', background: 'transparent' }} aria-label="Close scratchpad">
          <X size={14} />
        </button>
      </div>

      {/* Editor Container */}
      <div className="flex-1 relative">
        <div className="absolute inset-0">
          <Editor
            value={content}
            onChange={handleChange}
            language="markdown"
            theme="vs-dark"
            options={{
              minimap: { enabled: false },
              lineNumbers: 'off',
              folding: false,
              wordWrap: 'on',
              scrollBeyondLastLine: false,
              fontSize: 13,
              fontFamily: 'var(--font-mono, monospace)',
              padding: { top: 12, bottom: 12 },
              renderLineHighlight: 'none',
              automaticLayout: true
            }}
          />
        </div>
      </div>
    </div>
  )
}

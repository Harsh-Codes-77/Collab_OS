import { DiffEditor } from '@monaco-editor/react'
import { X } from 'lucide-react'
import { configureLocalMonaco } from '../utils/monacoSetup'

configureLocalMonaco()

export default function DiffViewer({ original, modified, language, filename, onClose }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 md:p-8" style={{ background: 'rgba(0, 0, 0, 0.5)', backdropFilter: 'blur(4px)' }}>
      <div className="w-full max-w-5xl h-full max-h-[80vh] flex flex-col rounded-lg overflow-hidden shadow-2xl" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
        <div className="flex items-center justify-between px-4 py-2 shrink-0" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
          <div className="font-medium" style={{ fontSize: '13px', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}>
            Changes in {filename}
          </div>
          <button onClick={onClose} className="p-1 rounded transition-colors hover:bg-white/10" style={{ color: 'var(--color-text-3)' }}>
            <X size={14} />
          </button>
        </div>
        <div className="flex-1 relative">
          <DiffEditor
            original={original}
            modified={modified}
            language={language}
            theme="collabos-dark"
            options={{
              minimap: { enabled: false },
              fontSize: parseInt(localStorage.getItem('collabos-font-size') || '15'),
              fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
              padding: { top: 16 },
              renderSideBySide: true,
              readOnly: true,
              scrollBeyondLastLine: false,
            }}
          />
        </div>
      </div>
    </div>
  )
}

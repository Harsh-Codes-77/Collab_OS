import { useState } from 'react'
import { X, Clock, FileDiff, ChevronRight, User } from 'lucide-react'
import DiffViewer from './DiffViewer'

export default function AwaySummaryPanel({ summary, onClose }) {
  const [selectedFile, setSelectedFile] = useState(null)

  if (!summary) return null

  const minsAway = Math.floor(summary.timeAway / 60000)

  return (
    <>
      <div className="fixed bottom-4 right-4 z-50 w-80 shadow-2xl rounded-lg overflow-hidden flex flex-col pointer-events-auto" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }}>
        {/* Header */}
        <div className="flex items-center justify-between px-3 py-2 shrink-0" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
          <div className="flex items-center gap-2">
            <Clock size={14} style={{ color: 'var(--color-accent)' }} />
            <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text)' }}>While you were away</span>
          </div>
          <button onClick={onClose} className="p-1 rounded transition-colors hover:bg-white/10" style={{ color: 'var(--color-text-3)' }}>
            <X size={14} />
          </button>
        </div>
        
        {/* Body */}
        <div className="p-3">
          <p className="mb-3" style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>
            You were away for {minsAway} min{minsAway !== 1 ? 's' : ''}. Here's what changed:
          </p>
          
          <ul className="space-y-2">
            {summary.files.map((file, i) => (
              <li 
                key={i} 
                onClick={() => setSelectedFile(file)}
                className="group flex flex-col gap-1.5 p-2 rounded cursor-pointer transition-colors"
                style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 font-medium" style={{ fontSize: '12px', color: 'var(--color-text)' }}>
                    <FileDiff size={12} style={{ color: 'var(--color-text-3)' }} />
                    <span className="truncate">{file.name}</span>
                  </div>
                  <div className="flex items-center gap-2" style={{ fontSize: '10px' }}>
                    <span style={{ color: file.deltaLines > 0 ? 'var(--color-green)' : file.deltaLines < 0 ? 'var(--color-red)' : 'var(--color-text-4)' }}>
                      {file.deltaLines > 0 ? '+' : ''}{file.deltaLines} lines
                    </span>
                    <ChevronRight size={12} className="opacity-0 group-hover:opacity-100 transition-opacity" style={{ color: 'var(--color-accent)' }} />
                  </div>
                </div>
                
                {file.authors.length > 0 && (
                  <div className="flex items-center gap-1" style={{ fontSize: '10px', color: 'var(--color-text-4)' }}>
                    <User size={10} />
                    <span className="truncate">Edited by {file.authors.join(', ')}</span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>

      {selectedFile && (
        <DiffViewer
          filename={selectedFile.name}
          language={selectedFile.language}
          original={selectedFile.originalText}
          modified={selectedFile.modifiedText}
          onClose={() => setSelectedFile(null)}
        />
      )}
    </>
  )
}

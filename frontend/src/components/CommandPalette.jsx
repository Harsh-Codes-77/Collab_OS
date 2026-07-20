import { useState, useEffect, useRef, useMemo } from 'react'
import { useRoom } from '../context/RoomContext'
import { Search, File, Play, MessageSquare, Link, Download, History, Terminal, Command } from 'lucide-react'

const ICONS = { file: File, run: Play, chat: MessageSquare, link: Link, download: Download, history: History, terminal: Terminal }

export default function CommandPalette({ isOpen, onClose, onAction }) {
  const { files, openTab, roomId } = useRoom()
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const inputRef = useRef(null)

  const commands = useMemo(() => {
    const cmds = [
      ...files.filter(f => f.type === 'file').map(f => ({ id: `file-${f.id}`, label: f.name, category: 'Files', icon: 'file', action: () => { openTab(f.id); onClose() } })),
      { id: 'run', label: 'Run Code', category: 'Actions', icon: 'run', action: () => { onAction('run'); onClose() } },
      { id: 'chat', label: 'Toggle Chat', category: 'Actions', icon: 'chat', action: () => { onAction('chat'); onClose() } },
      { id: 'history', label: 'Version History', category: 'Actions', icon: 'history', action: () => { onAction('history'); onClose() } },
      { id: 'console', label: 'Toggle Console', category: 'Actions', icon: 'terminal', action: () => { onAction('console'); onClose() } },
      { id: 'copy-link', label: 'Copy Invite Link', category: 'Actions', icon: 'link', action: () => { const inviteUrl = `${window.location.origin}/?room=${encodeURIComponent(roomId)}`; navigator.clipboard.writeText(inviteUrl); onAction('copied'); onClose() } },
      { id: 'download', label: 'Download Current File', category: 'Actions', icon: 'download', action: () => { onAction('download'); onClose() } },
    ]
    if (!query.trim()) return cmds
    const q = query.toLowerCase()
    return cmds.filter(c => c.label.toLowerCase().includes(q))
  }, [files, query, openTab, onClose, onAction])

  useEffect(() => { if (isOpen) { setQuery(''); setSelectedIndex(0); setTimeout(() => inputRef.current?.focus(), 50) } }, [isOpen])
  useEffect(() => { setSelectedIndex(0) }, [query])

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSelectedIndex(i => Math.min(i + 1, commands.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSelectedIndex(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter' && commands[selectedIndex]) { commands[selectedIndex].action() }
    else if (e.key === 'Escape') { onClose() }
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 flex items-start justify-center pt-[20vh]" style={{ zIndex: 50, background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(4px)' }} onClick={onClose}>
      <div className="w-full max-w-lg rounded-xl overflow-hidden" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', boxShadow: 'var(--shadow-xl)', fontFamily: 'var(--font-ui)' }} onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-3 px-4 py-3" style={{ borderBottom: '1px solid var(--color-border)' }}>
          <Search size={16} style={{ color: 'var(--color-text-faint)' }} />
          <input ref={inputRef} type="text" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={handleKeyDown} placeholder="Search files and actions..." className="flex-1 bg-transparent outline-none" style={{ color: 'var(--color-text-primary)', fontSize: 'var(--text-base)' }} />
          <kbd className="px-1.5 py-0.5 rounded text-xs" style={{ background: 'var(--color-surface-raised)', color: 'var(--color-text-faint)', border: '1px solid var(--color-border)' }}>Esc</kbd>
        </div>
        <div className="max-h-[300px] overflow-y-auto py-2">
          {commands.length === 0 && <div className="px-4 py-6 text-center" style={{ color: 'var(--color-text-faint)', fontSize: 'var(--text-sm)' }}>No results</div>}
          {commands.map((cmd, i) => {
            const Icon = ICONS[cmd.icon] || Command
            return (
              <button key={cmd.id} onClick={cmd.action} className="w-full flex items-center gap-3 px-4 py-2.5 text-left cursor-pointer transition-colors" style={{ background: i === selectedIndex ? 'var(--color-surface-raised)' : 'transparent', color: 'var(--color-text-primary)', fontSize: 'var(--text-sm)' }} onMouseEnter={() => setSelectedIndex(i)}>
                <Icon size={15} style={{ color: i === selectedIndex ? 'var(--color-accent)' : 'var(--color-text-faint)', flexShrink: 0 }} />
                <span className="flex-1 truncate">{cmd.label}</span>
                <span style={{ fontSize: '10px', color: 'var(--color-text-faint)' }}>{cmd.category}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

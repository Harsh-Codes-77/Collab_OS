import { useState, useEffect, useRef, useMemo } from 'react'
import { useRoom } from '../context/RoomContext'
import {
  Search, File, Play, MessageSquare, Link, Download, History,
  Terminal, Command, StickyNote, FileText, GraduationCap, Video, PenTool, Settings, GitFork, Sparkles, ClipboardList, Upload, Users
} from 'lucide-react'

const ICONS = {
  file: File,
  run: Play,
  chat: MessageSquare,
  link: Link,
  download: Download,
  history: History,
  terminal: Terminal,
  notes: FileText,
  scratch: StickyNote,
  exam: GraduationCap,
  interview: Video,
  whiteboard: PenTool,
  comments: MessageSquare,
  settings: Settings,
  fork: GitFork,
  format: Sparkles,
  assignments: ClipboardList,
  importDoc: Upload,
  squad: Users,
}

export default function CommandPalette({ isOpen, onClose, onAction }) {
  const { files, openTab, roomId, userRole, isHost, roomMode } = useRoom()
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const inputRef = useRef(null)

  const commands = useMemo(() => {
    const inviteUrl = `${window.location.origin}/?room=${encodeURIComponent(roomId)}`
    const isStudent = userRole === 'student'
    const canImportExam = !isStudent && (isHost || ['teacher', 'admin'].includes(userRole))
    const canSettings = isHost && !(isStudent && ['teaching', 'exam', 'interview'].includes(roomMode))
    const canFork = !(isStudent && ['exam', 'teaching', 'interview'].includes(roomMode))

    const showPanel = (id) => {
      if (!isStudent) return true
      if (roomMode === 'exam') return ['exam', 'assignments', 'chat', 'scratch'].includes(id)
      if (roomMode === 'teaching') return ['chat', 'notes', 'assignments', 'whiteboard', 'comments', 'history', 'scratch'].includes(id)
      if (roomMode === 'interview') return ['interview', 'chat', 'notes', 'whiteboard', 'scratch'].includes(id)
      if (roomMode === 'friends') return ['squad', 'chat', 'notes', 'whiteboard', 'comments', 'history', 'scratch'].includes(id)
      return !['exam', 'interview'].includes(id)
    }

    const cmds = [
      ...files.filter(f => f.type === 'file').map(f => ({
        id: `file-${f.id}`,
        label: f.name,
        category: 'Files',
        icon: 'file',
        action: () => { openTab(f.id); onClose() }
      })),
      { id: 'run', label: 'Run Active File', category: 'Code', icon: 'run', action: () => { onAction('run'); onClose() } },
      { id: 'format', label: 'Format Document (Prettier)', category: 'Code', icon: 'format', action: () => { onAction('format'); onClose() } },
      showPanel('exam') && { id: 'exam', label: 'Open Exam Section', category: 'Panels', icon: 'exam', action: () => { onAction('exam'); onClose() } },
      showPanel('assignments') && { id: 'assignments', label: 'Open Assignments & Grading', category: 'Panels', icon: 'assignments', action: () => { onAction('assignments'); onClose() } },
      showPanel('squad') && { id: 'squad', label: 'Open Friends Squad Panel', category: 'Panels', icon: 'squad', action: () => { onAction('squad'); onClose() } },
      canImportExam && { id: 'import-doc', label: 'Upload Notes / PDF → Auto-Create Exam', category: 'Exam', icon: 'importDoc', action: () => { onAction('import-doc'); onClose() } },
      showPanel('interview') && { id: 'interview', label: 'Open Live Interview & Call', category: 'Panels', icon: 'interview', action: () => { onAction('interview'); onClose() } },
      showPanel('notes') && { id: 'notes', label: 'Open Notes Hub', category: 'Panels', icon: 'notes', action: () => { onAction('notes'); onClose() } },
      showPanel('whiteboard') && { id: 'whiteboard', label: 'Open Collaborative Whiteboard', category: 'Panels', icon: 'whiteboard', action: () => { onAction('whiteboard'); onClose() } },
      showPanel('comments') && { id: 'comments', label: 'Open Inline Comments', category: 'Panels', icon: 'comments', action: () => { onAction('comments'); onClose() } },
      showPanel('chat') && { id: 'chat', label: 'Toggle Chat', category: 'Panels', icon: 'chat', action: () => { onAction('chat'); onClose() } },
      showPanel('history') && { id: 'history', label: 'Version History', category: 'Panels', icon: 'history', action: () => { onAction('history'); onClose() } },
      showPanel('scratch') && { id: 'scratch', label: 'Toggle Local Scratchpad', category: 'Panels', icon: 'scratch', action: () => { onAction('scratch'); onClose() } },
      { id: 'console', label: 'Toggle Console', category: 'Panels', icon: 'terminal', action: () => { onAction('console'); onClose() } },
      canSettings && { id: 'settings', label: 'Room Settings', category: 'Room', icon: 'settings', action: () => { onAction('settings'); onClose() } },
      canFork && { id: 'fork', label: 'Fork Session', category: 'Room', icon: 'fork', action: () => { onAction('fork'); onClose() } },
      { id: 'copy-link', label: 'Copy Full Invite Link', category: 'Share', icon: 'link', action: () => { navigator.clipboard.writeText(inviteUrl); onAction('copied'); onClose() } },
      !(isStudent && roomMode === 'exam') && { id: 'download', label: 'Download Current File', category: 'Share', icon: 'download', action: () => { onAction('download'); onClose() } },
    ].filter(Boolean)
    if (!query.trim()) return cmds
    const q = query.toLowerCase()
    return cmds.filter(c => c.label.toLowerCase().includes(q) || c.category.toLowerCase().includes(q))
  }, [files, query, openTab, onClose, onAction, roomId, userRole, isHost, roomMode])

  useEffect(() => {
    if (isOpen) {
      setQuery('')
      setSelectedIndex(0)
      setTimeout(() => inputRef.current?.focus(), 40)
    }
  }, [isOpen])

  useEffect(() => { setSelectedIndex(0) }, [query])

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSelectedIndex(i => Math.min(i + 1, commands.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSelectedIndex(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter' && commands[selectedIndex]) { commands[selectedIndex].action() }
    else if (e.key === 'Escape') { onClose() }
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 flex items-start justify-center pt-[14vh] px-3 sm:px-4" style={{ zIndex: 50, background: 'rgba(0,0,0,0.55)' }} onClick={onClose}>
      <div className="w-full max-w-md rounded-lg overflow-hidden" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }} onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2.5 px-3 py-2.5" style={{ borderBottom: '1px solid var(--color-border)' }}>
          <Search size={14} style={{ color: 'var(--color-text-3)' }} />
          <input ref={inputRef} type="text" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={handleKeyDown} placeholder="Search files, panels, and actions..." className="flex-1 bg-transparent outline-none" style={{ color: 'var(--color-text)', fontSize: '13px' }} />
          <kbd className="px-1.5 py-0.5 rounded text-[10px]" style={{ background: 'var(--color-surface-raised)', color: 'var(--color-text-3)', border: '1px solid var(--color-border)' }}>Esc</kbd>
        </div>
        <div className="max-h-[320px] overflow-y-auto py-1">
          {commands.length === 0 && <div className="px-3 py-6 text-center" style={{ color: 'var(--color-text-3)', fontSize: '12px' }}>No results</div>}
          {commands.map((cmd, i) => {
            const Icon = ICONS[cmd.icon] || Command
            return (
              <button key={cmd.id} onClick={cmd.action} className="w-full flex items-center gap-2.5 px-3 py-2 text-left cursor-pointer transition-colors" style={{ background: i === selectedIndex ? 'var(--color-surface-raised)' : 'transparent', color: 'var(--color-text)', fontSize: '12px', border: 'none' }} onMouseEnter={() => setSelectedIndex(i)}>
                <Icon size={13} style={{ color: i === selectedIndex ? 'var(--color-accent)' : 'var(--color-text-3)', flexShrink: 0 }} />
                <span className="flex-1 truncate">{cmd.label}</span>
                <span className="pill" style={{ fontSize: '9px', padding: '0px 5px' }}>{cmd.category}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

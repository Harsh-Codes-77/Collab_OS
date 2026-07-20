import { useEffect, useState, useCallback } from 'react'
import { useParams, useSearchParams, useNavigate } from 'react-router-dom'
import gsap from 'gsap'
import { Code2, Copy, Check, Download, Trash2, MessageSquare, History, Search, Share2 } from 'lucide-react'
import { RoomProvider, useRoom } from '../context/RoomContext'
import { useToast } from '../components/Toast'
import FileTree from '../components/FileTree'
import TabBar from '../components/TabBar'
import EditorPane from '../components/EditorPane'
import ChatPanel from '../components/ChatPanel'
import OutputConsole from '../components/OutputConsole'
import HistoryPanel from '../components/HistoryPanel'
import CommandPalette from '../components/CommandPalette'
import ExportMenu from '../components/ExportMenu'
import { getUserColor } from '../utils/helpers'

export default function EditorPage() {
  const { roomId } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const userName = searchParams.get('username')

  useEffect(() => {
    if (!userName) navigate(`/?room=${encodeURIComponent(roomId)}`)
  }, [userName, roomId, navigate])

  if (!userName) return null

  return (
    <RoomProvider roomId={roomId} userName={userName}>
      <EditorLayout />
    </RoomProvider>
  )
}

function EditorLayout() {
  const room = useRoom()
  const { users, roomId, userName, files, activeFileId, getFileContent } = room
  const { addToast } = useToast()
  const [copied, setCopied] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [consoleOpen, setConsoleOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)

  useEffect(() => {
    gsap.fromTo('.editor-container', { opacity: 0 }, { opacity: 1, duration: 0.8, ease: 'power2.inOut' })
    gsap.fromTo('.sidebar', { x: -40, opacity: 0 }, { x: 0, opacity: 1, duration: 0.7, ease: 'power3.out', delay: 0.15 })
  }, [])

  // Cmd+K shortcut
  useEffect(() => {
    const handler = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setPaletteOpen(p => !p)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  // Join toast — use mainSocket (main namespace) where user-joined/user-left events fire
  useEffect(() => {
    if (!room.mainSocket) return
    const socket = room.mainSocket
    const onJoin = ({ username: u }) => { if (u !== userName) addToast(`${u} joined`, 'join') }
    const onLeave = ({ username: u }) => { if (u) addToast(`${u} left`, 'leave') }
    socket.on('user-joined', onJoin)
    socket.on('user-left', onLeave)
    return () => { socket.off('user-joined', onJoin); socket.off('user-left', onLeave) }
  }, [room.mainSocket, userName, addToast])

  const handleCopyLink = async () => {
    // Share a clean link without ?username= so the invited user enters their own name
    const inviteUrl = `${window.location.origin}/?room=${encodeURIComponent(roomId)}`
    await navigator.clipboard.writeText(inviteUrl)
    setCopied(true)
    addToast('Invite link copied', 'success')
    setTimeout(() => setCopied(false), 2000)
  }

  const handleDownload = () => {
    const f = files.find(f => f.id === activeFileId)
    if (!f) return
    const yText = getFileContent(activeFileId)
    if (!yText) return
    const blob = new Blob([yText.toString()], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = f.name
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    URL.revokeObjectURL(url)
    addToast(`Downloaded ${f.name}`, 'success')
  }

  const handleClear = () => {
    if (!activeFileId) return
    const yText = getFileContent(activeFileId)
    if (!yText) return
    if (confirm('Clear this file for everyone?')) {
      yText.delete(0, yText.length)
      addToast('File cleared', 'info')
    }
  }

  const handlePaletteAction = useCallback((action) => {
    if (action === 'chat') setChatOpen(p => !p)
    else if (action === 'history') setHistoryOpen(p => !p)
    else if (action === 'console') setConsoleOpen(p => !p)
    else if (action === 'download') handleDownload()
    else if (action === 'copied') addToast('Link copied', 'success')
    else if (action === 'run') setConsoleOpen(true)
  }, [activeFileId, files, getFileContent, addToast])

  return (
    <>
      <main className="editor-container h-screen w-full flex overflow-hidden opacity-0 relative" style={{ background: 'var(--color-base)' }}>
        
        {/* Mobile sidebar overlay */}
        {sidebarOpen && (
          <div className="fixed inset-0 z-40 bg-black/50 md:hidden" onClick={() => setSidebarOpen(false)} />
        )}

        {/* Sidebar */}
        <aside className={`sidebar w-60 flex flex-col shrink-0 ${sidebarOpen ? 'absolute inset-y-0 left-0 z-50 shadow-2xl' : 'hidden md:flex relative z-20'}`} style={{ background: 'var(--color-base)', borderRight: '1px solid var(--color-border)' }}>
          <div className="p-3.5 flex items-center gap-2.5" style={{ borderBottom: '1px solid var(--color-border)' }}>
            <div className="p-1.5 rounded-lg border" style={{ background: 'var(--color-accent-muted)', borderColor: 'var(--color-accent-border)' }}>
              <Code2 size={14} style={{ color: 'var(--color-accent)' }} />
            </div>
            <span className="font-semibold" style={{ fontFamily: 'var(--font-ui)', color: 'var(--color-text-primary)', fontSize: 'var(--text-sm)' }}>CollabOS</span>
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-4" style={{ fontFamily: 'var(--font-ui)' }}>
            {/* Quick search */}
            <button onClick={() => setPaletteOpen(true)} className="w-full flex items-center gap-2 p-2 rounded-lg cursor-pointer transition-colors" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border-subtle)', color: 'var(--color-text-faint)', fontSize: 'var(--text-xs)' }}>
              <Search size={12} /> Search... <kbd className="ml-auto text-[10px] px-1 rounded" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>⌘K</kbd>
            </button>
            {/* Session */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--color-text-faint)', fontSize: '10px' }}>Session</label>
              <div className="rounded-lg p-2 flex items-center justify-between" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border-subtle)' }}>
                <span className="truncate" style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', color: 'var(--color-text-secondary)' }}>{roomId}</span>
                <button onClick={handleCopyLink} className="p-0.5 rounded cursor-pointer" style={{ color: copied ? 'var(--color-teal)' : 'var(--color-text-faint)' }} aria-label="Copy link">{copied ? <Check size={12} /> : <Copy size={12} />}</button>
              </div>
            </div>
            {/* Files */}
            <FileTree />
            {/* Actions */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--color-text-faint)', fontSize: '10px' }}>Actions</label>
              <div className="flex gap-1.5">
                <button onClick={handleDownload} className="flex-1 rounded-lg p-2 flex flex-col items-center gap-1 cursor-pointer transition-all" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border-subtle)' }} aria-label="Download"><Download size={13} style={{ color: 'var(--color-text-muted)' }} /><span style={{ fontSize: '9px', color: 'var(--color-text-muted)' }}>Save</span></button>
                <button onClick={handleClear} className="flex-1 rounded-lg p-2 flex flex-col items-center gap-1 cursor-pointer transition-all" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border-subtle)' }} aria-label="Clear"><Trash2 size={13} style={{ color: 'var(--color-text-muted)' }} /><span style={{ fontSize: '9px', color: 'var(--color-text-muted)' }}>Clear</span></button>
              </div>
              <div className="flex gap-1.5">
                <button onClick={() => setChatOpen(p => !p)} className="flex-1 rounded-lg p-2 flex flex-col items-center gap-1 cursor-pointer transition-all" style={{ background: chatOpen ? 'var(--color-accent-muted)' : 'var(--color-surface)', border: `1px solid ${chatOpen ? 'var(--color-accent-border)' : 'var(--color-border-subtle)'}`, color: chatOpen ? 'var(--color-accent)' : 'var(--color-text-muted)' }} aria-label="Toggle chat"><MessageSquare size={13} /><span style={{ fontSize: '9px' }}>Chat</span></button>
                <button onClick={() => setHistoryOpen(p => !p)} className="flex-1 rounded-lg p-2 flex flex-col items-center gap-1 cursor-pointer transition-all" style={{ background: historyOpen ? 'var(--color-accent-muted)' : 'var(--color-surface)', border: `1px solid ${historyOpen ? 'var(--color-accent-border)' : 'var(--color-border-subtle)'}`, color: historyOpen ? 'var(--color-accent)' : 'var(--color-text-muted)' }} aria-label="Toggle history"><History size={13} /><span style={{ fontSize: '9px' }}>History</span></button>
              </div>
              <button onClick={() => setExportOpen(true)} className="w-full rounded-lg p-2 flex items-center justify-center gap-1.5 cursor-pointer transition-all" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border-subtle)', color: 'var(--color-text-muted)', fontSize: '9px' }} aria-label="Export & share"><Share2 size={13} /> Export & Share</button>
            </div>
            {/* Users */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-widest flex justify-between items-center" style={{ color: 'var(--color-text-faint)', fontSize: '10px' }}>
                Users
                <span className="px-1.5 py-0.5 rounded-full" style={{ background: 'var(--color-teal-muted)', color: 'var(--color-teal)', border: '1px solid var(--color-teal-border)', fontSize: '9px' }}>{users.length}</span>
              </label>
              <ul className="space-y-0.5">
                {users.map((user, i) => {
                  const color = user.color || getUserColor(user.username)
                  return (
                    <li key={i} className="flex items-center gap-2 p-1.5 rounded-lg transition-colors" onMouseEnter={e => e.currentTarget.style.background = 'var(--color-surface)'} onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                      <div className="relative">
                        <div className="w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-bold" style={{ background: color + '22', color, border: `1.5px solid ${color}44` }}>{user.username.charAt(0).toUpperCase()}</div>
                        <div className="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full" style={{ background: 'var(--color-teal)', border: '1.5px solid var(--color-base)' }} />
                      </div>
                      <span className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-secondary)', fontWeight: 500 }}>{user.username}</span>
                      {user.typing && (
                        <div className="flex gap-0.5 items-center ml-auto">
                          <span className="w-1 h-1 rounded-full animate-bounce" style={{ background: 'var(--color-text-muted)' }} />
                          <span className="w-1 h-1 rounded-full animate-bounce" style={{ background: 'var(--color-text-muted)', animationDelay: '0.1s' }} />
                          <span className="w-1 h-1 rounded-full animate-bounce" style={{ background: 'var(--color-text-muted)', animationDelay: '0.2s' }} />
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          </div>
        </aside>

        {/* Editor + Console */}
        <div className="flex-1 flex flex-col min-w-0 h-full" style={{ background: '#1a1a1e' }}>
          <div className="h-px w-full shrink-0" style={{ background: 'linear-gradient(90deg, var(--color-accent) 0%, var(--color-teal) 50%, transparent 100%)', opacity: 0.4 }} />
          <TabBar onToggleSidebar={() => setSidebarOpen(p => !p)} />
          <div className="flex-1 min-h-0 flex flex-col relative">
            <div className="flex-1 min-h-0 flex flex-col w-full"><EditorPane /></div>
            <OutputConsole isOpen={consoleOpen} onClose={() => setConsoleOpen(false)} onToggle={() => setConsoleOpen(p => !p)} />
          </div>
        </div>

        {/* Right panels */}
        {chatOpen && <ChatPanel isOpen={chatOpen} onClose={() => setChatOpen(false)} />}
        {historyOpen && <HistoryPanel isOpen={historyOpen} onClose={() => setHistoryOpen(false)} />}
      </main>

      <CommandPalette isOpen={paletteOpen} onClose={() => setPaletteOpen(false)} onAction={handlePaletteAction} />
      <ExportMenu isOpen={exportOpen} onClose={() => setExportOpen(false)} />
    </>
  )
}

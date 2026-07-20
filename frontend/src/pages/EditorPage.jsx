import { useEffect, useState, useCallback, useRef } from 'react'
import { useParams, useSearchParams, useNavigate } from 'react-router-dom'
import gsap from 'gsap'
import { Code2, Copy, Check, Download, Trash2, MessageSquare, History, Search, Share2, Menu } from 'lucide-react'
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
  const sidebarRef = useRef(null)

  useEffect(() => {
    // Page load animation
    gsap.to('.editor-container', { opacity: 1, duration: 0.3 })
    
    // Sidebar stagger animation
    if (sidebarRef.current) {
      const sections = sidebarRef.current.querySelectorAll('.sidebar-section')
      gsap.fromTo(sections, { y: 12, opacity: 0 }, { y: 0, opacity: 1, duration: 0.25, stagger: 0.04, ease: 'power2.out', delay: 0.1 })
    }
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

  // Join toast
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
    await navigator.clipboard.writeText(roomId)
    setCopied(true)
    addToast('Room ID copied', 'success')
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

  const fileCount = files.filter(f => f.type === 'file').length

  return (
    <>
      <main className="editor-container h-screen w-full flex overflow-hidden opacity-0 relative" style={{ background: 'var(--color-bg)' }}>
        
        {/* Mobile sidebar overlay */}
        {sidebarOpen && (
          <div className="fixed inset-0 z-40 bg-black/50 md:hidden" onClick={() => setSidebarOpen(false)} />
        )}

        {/* Sidebar */}
        <aside ref={sidebarRef} className={`sidebar w-56 flex flex-col shrink-0 ${sidebarOpen ? 'absolute inset-y-0 left-0 z-50' : 'hidden md:flex relative z-20'}`} style={{ background: 'var(--color-bg)', borderRight: '1px solid var(--color-border)' }}>
          <div className="flex items-center gap-2 px-3 py-2.5" style={{ borderBottom: '1px solid var(--color-border)' }}>
            <div className="flex items-center justify-center w-6 h-6 rounded" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}>
              <Code2 size={12} style={{ color: 'var(--color-accent)' }} />
            </div>
            <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '13px', color: 'var(--color-text-6)' }}>CollabOS</span>
          </div>
          <div className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-3" style={{ fontFamily: 'var(--font-ui)' }}>
            {/* Quick search */}
            <button onClick={() => setPaletteOpen(true)} className="sidebar-section w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md cursor-pointer transition-all hover:bg-white/5 active:scale-95" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text-3)', fontSize: '12px' }}>
              <Search size={11} /> Search...
              <kbd className="ml-auto px-1 py-0.5 rounded text-[10px]" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text-3)' }}>⌘K</kbd>
            </button>

            {/* Session */}
            <div className="sidebar-section space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="eyebrow" style={{ fontSize: '10px' }}>Session</span>
                <div className="flex-1 h-px" style={{ background: 'var(--color-border)' }} />
              </div>
              <div className="rounded-md px-2.5 py-1.5 flex items-center justify-between" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                <span className="truncate" style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', color: 'var(--color-text-4)' }}>{roomId}</span>
                <button onClick={handleCopyLink} className="p-0.5 rounded cursor-pointer" style={{ color: copied ? 'var(--color-teal)' : 'var(--color-text-3)' }} aria-label="Copy Room ID">
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </div>
            </div>

            {/* Files */}
            <div className="sidebar-section">
              <FileTree />
            </div>

            {/* Actions */}
            <div className="sidebar-section space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="eyebrow" style={{ fontSize: '10px' }}>Actions</span>
                <div className="flex-1 h-px" style={{ background: 'var(--color-border)' }} />
              </div>
              <div className="flex gap-1.5">
                <button onClick={handleDownload} className="flex-1 rounded-md py-2 flex flex-col items-center gap-1 cursor-pointer transition-all hover:bg-white/5 active:scale-95" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }} aria-label="Download">
                  <Download size={13} style={{ color: 'var(--color-text-3)' }} />
                  <span style={{ fontSize: '9px', color: 'var(--color-text-3)' }}>Save</span>
                </button>
                <button onClick={handleClear} className="flex-1 rounded-md py-2 flex flex-col items-center gap-1 cursor-pointer transition-all hover:bg-white/5 active:scale-95" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }} aria-label="Clear">
                  <Trash2 size={13} style={{ color: 'var(--color-text-3)' }} />
                  <span style={{ fontSize: '9px', color: 'var(--color-text-3)' }}>Clear</span>
                </button>
              </div>
              <div className="flex gap-1.5">
                <button onClick={() => setChatOpen(p => !p)} className="flex-1 rounded-md py-2 flex flex-col items-center gap-1 cursor-pointer transition-all hover:bg-white/5 active:scale-95" style={{ background: chatOpen ? 'var(--color-accent-muted)' : 'var(--color-surface)', border: `1px solid ${chatOpen ? 'var(--color-accent-border)' : 'rgba(255,255,255,0.08)'}`, color: chatOpen ? 'var(--color-accent)' : 'var(--color-text-3)' }} aria-label="Toggle chat">
                  <MessageSquare size={13} />
                  <span style={{ fontSize: '9px' }}>Chat</span>
                </button>
                <button onClick={() => setHistoryOpen(p => !p)} className="flex-1 rounded-md py-2 flex flex-col items-center gap-1 cursor-pointer transition-all hover:bg-white/5 active:scale-95" style={{ background: historyOpen ? 'var(--color-accent-muted)' : 'var(--color-surface)', border: `1px solid ${historyOpen ? 'var(--color-accent-border)' : 'rgba(255,255,255,0.08)'}`, color: historyOpen ? 'var(--color-accent)' : 'var(--color-text-3)' }} aria-label="Toggle history">
                  <History size={13} />
                  <span style={{ fontSize: '9px' }}>History</span>
                </button>
              </div>
              <button onClick={() => setExportOpen(true)} className="w-full rounded-md py-2 flex items-center justify-center gap-1.5 cursor-pointer transition-all hover:bg-white/5 active:scale-95" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text-3)', fontSize: '10px' }} aria-label="Export & share">
                <Share2 size={12} /> Export & Share
              </button>
            </div>

            {/* Users */}
            <div className="sidebar-section space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="eyebrow" style={{ fontSize: '10px' }}>Users</span>
                <span className="pill pill--success" style={{ fontSize: '9px', padding: '1px 5px' }}>{users.length}</span>
                <div className="flex-1 h-px" style={{ background: 'var(--color-border)' }} />
              </div>
              <ul className="space-y-0.5">
                {users.map((user, i) => {
                  const color = user.color || getUserColor(user.username)
                  const isHost = i === 0
                  return (
                    <li key={i} className="flex items-center gap-2 px-2 py-1 rounded-md transition-colors" onMouseEnter={e => e.currentTarget.style.background = 'var(--color-surface)'} onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                      <div className="relative">
                        {user.typing && (
                          <div className="absolute inset-0 rounded-full animate-ping" style={{ background: color, opacity: 0.2, animationDuration: '2s' }} />
                        )}
                        <div className="w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-semibold relative z-10" style={{ background: color + '18', color, border: `1.5px solid ${color}33` }}>{user.username.charAt(0).toUpperCase()}</div>
                        <span className="status-dot status-dot--online absolute -bottom-0.5 -right-0.5 z-20" style={{ border: '1.5px solid var(--color-bg)' }} />
                      </div>
                      <span className="truncate" style={{ fontSize: '12px', color: 'var(--color-text-4)', fontWeight: 500 }}>{user.username}</span>
                      {isHost && <span className="pill pill--accent" style={{ fontSize: '8px', padding: '0px 4px', marginLeft: 'auto' }}>HOST</span>}
                      {user.typing && (
                        <div className="flex gap-0.5 items-center ml-auto">
                          <span className="typing-dot w-1 h-1 rounded-full" style={{ background: 'var(--color-text-3)' }} />
                          <span className="typing-dot w-1 h-1 rounded-full" style={{ background: 'var(--color-text-3)' }} />
                          <span className="typing-dot w-1 h-1 rounded-full" style={{ background: 'var(--color-text-3)' }} />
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
        <div className="flex-1 flex flex-col min-w-0 h-full" style={{ background: 'var(--color-bg)' }}>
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

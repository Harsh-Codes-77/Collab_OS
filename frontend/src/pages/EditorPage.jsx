import { useEffect, useState, useCallback, useRef } from 'react'
import { useParams, useSearchParams, useNavigate } from 'react-router-dom'
import gsap from 'gsap'
import { Code2, Copy, Check, Download, Trash2, MessageSquare, History, Search, Share2, Menu, Hand, Bell, Settings, FileText, GitFork, StickyNote } from 'lucide-react'
import { RoomProvider, useRoom } from '../context/RoomContext'

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000'
import { useToast } from '../components/Toast'
import FileTree from '../components/FileTree'
import TabBar from '../components/TabBar'
import EditorPane from '../components/EditorPane'
import ChatPanel from '../components/ChatPanel'
import OutputConsole from '../components/OutputConsole'
import HistoryPanel from '../components/HistoryPanel'
import CommandPalette from '../components/CommandPalette'
import ExportMenu from '../components/ExportMenu'
import AwaySummaryPanel from '../components/AwaySummaryPanel'
import PrivateNotesPanel from '../components/PrivateNotesPanel'
import RoomSettingsModal from '../components/RoomSettingsModal'
import ScratchPadPanel from '../components/ScratchPadPanel'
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
  const { users, roomId, userName, files, activeFileId, getFileContent, awaySummary, setAwaySummary } = room
  const { addToast } = useToast()
  const [copied, setCopied] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [consoleOpen, setConsoleOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [notesOpen, setNotesOpen] = useState(false)
  const [scratchOpen, setScratchOpen] = useState(false)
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
    const onSpotlightRequest = ({ username: u, clientId }) => {
      if (window.confirm(`${u} wants you to follow their viewport. Follow?`)) {
        room.setFollowingId(clientId)
      }
    }

    let flashInterval
    let originalTitle = document.title

    const onPing = ({ targetClientId, fromUsername }) => {
      if (room.provider?.awareness?.clientID === targetClientId) {
        addToast(`${fromUsername} pinged you!`, 'info')
        
        if (document.hidden) {
          let isFlashing = false
          clearInterval(flashInterval)
          flashInterval = setInterval(() => {
            document.title = isFlashing ? '🔔 Ping!' : originalTitle
            isFlashing = !isFlashing
          }, 500)
          
          const onVis = () => {
            if (!document.hidden) {
              clearInterval(flashInterval)
              document.title = originalTitle
              document.removeEventListener('visibilitychange', onVis)
            }
          }
          document.addEventListener('visibilitychange', onVis)
        }
      }
    }
    
    const onForkCreated = ({ newRoomId, byUsername }) => {
      if (byUsername !== userName) {
        addToast(`${byUsername} forked this session`, 'info', 10000, {
          label: 'Join Fork',
          onClick: () => {
            window.open(`/?room=${encodeURIComponent(newRoomId)}`, '_blank')
          }
        })
      }
    }
    
    const onCheckpointRestored = () => {
      addToast('Checkpoint restored successfully', 'success')
    }
    
    const onCheckpointSaved = ({ label, author }) => {
      if (author !== userName) {
        addToast(`${author} created save point "${label}"`, 'info')
      }
    }

    socket.on('user-joined', onJoin)
    socket.on('user-left', onLeave)
    socket.on('spotlight:request', onSpotlightRequest)
    socket.on('ping:receive', onPing)
    socket.on('fork:created', onForkCreated)
    socket.on('checkpoint:restored', onCheckpointRestored)
    socket.on('checkpoint:saved', onCheckpointSaved)
    
    return () => { 
      socket.off('user-joined', onJoin)
      socket.off('user-left', onLeave)
      socket.off('spotlight:request', onSpotlightRequest)
      socket.off('ping:receive', onPing)
      socket.off('fork:created', onForkCreated)
      socket.off('checkpoint:restored', onCheckpointRestored)
      socket.off('checkpoint:saved', onCheckpointSaved)
      clearInterval(flashInterval)
      document.title = originalTitle
    }
  }, [room.mainSocket, room.provider, userName, addToast, room])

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

  const handleFork = async () => {
    try {
      addToast('Creating fork...', 'info')
      const res = await fetch(`${BACKEND_URL}/api/rooms/${roomId}/fork`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: userName })
      })
      if (!res.ok) throw new Error('Fork failed')
      const data = await res.json()
      
      window.open(`/room/${encodeURIComponent(data.newRoomId)}?username=${encodeURIComponent(userName)}&mode=${room.roomMode}`, '_blank')
      addToast('Fork created successfully', 'success')
    } catch (err) {
      addToast('Failed to fork room', 'error')
    }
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
              <div className="flex flex-col rounded-md px-2.5 py-1.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                <div className="flex items-center justify-between">
                  <span className="truncate" style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', color: 'var(--color-text-4)' }}>{roomId}</span>
                  <button onClick={handleCopyLink} className="p-0.5 rounded cursor-pointer" style={{ color: copied ? 'var(--color-teal)' : 'var(--color-text-3)' }} aria-label="Copy Room ID">
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                </div>
                {room.yMeta && room.yMeta.get('forkedFrom') && (
                  <div className="mt-1 flex items-center gap-1" style={{ fontSize: '9px', color: 'var(--color-text-3)' }}>
                    <GitFork size={9} />
                    <span className="truncate">forked from {room.yMeta.get('forkedFrom').slice(0, 15)}...</span>
                  </div>
                )}
              </div>
              <button onClick={() => setSettingsOpen(true)} className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md cursor-pointer transition-colors hover:bg-white/5" style={{ background: 'transparent', border: '1px solid var(--color-border)', color: 'var(--color-text-3)', fontSize: '11px' }}>
                <Settings size={11} /> Room Settings
              </button>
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
                  <span style={{ fontSize: '9px', color: 'var(--color-text-3)' }}>Export</span>
                </button>
                <button onClick={handleFork} className="flex-1 rounded-md py-2 flex flex-col items-center gap-1 cursor-pointer transition-all hover:bg-white/5 active:scale-95" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }} aria-label="Fork">
                  <GitFork size={13} style={{ color: 'var(--color-text-3)' }} />
                  <span style={{ fontSize: '9px', color: 'var(--color-text-3)' }}>Fork</span>
                </button>
                <button onClick={handleClear} className="flex-1 rounded-md py-2 flex flex-col items-center gap-1 cursor-pointer transition-all hover:bg-white/5 active:scale-95" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }} aria-label="Clear">
                  <Trash2 size={13} style={{ color: 'var(--color-text-3)' }} />
                  <span style={{ fontSize: '9px', color: 'var(--color-text-3)' }}>Clear</span>
                </button>
              </div>
              <div className="flex gap-1.5 flex-wrap">
                <button onClick={() => setChatOpen(p => !p)} className="flex-1 min-w-[60px] rounded-md py-2 flex flex-col items-center gap-1 cursor-pointer transition-all hover:bg-white/5 active:scale-95" style={{ background: chatOpen ? 'var(--color-accent-muted)' : 'var(--color-surface)', border: `1px solid ${chatOpen ? 'var(--color-accent-border)' : 'rgba(255,255,255,0.08)'}`, color: chatOpen ? 'var(--color-accent)' : 'var(--color-text-3)' }} aria-label="Toggle chat">
                  <MessageSquare size={13} />
                  <span style={{ fontSize: '9px' }}>Chat</span>
                </button>
                <button onClick={() => setHistoryOpen(p => !p)} className="flex-1 min-w-[60px] rounded-md py-2 flex flex-col items-center gap-1 cursor-pointer transition-all hover:bg-white/5 active:scale-95" style={{ background: historyOpen ? 'var(--color-accent-muted)' : 'var(--color-surface)', border: `1px solid ${historyOpen ? 'var(--color-accent-border)' : 'rgba(255,255,255,0.08)'}`, color: historyOpen ? 'var(--color-accent)' : 'var(--color-text-3)' }} aria-label="Toggle history">
                  <History size={13} />
                  <span style={{ fontSize: '9px' }}>History</span>
                </button>
                <button onClick={() => setScratchOpen(p => !p)} className="flex-1 min-w-[60px] rounded-md py-2 flex flex-col items-center gap-1 cursor-pointer transition-all hover:bg-white/5 active:scale-95" style={{ background: scratchOpen ? 'var(--color-accent-muted)' : 'var(--color-surface)', border: `1px solid ${scratchOpen ? 'var(--color-accent-border)' : 'rgba(255,255,255,0.08)'}`, color: scratchOpen ? 'var(--color-accent)' : 'var(--color-text-3)' }} aria-label="Toggle scratchpad">
                  <StickyNote size={13} />
                  <span style={{ fontSize: '9px' }}>Scratch</span>
                </button>
                {room.isHost && room.roomMode === 'interview' && (
                  <button onClick={() => setNotesOpen(p => !p)} className="flex-1 min-w-[60px] rounded-md py-2 flex flex-col items-center gap-1 cursor-pointer transition-all hover:bg-white/5 active:scale-95" style={{ background: notesOpen ? 'var(--color-accent-muted)' : 'var(--color-surface)', border: `1px solid ${notesOpen ? 'var(--color-accent-border)' : 'rgba(255,255,255,0.08)'}`, color: notesOpen ? 'var(--color-accent)' : 'var(--color-text-3)' }} aria-label="Toggle notes">
                    <FileText size={13} />
                    <span style={{ fontSize: '9px' }}>Notes</span>
                  </button>
                )}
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
                  const isUserHost = user.isHost
                  const isMe = user.username === userName
                  const clientId = user.clientId

                  const handleSpotlight = () => {
                    if (isMe) {
                      if (room.isHost) {
                        room.mainSocket.emit('host:force-spotlight', { clientId })
                        addToast('Forced everyone to follow you', 'success')
                      } else {
                        room.mainSocket.emit('spotlight:request', { clientId })
                        addToast('Requested others to follow you', 'info')
                      }
                    } else {
                      room.setFollowingId(clientId)
                      addToast(`Following ${user.username}`, 'info')
                    }
                  }

                  const handlePing = (e) => {
                    e.stopPropagation()
                    room.mainSocket.emit('ping:send', { targetClientId: clientId })
                    addToast(`Pinged ${user.username}`, 'info')
                  }

                  return (
                    <li key={i} className="group flex items-center gap-2 px-2 py-1 rounded-md transition-colors" onMouseEnter={e => e.currentTarget.style.background = 'var(--color-surface)'} onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                      <div className="relative">
                        {user.status === 'typing' && (
                          <div className="absolute inset-0 rounded-full animate-ping" style={{ background: color, opacity: 0.2, animationDuration: '2s' }} />
                        )}
                        <div className="w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-semibold relative z-10" style={{ background: color + '18', color, border: `1.5px solid ${color}33` }}>{user.username.charAt(0).toUpperCase()}</div>
                        <span className={`status-dot absolute -bottom-0.5 -right-0.5 z-20 ${user.status === 'away' ? 'bg-orange-400' : 'status-dot--online'}`} style={{ border: '1.5px solid var(--color-bg)' }} />
                      </div>
                      <div className="flex-1 flex flex-col justify-center min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate block" style={{ fontSize: '11px', color: 'var(--color-text)', fontWeight: isMe ? 500 : 400 }}>
                            {user.username} {isMe && <span style={{ color: 'var(--color-text-3)' }}>(You)</span>}
                          </span>
                          {isUserHost && <span className="pill pill--info" style={{ fontSize: '8px', padding: '1px 4px' }}>HOST</span>}
                        </div>
                      </div>
                      
                      <div className="ml-auto flex items-center gap-1">
                        {user.handRaised && <Hand size={12} style={{ color: 'var(--color-orange, #f97316)' }} className="group-hover:hidden" />}
                        {user.status === 'typing' && !user.handRaised && (
                          <div className="flex gap-0.5 items-center group-hover:hidden">
                            <span className="typing-dot w-1 h-1 rounded-full animate-bounce" style={{ background: 'var(--color-text-3)' }} />
                            <span className="typing-dot w-1 h-1 rounded-full animate-bounce" style={{ background: 'var(--color-text-3)', animationDelay: '0.1s' }} />
                            <span className="typing-dot w-1 h-1 rounded-full animate-bounce" style={{ background: 'var(--color-text-3)', animationDelay: '0.2s' }} />
                          </div>
                        )}
                        
                        <div className="hidden group-hover:flex items-center gap-1">
                          {room.isHost && room.roomMode === 'teaching' && !isMe && (
                            <button 
                              onClick={(e) => {
                                e.stopPropagation()
                                const current = room.yMeta.get(`write_access_${clientId}`)
                                room.yMeta.set(`write_access_${clientId}`, !current)
                              }} 
                              className="px-1.5 py-0.5 rounded transition-colors hover:bg-white/10" 
                              style={{ fontSize: '9px', color: 'var(--color-text-3)', border: '1px solid var(--color-border)' }}
                            >
                              {room.yMeta.get(`write_access_${clientId}`) ? 'Revoke Write' : 'Grant Write'}
                            </button>
                          )}
                          {isMe ? (
                            <>
                              <button onClick={() => room.toggleHand()} className="flex items-center justify-center px-1 py-0.5 rounded transition-colors hover:bg-white/10" title={user.handRaised ? "Lower hand" : "Raise hand"}>
                                <Hand size={12} style={{ color: user.handRaised ? 'var(--color-orange, #f97316)' : 'var(--color-text-3)' }} />
                              </button>
                              <button onClick={handleSpotlight} className="px-1.5 py-0.5 rounded transition-colors hover:bg-white/10" style={{ fontSize: '9px', color: 'var(--color-text-3)', border: '1px solid var(--color-border)' }}>
                                {room.isHost ? 'Force Follow' : 'Spotlight'}
                              </button>
                            </>
                          ) : (
                            <>
                              <button onClick={handlePing} className="flex items-center justify-center px-1 py-0.5 rounded transition-colors hover:bg-white/10" title="Ping user">
                                <Bell size={12} style={{ color: 'var(--color-text-3)' }} />
                              </button>
                              <button onClick={handleSpotlight} className="px-1.5 py-0.5 rounded transition-colors hover:bg-white/10" style={{ fontSize: '9px', color: 'var(--color-text-3)', border: '1px solid var(--color-border)' }}>
                                Follow
                              </button>
                            </>
                          )}
                        </div>
                      </div>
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
        {scratchOpen && <ScratchPadPanel isOpen={scratchOpen} onClose={() => setScratchOpen(false)} />}
        {notesOpen && room.isHost && room.roomMode === 'interview' && <PrivateNotesPanel isOpen={notesOpen} onClose={() => setNotesOpen(false)} />}
        {awaySummary && <AwaySummaryPanel summary={awaySummary} onClose={() => setAwaySummary(null)} />}
      </main>

      <CommandPalette isOpen={paletteOpen} onClose={() => setPaletteOpen(false)} onAction={handlePaletteAction} />
      <ExportMenu isOpen={exportOpen} onClose={() => setExportOpen(false)} />
      <RoomSettingsModal isOpen={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </>
  )
}

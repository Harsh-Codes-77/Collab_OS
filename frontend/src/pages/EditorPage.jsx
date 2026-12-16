import { useEffect, useState, useCallback, useRef } from 'react'
import { useParams, useSearchParams, useNavigate } from 'react-router-dom'
import gsap from 'gsap'
import {
  Code2, Copy, Check, Download, Trash2, MessageSquare, History, Search,
  Share2, Hand, Bell, Settings, FileText, GitFork, StickyNote, GraduationCap,
  Video, PenTool, MessageSquarePlus, Lock, UserX, Crown, ShieldOff, ClipboardList, Upload
} from 'lucide-react'
import { RoomProvider, useRoom, ROOM_MODES } from '../context/RoomContext'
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
import RoomSettingsModal from '../components/RoomSettingsModal'
import ScratchPadPanel from '../components/ScratchPadPanel'
import NotesHubPanel from '../components/NotesHubPanel'
import ExamPanel from '../components/ExamPanel'
import InterviewPanel from '../components/InterviewPanel'
import WhiteboardPanel from '../components/WhiteboardPanel'
import CommentsPanel from '../components/CommentsPanel'
import AssignmentsPanel from '../components/AssignmentsPanel'
import DocumentImportModal from '../components/DocumentImportModal'
import { getUserColor } from '../utils/helpers'

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000'

export default function EditorPage() {
  const { roomId } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const userName = searchParams.get('username')
  const modeParam = searchParams.get('mode')

  useEffect(() => {
    if (!userName) navigate(`/?room=${encodeURIComponent(roomId)}`)
  }, [userName, roomId, navigate])

  if (!userName) return null

  return (
    <RoomProvider roomId={roomId} userName={userName} initialModeFromUrl={modeParam}>
      <EditorLayout />
    </RoomProvider>
  )
}

function EditorLayout() {
  const navigate = useNavigate()
  const room = useRoom()
  const {
    users, roomId, userName, files, activeFileId, getFileContent, awaySummary,
    setAwaySummary, isHost, isReadOnly, roomMode, forkedFrom, sessionToken,
    passwordRequired, passwordError, submitPassword, kickedMessage, roomDeletedMessage,
    comments
  } = room
  const { addToast } = useToast()

  const [copied, setCopied] = useState(false)
  const [activePanel, setActivePanel] = useState(null) // 'chat' | 'history' | 'scratch' | 'notes' | 'exam' | 'interview' | 'whiteboard' | 'comments'
  const [commentTarget, setCommentTarget] = useState(null)
  const [consoleOpen, setConsoleOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [importDocOpen, setImportDocOpen] = useState(false)
  const [pwInput, setPwInput] = useState('')
  const [pwChecking, setPwChecking] = useState(false)
  const sidebarRef = useRef(null)
  const autoOpenedModeRef = useRef(false)

  const togglePanel = useCallback((panel) => {
    setActivePanel(prev => prev === panel ? null : panel)
  }, [])

  // Auto-open mode-specific panel once on entering Exam or Interview mode
  useEffect(() => {
    if (autoOpenedModeRef.current) return
    if (roomMode === 'exam') {
      setActivePanel('exam')
      autoOpenedModeRef.current = true
    } else if (roomMode === 'interview') {
      setActivePanel('interview')
      autoOpenedModeRef.current = true
    }
  }, [roomMode])

  useEffect(() => {
    gsap.to('.editor-container', { opacity: 1, duration: 0.3 })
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

  // Line comment shortcut event from EditorPane
  useEffect(() => {
    const handler = (e) => {
      setCommentTarget(e.detail)
      setActivePanel('comments')
    }
    window.addEventListener('collabos-add-comment', handler)
    return () => window.removeEventListener('collabos-add-comment', handler)
  }, [])

  // Room Socket notifications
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
    const originalTitle = document.title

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

    const onCheckpointRestored = () => addToast('Checkpoint restored successfully', 'success')
    const onCheckpointSaved = ({ label, author }) => {
      if (author !== userName) addToast(`${author} created save point "${label}"`, 'info')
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
    const inviteUrl = `${window.location.origin}/?room=${encodeURIComponent(roomId)}`
    await navigator.clipboard.writeText(inviteUrl)
    setCopied(true)
    addToast('Invite link copied to clipboard', 'success')
    setTimeout(() => setCopied(false), 2000)
  }

  const handleDownload = useCallback(() => {
    const f = files.find(f => f.id === activeFileId)
    if (!f) return
    const yText = getFileContent(activeFileId)
    if (!yText) return
    const blob = new Blob([yText.toString()], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = f.name
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    addToast(`Downloaded ${f.name}`, 'success')
  }, [files, activeFileId, getFileContent, addToast])

  const handleFork = useCallback(async () => {
    try {
      addToast('Creating fork...', 'info')
      const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/fork`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: userName, sessionToken })
      })
      if (!res.ok) throw new Error('Fork failed')
      const data = await res.json()
      window.open(`/room/${encodeURIComponent(data.newRoomId)}?username=${encodeURIComponent(userName)}&mode=${roomMode}`, '_blank')
      addToast('Fork created successfully', 'success')
    } catch {
      addToast('Failed to fork room', 'error')
    }
  }, [roomId, userName, sessionToken, roomMode, addToast])

  const handleClear = () => {
    if (isReadOnly || !activeFileId) return
    const yText = getFileContent(activeFileId)
    if (!yText) return
    if (confirm('Clear this file for everyone?')) {
      yText.delete(0, yText.length)
      addToast('File cleared', 'info')
    }
  }

  const handlePaletteAction = useCallback((action) => {
    if (['chat', 'history', 'scratch', 'notes', 'exam', 'interview', 'whiteboard', 'comments', 'assignments'].includes(action)) {
      togglePanel(action)
    } else if (action === 'import-doc') setImportDocOpen(true)
    else if (action === 'console') setConsoleOpen(p => !p)
    else if (action === 'download') handleDownload()
    else if (action === 'copied') addToast('Invite link copied', 'success')
    else if (action === 'run') {
      setConsoleOpen(true)
      setTimeout(() => window.dispatchEvent(new CustomEvent('collabos-run-code')), 50)
    } else if (action === 'format') window.dispatchEvent(new CustomEvent('collabos-format-code'))
    else if (action === 'settings') setSettingsOpen(true)
    else if (action === 'fork') handleFork()
  }, [togglePanel, handleDownload, handleFork, addToast])

  const handlePasswordSubmit = async (e) => {
    e.preventDefault()
    if (!pwInput.trim()) return
    setPwChecking(true)
    await submitPassword(pwInput.trim())
    setPwChecking(false)
  }

  // Kicked or Room Deleted Blocking Screen
  if (kickedMessage || roomDeletedMessage) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}>
        <div className="max-w-sm w-full p-6 rounded-lg text-center space-y-4" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <ShieldOff size={32} className="mx-auto" style={{ color: 'var(--color-error)' }} />
          <h2 style={{ fontSize: '16px', fontWeight: 600 }}>{kickedMessage || roomDeletedMessage}</h2>
          <button onClick={() => navigate('/')} className="px-4 py-2 rounded-md cursor-pointer border-none font-semibold" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)', fontSize: '13px' }}>
            Return Home
          </button>
        </div>
      </div>
    )
  }

  // Password Prompt Gate
  if (passwordRequired) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}>
        <form onSubmit={handlePasswordSubmit} className="max-w-sm w-full p-6 rounded-lg space-y-4" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <div className="flex items-center gap-2.5">
            <Lock size={18} style={{ color: 'var(--color-accent)' }} />
            <h2 style={{ fontSize: '15px', fontWeight: 600 }}>Password Protected Room</h2>
          </div>
          <p style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>
            Enter the room password for <code style={{ color: 'var(--color-text)' }}>{roomId}</code> to access the workspace.
          </p>
          <input
            type="password"
            autoFocus
            value={pwInput}
            onChange={(e) => setPwInput(e.target.value)}
            placeholder="Room password"
            className="w-full px-3 py-2 rounded-md outline-none"
            style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '13px' }}
          />
          {passwordError && (
            <div className="text-xs px-2.5 py-1.5 rounded" style={{ background: 'var(--color-error-muted)', color: 'var(--color-error)' }}>
              {passwordError}
            </div>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={() => navigate('/')} className="px-3 py-2 rounded-md cursor-pointer" style={{ background: 'transparent', border: '1px solid var(--color-border)', color: 'var(--color-text-3)', fontSize: '12px' }}>
              Back
            </button>
            <button type="submit" disabled={pwChecking} className="flex-1 py-2 rounded-md cursor-pointer border-none font-semibold" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)', fontSize: '13px' }}>
              {pwChecking ? 'Verifying...' : 'Unlock Room'}
            </button>
          </div>
        </form>
      </div>
    )
  }

  const openCommentCount = (comments || []).filter(c => !c.resolved).length

  const toolButtons = [
    { id: 'chat', label: 'Chat', icon: MessageSquare },
    { id: 'notes', label: 'Notes', icon: FileText },
    { id: 'exam', label: 'Exam', icon: GraduationCap, badge: roomMode === 'exam' },
    { id: 'assignments', label: 'Tasks', icon: ClipboardList },
    { id: 'interview', label: 'Interview', icon: Video, badge: roomMode === 'interview' },
    { id: 'whiteboard', label: 'Board', icon: PenTool },
    { id: 'comments', label: 'Comments', icon: MessageSquarePlus, count: openCommentCount },
    { id: 'history', label: 'History', icon: History },
    { id: 'scratch', label: 'Scratch', icon: StickyNote },
  ]

  return (
    <>
      <main className="editor-container h-screen w-full flex overflow-hidden opacity-0 relative" style={{ background: 'var(--color-bg)' }}>
        {sidebarOpen && (
          <div className="fixed inset-0 z-40 bg-black/50 md:hidden" onClick={() => setSidebarOpen(false)} />
        )}

        {/* Sidebar */}
        <aside ref={sidebarRef} className={`sidebar w-60 flex flex-col shrink-0 ${sidebarOpen ? 'absolute inset-y-0 left-0 z-50' : 'hidden md:flex relative z-20'}`} style={{ background: 'var(--color-bg)', borderRight: '1px solid var(--color-border)' }}>
          <div className="flex items-center justify-between px-3 py-2.5" style={{ borderBottom: '1px solid var(--color-border)' }}>
            <div className="flex items-center gap-2 cursor-pointer" onClick={() => navigate('/')}>
              <div className="flex items-center justify-center w-6 h-6 rounded" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}>
                <Code2 size={12} style={{ color: 'var(--color-accent)' }} />
              </div>
              <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '13px', color: 'var(--color-text-6)' }}>CollabOS</span>
            </div>
            <span className="pill pill--accent uppercase" style={{ fontSize: '9px', padding: '1px 6px' }}>
              {ROOM_MODES[roomMode]?.name || roomMode}
            </span>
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
                  <span className="truncate" style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', color: 'var(--color-text-4)' }} title={roomId}>{roomId}</span>
                  <button onClick={handleCopyLink} className="p-0.5 rounded cursor-pointer bg-transparent border-none" style={{ color: copied ? 'var(--color-teal)' : 'var(--color-text-3)' }} aria-label="Copy Invite Link" title="Copy Invite Link">
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                </div>
                {forkedFrom && (
                  <div className="mt-1 flex items-center gap-1" style={{ fontSize: '9px', color: 'var(--color-text-3)' }}>
                    <GitFork size={9} />
                    <span className="truncate">forked from {forkedFrom}</span>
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

            {/* Workspace Tools */}
            <div className="sidebar-section space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="eyebrow" style={{ fontSize: '10px' }}>Tools & Modes</span>
                <div className="flex-1 h-px" style={{ background: 'var(--color-border)' }} />
              </div>
              <div className="grid grid-cols-3 gap-1">
                {toolButtons.map(btn => {
                  const isActive = activePanel === btn.id
                  const Icon = btn.icon
                  return (
                    <button
                      key={btn.id}
                      onClick={() => togglePanel(btn.id)}
                      className="relative rounded-md py-1.5 flex flex-col items-center gap-0.5 cursor-pointer transition-all hover:bg-white/5 active:scale-95"
                      style={{
                        background: isActive ? 'var(--color-accent-muted)' : 'var(--color-surface)',
                        border: `1px solid ${isActive ? 'var(--color-accent-border)' : btn.badge ? 'rgba(130,170,255,0.35)' : 'rgba(255,255,255,0.08)'}`,
                        color: isActive ? 'var(--color-accent)' : 'var(--color-text-3)',
                      }}
                      title={btn.label}
                    >
                      <Icon size={12} />
                      <span style={{ fontSize: '9px' }}>{btn.label}</span>
                      {btn.count > 0 && (
                        <span className="absolute -top-1 -right-1 px-1 rounded-full text-[8px] font-bold" style={{ background: '#f0c35a', color: '#0a0a0a' }}>
                          {btn.count}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>

              <div className="flex gap-1.5 pt-0.5">
                <button onClick={handleDownload} className="flex-1 rounded-md py-1.5 flex flex-col items-center gap-0.5 cursor-pointer transition-all hover:bg-white/5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text-3)' }} title="Download active file">
                  <Download size={12} />
                  <span style={{ fontSize: '9px' }}>File</span>
                </button>
                <button onClick={handleFork} className="flex-1 rounded-md py-1.5 flex flex-col items-center gap-0.5 cursor-pointer transition-all hover:bg-white/5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text-3)' }} title="Fork room">
                  <GitFork size={12} />
                  <span style={{ fontSize: '9px' }}>Fork</span>
                </button>
                <button onClick={handleClear} disabled={isReadOnly} className="flex-1 rounded-md py-1.5 flex flex-col items-center gap-0.5 cursor-pointer transition-all hover:bg-white/5 disabled:opacity-30" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text-3)' }} title="Clear file">
                  <Trash2 size={12} />
                  <span style={{ fontSize: '9px' }}>Clear</span>
                </button>
              </div>

              <button onClick={() => setImportDocOpen(true)} className="w-full rounded-md py-1.5 flex items-center justify-center gap-1.5 cursor-pointer transition-all hover:bg-white/5" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)', color: 'var(--color-accent)', fontSize: '10px', fontWeight: 500 }}>
                <Upload size={11} /> Upload Notes → Exam
              </button>

              <button onClick={() => setExportOpen(true)} className="w-full rounded-md py-1.5 flex items-center justify-center gap-1.5 cursor-pointer transition-all hover:bg-white/5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text-3)', fontSize: '10px' }}>
                <Share2 size={11} /> Export, PR & QR
              </button>
            </div>

            {/* Users & Host Moderation */}
            <div className="sidebar-section space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="eyebrow" style={{ fontSize: '10px' }}>Users</span>
                <span className="pill pill--success" style={{ fontSize: '9px', padding: '1px 5px' }}>{users.length}</span>
                <div className="flex-1 h-px" style={{ background: 'var(--color-border)' }} />
              </div>
              <ul className="space-y-0.5">
                {users.map((user) => {
                  const color = user.color || getUserColor(user.username)
                  const isUserHost = user.isHost
                  const isMe = user.username === userName
                  const clientId = user.clientId

                  const handleSpotlight = () => {
                    if (isMe) {
                      if (isHost) {
                        room.mainSocket?.emit('host:force-spotlight', { clientId })
                        addToast('Forced everyone to follow you', 'success')
                      } else {
                        room.mainSocket?.emit('spotlight:request', { clientId })
                        addToast('Requested others to follow you', 'info')
                      }
                    } else {
                      room.setFollowingId(clientId)
                      addToast(`Following ${user.username}`, 'info')
                    }
                  }

                  const handlePing = (e) => {
                    e.stopPropagation()
                    room.mainSocket?.emit('ping:send', { targetClientId: clientId })
                    addToast(`Pinged ${user.username}`, 'info')
                  }

                  return (
                    <li key={user.clientId} className="group flex items-center gap-2 px-1.5 py-1 rounded-md transition-colors hover:bg-white/5">
                      <div className="relative shrink-0">
                        {user.status === 'typing' && (
                          <div className="absolute inset-0 rounded-full animate-ping" style={{ background: color, opacity: 0.2, animationDuration: '2s' }} />
                        )}
                        <div className="w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-semibold relative z-10" style={{ background: color + '18', color, border: `1.5px solid ${color}33` }}>
                          {user.username.charAt(0).toUpperCase()}
                        </div>
                        <span className={`status-dot absolute -bottom-0.5 -right-0.5 z-20 ${user.status === 'away' ? 'bg-orange-400' : 'status-dot--online'}`} style={{ border: '1.5px solid var(--color-bg)' }} />
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1">
                          <span className="truncate" style={{ fontSize: '11px', color: 'var(--color-text)', fontWeight: isMe ? 500 : 400 }}>
                            {user.username}
                          </span>
                          {isMe && <span style={{ fontSize: '9px', color: 'var(--color-text-3)' }}>(You)</span>}
                          {isUserHost && <span className="pill pill--accent" style={{ fontSize: '8px', padding: '0px 4px' }}>HOST</span>}
                          {user.readOnly && <span className="pill pill--danger" style={{ fontSize: '8px', padding: '0px 4px' }}>RO</span>}
                        </div>
                      </div>

                      <div className="ml-auto flex items-center gap-0.5">
                        {user.handRaised && <Hand size={11} style={{ color: '#f97316' }} className="group-hover:hidden" />}
                        <div className="hidden group-hover:flex items-center gap-0.5">
                          {isHost && roomMode === 'teaching' && !isMe && user.socketId && (
                            <button
                              onClick={(e) => { e.stopPropagation(); room.grantWriteAccess(user.socketId, !user.hasWriteAccess) }}
                              className="px-1 py-0.5 rounded text-[9px] cursor-pointer bg-transparent"
                              style={{ color: user.hasWriteAccess ? 'var(--color-teal)' : 'var(--color-text-3)', border: '1px solid var(--color-border)' }}
                              title={user.hasWriteAccess ? 'Revoke Write' : 'Grant Write'}
                            >
                              {user.hasWriteAccess ? 'Write✓' : '+Write'}
                            </button>
                          )}
                          {isHost && !isMe && user.socketId && (
                            <>
                              <button
                                onClick={(e) => { e.stopPropagation(); room.toggleUserReadOnly(user.socketId, !user.readOnly) }}
                                className="p-0.5 rounded cursor-pointer bg-transparent border-none hover:bg-white/10"
                                style={{ color: user.readOnly ? 'var(--color-error)' : 'var(--color-text-3)' }}
                                title={user.readOnly ? 'Restore Write' : 'Set Read-Only'}
                              >
                                <Lock size={10} />
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation()
                                  if (confirm(`Transfer host role to ${user.username}?`)) room.transferHost(user.socketId)
                                }}
                                className="p-0.5 rounded cursor-pointer bg-transparent border-none hover:bg-white/10"
                                style={{ color: 'var(--color-text-3)' }}
                                title="Transfer Host"
                              >
                                <Crown size={10} />
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation()
                                  if (confirm(`Kick ${user.username}?`)) room.kickUser(user.socketId)
                                }}
                                className="p-0.5 rounded cursor-pointer bg-transparent border-none hover:bg-white/10"
                                style={{ color: 'var(--color-error)' }}
                                title="Kick User"
                              >
                                <UserX size={10} />
                              </button>
                            </>
                          )}
                          {isMe ? (
                            <>
                              <button onClick={() => room.toggleHand()} className="p-0.5 rounded cursor-pointer bg-transparent border-none hover:bg-white/10" title={user.handRaised ? 'Lower hand' : 'Raise hand'}>
                                <Hand size={11} style={{ color: user.handRaised ? '#f97316' : 'var(--color-text-3)' }} />
                              </button>
                              <button onClick={handleSpotlight} className="px-1 py-0.5 rounded text-[9px] cursor-pointer bg-transparent" style={{ color: 'var(--color-text-3)', border: '1px solid var(--color-border)' }}>
                                {isHost ? 'Broadcast' : 'Spotlight'}
                              </button>
                            </>
                          ) : (
                            <>
                              <button onClick={handlePing} className="p-0.5 rounded cursor-pointer bg-transparent border-none hover:bg-white/10" title="Ping user">
                                <Bell size={11} style={{ color: 'var(--color-text-3)' }} />
                              </button>
                              <button onClick={handleSpotlight} className="px-1 py-0.5 rounded text-[9px] cursor-pointer bg-transparent" style={{ color: 'var(--color-text-3)', border: '1px solid var(--color-border)' }}>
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

        {/* Right Panels */}
        <ChatPanel isOpen={activePanel === 'chat'} onClose={() => setActivePanel(null)} />
        <HistoryPanel isOpen={activePanel === 'history'} onClose={() => setActivePanel(null)} />
        <ScratchPadPanel isOpen={activePanel === 'scratch'} onClose={() => setActivePanel(null)} />
        <NotesHubPanel isOpen={activePanel === 'notes'} onClose={() => setActivePanel(null)} />
        <ExamPanel isOpen={activePanel === 'exam'} onClose={() => setActivePanel(null)} />
        <InterviewPanel isOpen={activePanel === 'interview'} onClose={() => setActivePanel(null)} />
        <WhiteboardPanel isOpen={activePanel === 'whiteboard'} onClose={() => setActivePanel(null)} />
        <CommentsPanel isOpen={activePanel === 'comments'} onClose={() => setActivePanel(null)} initialTarget={commentTarget} />
        <AssignmentsPanel isOpen={activePanel === 'assignments'} onClose={() => setActivePanel(null)} />

        {awaySummary && <AwaySummaryPanel summary={awaySummary} onClose={() => setAwaySummary(null)} />}
      </main>

      <CommandPalette isOpen={paletteOpen} onClose={() => setPaletteOpen(false)} onAction={handlePaletteAction} />
      <ExportMenu isOpen={exportOpen} onClose={() => setExportOpen(false)} />
      <RoomSettingsModal isOpen={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <DocumentImportModal isOpen={importDocOpen} onClose={() => setImportDocOpen(false)} />
    </>
  )
}

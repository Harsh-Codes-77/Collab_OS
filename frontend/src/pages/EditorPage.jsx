import { useEffect, useState, useCallback, useRef, lazy, Suspense } from 'react'
import { useParams, useSearchParams, useNavigate } from 'react-router-dom'
import gsap from 'gsap'
import {
  Code2, Copy, Check, Download, Trash2, MessageSquare, History, Search,
  Share2, Hand, Bell, Settings, FileText, GitFork, StickyNote, GraduationCap,
  Video, PenTool, MessageSquarePlus, Lock, UserX, Crown, ShieldOff, ClipboardList, Upload, Users, X, MoreHorizontal, Sparkles, Mic, Pause, Play, Square
} from 'lucide-react'
import { RoomProvider, useRoom, ROOM_MODES } from '../context/RoomContext'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../components/Toast'
import FileTree from '../components/FileTree'
import TabBar from '../components/TabBar'
import OutputConsole from '../components/OutputConsole'
import { getUserColor, parseRoomInput, BACKEND_URL } from '../utils/helpers'
import { retryChunk } from '../utils/chunkRecovery'

const EditorPane = lazy(() => retryChunk(() => import('../components/EditorPane')))
const ChatPanel = lazy(() => retryChunk(() => import('../components/ChatPanel')))
const HistoryPanel = lazy(() => retryChunk(() => import('../components/HistoryPanel')))
const CommandPalette = lazy(() => retryChunk(() => import('../components/CommandPalette')))
const ExportMenu = lazy(() => retryChunk(() => import('../components/ExportMenu')))
const AwaySummaryPanel = lazy(() => retryChunk(() => import('../components/AwaySummaryPanel')))
const RoomSettingsModal = lazy(() => retryChunk(() => import('../components/RoomSettingsModal')))
const ScratchPadPanel = lazy(() => retryChunk(() => import('../components/ScratchPadPanel')))
const NotesHubPanel = lazy(() => retryChunk(() => import('../components/NotesHubPanel')))
const ExamPanel = lazy(() => retryChunk(() => import('../components/ExamPanel')))
const InterviewPanel = lazy(() => retryChunk(() => import('../components/InterviewPanel')))
const WhiteboardPanel = lazy(() => retryChunk(() => import('../components/WhiteboardPanel')))
const CommentsPanel = lazy(() => retryChunk(() => import('../components/CommentsPanel')))
const AssignmentsPanel = lazy(() => retryChunk(() => import('../components/AssignmentsPanel')))
const DocumentImportModal = lazy(() => retryChunk(() => import('../components/DocumentImportModal')))
const SquadPanel = lazy(() => retryChunk(() => import('../components/SquadPanel')))
const AIHelpPanel = lazy(() => retryChunk(() => import('../components/AIHelpPanel')))

export default function EditorPage() {
  const { roomId } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { user: authUser, loading: authLoading } = useAuth()
  const userName = authUser?.username || searchParams.get('username')
  const modeParam = searchParams.get('mode')
  const parsed = parseRoomInput(roomId)

  useEffect(() => {
    if (authLoading) return
    if (parsed.valid && parsed.roomId !== roomId) {
      const qs = new URLSearchParams()
      if (userName) qs.set('username', userName)
      if (modeParam) qs.set('mode', modeParam)
      navigate(`/room/${encodeURIComponent(parsed.roomId)}${qs.toString() ? `?${qs.toString()}` : ''}`, { replace: true })
      return
    }
    if (!userName) {
      navigate(`/?room=${encodeURIComponent(parsed.valid ? parsed.roomId : roomId)}`)
    }
  }, [authLoading, userName, roomId, parsed.valid, parsed.roomId, modeParam, navigate])

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-xs" style={{ background: 'var(--color-bg)', color: 'var(--color-text-3)', fontFamily: 'var(--font-ui)' }}>
        Verifying session...
      </div>
    )
  }

  if (!userName || (parsed.valid && parsed.roomId !== roomId)) return null

  return (
    <RoomProvider
      roomId={parsed.valid ? parsed.roomId : roomId}
      userName={userName}
      initialModeFromUrl={modeParam}
      isAuthenticated={!!authUser}
      authUserRole={authUser?.role || 'guest'}
    >
      <EditorLayout />
    </RoomProvider>
  )
}

function EditorLayout() {
  const navigate = useNavigate()
  const [layoutSearchParams] = useSearchParams()
  const room = useRoom()
  const {
    users, roomId, userName, userRole, files, activeFileId, getFileContent, awaySummary,
    setAwaySummary, isHost, isReadOnly, roomMode, forkedFrom,
    passwordRequired, passwordError, submitPassword, roomError, kickedMessage, roomDeletedMessage,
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
  const [aiDefaultTab, setAiDefaultTab] = useState('chat')
  const [openUserMenuId, setOpenUserMenuId] = useState(null)
  const [pwInput, setPwInput] = useState('')
  const [pwChecking, setPwChecking] = useState(false)
  const [voiceStatus, setVoiceStatus] = useState('idle') // 'idle' | 'recording' | 'paused'
  const [voiceSentCount, setVoiceSentCount] = useState(0)
  const [voiceError, setVoiceError] = useState('')
  const sidebarRef = useRef(null)
  const autoOpenedModeRef = useRef(false)
  const recognitionRef = useRef(null)
  const voiceStatusRef = useRef('idle')

  const speechSupported = typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition)

  const togglePanel = useCallback((panel) => {
    if (panel === 'ai') setAiDefaultTab('chat')
    setActivePanel(prev => prev === panel ? null : panel)
    if (window.innerWidth < 1024) setSidebarOpen(false)
  }, [])

  const startVoiceRecording = useCallback(() => {
    setVoiceError('')
    const SpeechRec = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)
    if (!SpeechRec) {
      setVoiceError('Speech recognition is not supported in this browser.')
      return
    }
    if (recognitionRef.current) {
      try { recognitionRef.current.stop() } catch { /* already stopped */ }
      recognitionRef.current = null
    }
    const rec = new SpeechRec()
    rec.continuous = true
    rec.interimResults = false
    rec.lang = 'en-US'

    rec.onresult = (event) => {
      if (!room.mainSocket || voiceStatusRef.current !== 'recording') return
      const linesToSend = []
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i]
        if (!res?.isFinal) continue
        const transcript = String(res[0]?.transcript || '').trim()
        if (!transcript) continue
        // Split very long utterances into <= 950-char sentences cleanly
        for (let offset = 0; offset < transcript.length; offset += 950) {
          linesToSend.push({
            text: transcript.slice(offset, offset + 950),
            timestamp: Date.now(),
          })
        }
      }
      if (linesToSend.length > 0) {
        room.mainSocket.emit('kb:voice-lines', { lines: linesToSend })
        setVoiceSentCount((c) => c + linesToSend.length)
      }
    }

    rec.onerror = (event) => {
      const code = event?.error
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setVoiceError('Microphone permission denied.')
        voiceStatusRef.current = 'idle'
        setVoiceStatus('idle')
      } else if (code !== 'no-speech' && code !== 'aborted') {
        setVoiceError(`Voice capture error: ${code || 'unknown'}`)
      }
    }

    rec.onend = () => {
      if (voiceStatusRef.current === 'recording' && recognitionRef.current === rec) {
        try { rec.start() } catch { /* ignore restart race */ }
      }
    }

    recognitionRef.current = rec
    voiceStatusRef.current = 'recording'
    setVoiceStatus('recording')
    try {
      rec.start()
    } catch {
      voiceStatusRef.current = 'idle'
      setVoiceStatus('idle')
      setVoiceError('Unable to start browser speech recognition.')
    }
  }, [room.mainSocket])

  const pauseVoiceRecording = useCallback(() => {
    voiceStatusRef.current = 'paused'
    setVoiceStatus('paused')
    if (recognitionRef.current) {
      try { recognitionRef.current.stop() } catch { /* already stopped */ }
      recognitionRef.current = null
    }
    room.mainSocket?.emit('kb:voice-flush', {})
  }, [room.mainSocket])

  const stopVoiceRecording = useCallback(() => {
    voiceStatusRef.current = 'idle'
    setVoiceStatus('idle')
    if (recognitionRef.current) {
      try { recognitionRef.current.stop() } catch { /* already stopped */ }
      recognitionRef.current = null
    }
    room.mainSocket?.emit('kb:voice-flush', {})
    setAiDefaultTab('knowledge')
    setActivePanel('ai')
  }, [room.mainSocket])

  useEffect(() => {
    return () => {
      voiceStatusRef.current = 'idle'
      if (recognitionRef.current) {
        try { recognitionRef.current.stop() } catch { /* ignore unmount cleanup */ }
        recognitionRef.current = null
      }
    }
  }, [])

  // Auto-open mode-specific panel or ?panel=ai once on entering
  useEffect(() => {
    if (autoOpenedModeRef.current) return
    if (roomMode === 'exam') {
      setActivePanel('exam')
      autoOpenedModeRef.current = true
    } else if (roomMode === 'interview') {
      setActivePanel('interview')
      autoOpenedModeRef.current = true
    } else if (layoutSearchParams.get('panel') === 'ai' && userRole && userRole !== 'guest') {
      setActivePanel('ai')
      autoOpenedModeRef.current = true
    } else if (roomMode === 'friends') {
      setActivePanel('squad')
      autoOpenedModeRef.current = true
    }
  }, [roomMode, layoutSearchParams, userRole])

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

  // Host-directed panel focus in Teaching broadcast mode (e.g. "Show Board to Class")
  useEffect(() => {
    if (!room.focusedPanel) return
    if (!isHost) {
      if (room.focusedPanel === 'code') setActivePanel(null)
      else setActivePanel(room.focusedPanel)
      if (room.focusedPanel === 'whiteboard') {
        addToast('Host opened the live Whiteboard', 'info')
      }
    }
    room.clearFocusedPanel?.()
  }, [room.focusedPanel, isHost, room, addToast])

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
      const csrfMatch = document.cookie.match(/(?:^|;\s*)collabos_csrf=([^;]+)/)
      const headers = {
        'Content-Type': 'application/json',
        ...(csrfMatch?.[1] ? { 'X-CSRF-Token': decodeURIComponent(csrfMatch[1]) } : {}),
      }
      const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/fork`, {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ username: userName })
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Fork failed')
      window.open(`/room/${encodeURIComponent(data.newRoomId)}?username=${encodeURIComponent(userName)}&mode=${roomMode}`, '_blank')
      addToast('Fork created successfully', 'success')
    } catch (err) {
      addToast(err.message || 'Failed to fork room', 'error')
    }
  }, [roomId, userName, roomMode, addToast])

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
    if (['chat', 'history', 'scratch', 'notes', 'exam', 'interview', 'whiteboard', 'comments', 'assignments', 'squad'].includes(action)) {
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

  // Kicked, Room Deleted, or Auth/Access Blocking Screen
  if (kickedMessage || roomDeletedMessage || roomError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}>
        <div className="max-w-sm w-full p-6 rounded-lg text-center space-y-4" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <ShieldOff size={32} className="mx-auto" style={{ color: 'var(--color-error)' }} />
          <h2 style={{ fontSize: '16px', fontWeight: 600 }}>{kickedMessage || roomDeletedMessage || roomError}</h2>
          <div className="flex items-center justify-center gap-2 pt-1">
            {roomError && (
              <button onClick={() => navigate('/login')} className="px-4 py-2 rounded-md cursor-pointer border-none font-semibold" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)', fontSize: '13px' }}>
                Sign In
              </button>
            )}
            <button onClick={() => navigate('/')} className="px-4 py-2 rounded-md cursor-pointer font-semibold" style={{ background: roomError ? 'var(--color-surface-raised)' : 'var(--color-accent)', border: roomError ? '1px solid var(--color-border)' : 'none', color: roomError ? 'var(--color-text)' : 'var(--color-text-8)', fontSize: '13px' }}>
              Return Home
            </button>
          </div>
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
  const isStudent = userRole === 'student'
  const isRestrictedStudentRoom = isStudent && ['teaching', 'exam', 'interview'].includes(roomMode)
  const canCreateExamOrImport = !isStudent && (isHost || ['teacher', 'admin'].includes(userRole))
  const canForkRoom = !(isStudent && ['exam', 'teaching', 'interview'].includes(roomMode))
  const canClearFile = !isReadOnly && !isRestrictedStudentRoom
  const canShowRoomSettings = isHost && !isRestrictedStudentRoom
  const canShowExport = !(isStudent && roomMode === 'exam')

  const canShowAiHelp = !!userRole && userRole !== 'guest' && roomMode !== 'exam' && roomMode !== 'interview'

  const toolButtons = [
    ...(canShowAiHelp ? [{ id: 'ai', label: 'AI Help', icon: Sparkles }] : []),
    { id: 'chat', label: 'Chat', icon: MessageSquare, count: room.unreadChatCount || 0 },
    { id: 'notes', label: 'Notes', icon: FileText },
    { id: 'exam', label: 'Exam', icon: GraduationCap, badge: roomMode === 'exam' },
    { id: 'assignments', label: 'Tasks', icon: ClipboardList },
    { id: 'squad', label: 'Squad', icon: Users, badge: roomMode === 'friends' },
    { id: 'interview', label: 'Interview', icon: Video, badge: roomMode === 'interview' },
    { id: 'whiteboard', label: 'Board', icon: PenTool },
    { id: 'comments', label: 'Comments', icon: MessageSquarePlus, count: openCommentCount },
    { id: 'history', label: 'History', icon: History },
    { id: 'scratch', label: 'Scratch', icon: StickyNote },
  ].filter(btn => {
    if (!isStudent) return true
    if (roomMode === 'exam') return ['exam', 'assignments', 'chat', 'scratch'].includes(btn.id)
    if (roomMode === 'teaching') return ['ai', 'chat', 'notes', 'assignments', 'whiteboard', 'comments', 'history', 'scratch'].includes(btn.id)
    if (roomMode === 'interview') return ['interview', 'chat', 'notes', 'whiteboard', 'scratch'].includes(btn.id)
    if (roomMode === 'friends') return ['ai', 'squad', 'chat', 'notes', 'whiteboard', 'comments', 'history', 'scratch'].includes(btn.id)
    return !['exam', 'interview'].includes(btn.id)
  })

  return (
    <>
      <main className="editor-container h-screen w-full flex overflow-hidden opacity-0 relative" style={{ background: 'var(--color-bg)' }}>
        {sidebarOpen && (
          <div className="fixed inset-0 z-40 bg-black/50 lg:hidden" onClick={() => setSidebarOpen(false)} />
        )}

        {/* Sidebar */}
        <aside ref={sidebarRef} className={`sidebar w-64 sm:w-60 flex flex-col shrink-0 ${sidebarOpen ? 'fixed inset-y-0 left-0 z-50 lg:static lg:z-20' : 'hidden lg:flex relative z-20'}`} style={{ background: 'var(--color-bg)', borderRight: '1px solid var(--color-border)' }}>
          <div className="flex items-center justify-between gap-2 px-3 py-2.5" style={{ borderBottom: '1px solid var(--color-border)' }}>
            <div
              className="flex items-center gap-2 cursor-pointer"
              title="Back to Portal"
              onClick={() => navigate(userRole === 'admin' ? '/admin' : userRole === 'teacher' ? '/teacher' : roomMode === 'friends' ? '/friends' : userRole === 'student' ? '/student' : '/')}
            >
              <div className="flex items-center justify-center w-6 h-6 rounded" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}>
                <Code2 size={12} style={{ color: 'var(--color-accent)' }} />
              </div>
              <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '13px', color: 'var(--color-text-6)' }}>CollabOS</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="pill pill--accent uppercase" style={{ fontSize: '9px', padding: '1px 6px' }}>
                {isStudent && roomMode === 'teaching'
                  ? 'STUDENT · CLASS'
                  : isStudent && roomMode === 'exam'
                    ? 'STUDENT · EXAM'
                    : isStudent && roomMode === 'interview'
                      ? 'STUDENT · CALL'
                      : (ROOM_MODES[roomMode]?.name || roomMode)}
              </span>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                className="lg:hidden p-1 rounded cursor-pointer bg-transparent border-none"
                style={{ color: 'var(--color-text-3)' }}
                aria-label="Close sidebar"
              >
                <X size={14} />
              </button>
            </div>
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
              {canShowRoomSettings && (
                <button onClick={() => setSettingsOpen(true)} className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md cursor-pointer transition-colors hover:bg-white/5" style={{ background: 'transparent', border: '1px solid var(--color-border)', color: 'var(--color-text-3)', fontSize: '11px' }}>
                  <Settings size={11} /> Room Settings
                </button>
              )}
              {isHost && roomMode === 'teaching' && room.provider?.awareness?.clientID && (
                <button
                  onClick={() => {
                    room.mainSocket?.emit('host:force-spotlight', { clientId: room.provider.awareness.clientID })
                    addToast('Broadcasting your editor view to all students', 'success')
                  }}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md cursor-pointer transition-colors hover:bg-white/5"
                  style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)', color: 'var(--color-accent)', fontSize: '11px', fontWeight: 500 }}
                >
                  <Share2 size={11} /> Broadcast to Class
                </button>
              )}
              {isHost && roomMode === 'teaching' && userRole !== 'student' && (
                <div className="p-2 rounded-md space-y-1.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[10px] font-medium flex items-center gap-1.5" style={{ color: 'var(--color-text)' }}>
                      {voiceStatus === 'recording' ? (
                        <span className="inline-block w-2 h-2 rounded-full bg-red-500 animate-pulse" aria-hidden="true" />
                      ) : voiceStatus === 'paused' ? (
                        <span className="inline-block w-2 h-2 rounded-full bg-amber-400" aria-hidden="true" />
                      ) : (
                        <Mic size={10} style={{ color: 'var(--color-teal)' }} />
                      )}
                      {voiceStatus === 'recording'
                        ? `Recording (${voiceSentCount} lines)`
                        : voiceStatus === 'paused'
                        ? 'Paused voice notes'
                        : 'Class Voice Notes'}
                    </span>
                    <button
                      type="button"
                      onClick={() => { setAiDefaultTab('knowledge'); setActivePanel('ai') }}
                      className="text-[10px] px-1.5 py-0.5 rounded cursor-pointer bg-transparent"
                      style={{ color: 'var(--color-teal)', border: '1px solid var(--color-border)' }}
                      title="Review captured voice transcripts"
                    >
                      Review
                    </button>
                  </div>

                  {!speechSupported ? (
                    <div className="text-[10px] leading-snug" style={{ color: 'var(--color-text-3)' }}>
                      Speech recognition is not supported in this browser (use Chrome or Edge).
                    </div>
                  ) : voiceStatus === 'idle' ? (
                    <button
                      type="button"
                      onClick={startVoiceRecording}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md cursor-pointer transition-colors hover:bg-white/5"
                      style={{ background: 'var(--color-teal-muted)', border: '1px solid var(--color-border)', color: 'var(--color-teal)', fontSize: '11px', fontWeight: 500 }}
                    >
                      <Mic size={11} /> Record class notes
                    </button>
                  ) : (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={voiceStatus === 'recording' ? pauseVoiceRecording : startVoiceRecording}
                        className="flex-1 flex items-center justify-center gap-1 py-1 rounded text-[11px] font-medium cursor-pointer bg-transparent"
                        style={{ color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                      >
                        {voiceStatus === 'recording' ? <><Pause size={10} /> Pause</> : <><Play size={10} /> Resume</>}
                      </button>
                      <button
                        type="button"
                        onClick={stopVoiceRecording}
                        className="flex items-center justify-center gap-1 px-2 py-1 rounded text-[11px] font-medium cursor-pointer bg-transparent"
                        style={{ color: 'var(--color-error)', border: '1px solid var(--color-border)' }}
                        title="Stop & Review voice notes"
                      >
                        <Square size={10} /> Stop
                      </button>
                    </div>
                  )}

                  {voiceError && (
                    <div className="text-[10px]" style={{ color: 'var(--color-error)' }}>
                      {voiceError}
                    </div>
                  )}
                  <div className="text-[9px] leading-snug" style={{ color: 'var(--color-text-3)' }}>
                    Spoken audio is converted to text in your browser and used by the AI assistant once published.
                  </div>
                </div>
              )}
              {isReadOnly && roomMode === 'teaching' && !isHost && (
                <div className="px-2.5 py-1.5 rounded-md text-[10px] font-medium flex items-center gap-1.5" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)', color: 'var(--color-accent)' }}>
                  <Lock size={10} /> Teaching Broadcast (Read-Only)
                </div>
              )}
            </div>

            {/* Files */}
            <div className="sidebar-section">
              <FileTree />
            </div>

            {/* Workspace Panels */}
            <div className="sidebar-section space-y-1.5">
              <div className="flex items-center justify-between px-0.5">
                <span className="eyebrow" style={{ fontSize: '10px', letterSpacing: '0.06em' }}>Workspace</span>
                <span style={{ fontSize: '10px', color: 'var(--color-text-3)', fontFamily: 'var(--font-mono)' }}>⌘K</span>
              </div>
              <div className="grid grid-cols-2 gap-0.5">
                {toolButtons.map(btn => {
                  const isActive = activePanel === btn.id
                  const Icon = btn.icon
                  return (
                    <button
                      key={btn.id}
                      onClick={() => togglePanel(btn.id)}
                      className="group relative rounded-md px-2 h-7 flex items-center gap-2 cursor-pointer transition-colors duration-150 focus-visible:outline-none"
                      style={{
                        background: isActive ? 'var(--color-surface-raised)' : 'transparent',
                        border: `1px solid ${isActive ? 'var(--color-border-hover)' : 'transparent'}`,
                        color: isActive ? 'var(--color-text)' : 'var(--color-text-3)',
                      }}
                      title={btn.label}
                    >
                      <Icon
                        size={13}
                        strokeWidth={1.75}
                        className="shrink-0 transition-colors duration-150 group-hover:text-[var(--color-text)]"
                        style={{ color: isActive ? 'var(--color-accent)' : undefined }}
                      />
                      <span
                        className="truncate transition-colors duration-150 group-hover:text-[var(--color-text)]"
                        style={{ fontSize: '11.5px', fontWeight: isActive ? 500 : 450 }}
                      >
                        {btn.label}
                      </span>
                      {btn.count > 0 ? (
                        <span
                          className="ml-auto px-1 rounded text-[9px] font-mono tabular-nums"
                          style={{ background: 'rgba(240,195,90,0.16)', color: '#f0c35a' }}
                        >
                          {btn.count}
                        </span>
                      ) : btn.badge ? (
                        <span
                          className="ml-auto w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ background: btn.id === 'squad' ? 'var(--color-teal)' : 'var(--color-accent)' }}
                          title="Active room mode"
                        />
                      ) : null}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Session Actions */}
            {(canForkRoom || canClearFile || canCreateExamOrImport || canShowExport || !(isStudent && roomMode === 'exam')) && (
              <div className="sidebar-section space-y-1.5 pt-1" style={{ borderTop: '1px solid var(--color-border-subtle)' }}>
                <div className="flex items-center px-0.5 pt-1">
                  <span className="eyebrow" style={{ fontSize: '10px', letterSpacing: '0.06em' }}>Actions</span>
                </div>

                {(() => {
                  const showSave = !(isStudent && roomMode === 'exam')
                  const barCount = (showSave ? 1 : 0) + (canForkRoom ? 1 : 0) + (canClearFile ? 1 : 0)
                  if (barCount === 0) return null
                  const colsClass = barCount === 1 ? 'grid-cols-1' : barCount === 2 ? 'grid-cols-2' : 'grid-cols-3'
                  return (
                    <div
                      className={`grid ${colsClass} rounded-md overflow-hidden`}
                      style={{
                        background: 'var(--color-surface)',
                        border: '1px solid var(--color-border)',
                      }}
                    >
                      {showSave && (
                        <button
                          onClick={handleDownload}
                          className="h-7 flex items-center justify-center gap-1.5 cursor-pointer bg-transparent border-0 transition-colors duration-150 hover:bg-white/[0.04] hover:text-[var(--color-text)] focus-visible:outline-none"
                          style={{ color: 'var(--color-text-3)', fontSize: '11px' }}
                          title="Download active file"
                        >
                          <Download size={12} strokeWidth={1.75} />
                          <span>Save</span>
                        </button>
                      )}
                      {canForkRoom && (
                        <button
                          onClick={handleFork}
                          className="h-7 flex items-center justify-center gap-1.5 cursor-pointer bg-transparent border-0 transition-colors duration-150 hover:bg-white/[0.04] hover:text-[var(--color-text)] focus-visible:outline-none"
                          style={{ color: 'var(--color-text-3)', fontSize: '11px', borderLeft: showSave ? '1px solid var(--color-border)' : 'none' }}
                          title="Fork room"
                        >
                          <GitFork size={12} strokeWidth={1.75} />
                          <span>Fork</span>
                        </button>
                      )}
                      {canClearFile && (
                        <button
                          onClick={handleClear}
                          disabled={isReadOnly}
                          className="h-7 flex items-center justify-center gap-1.5 cursor-pointer bg-transparent border-0 transition-colors duration-150 hover:bg-white/[0.04] hover:text-[var(--color-text)] disabled:opacity-30 disabled:cursor-not-allowed focus-visible:outline-none"
                          style={{ color: 'var(--color-text-3)', fontSize: '11px', borderLeft: (showSave || canForkRoom) ? '1px solid var(--color-border)' : 'none' }}
                          title="Clear active file"
                        >
                          <Trash2 size={12} strokeWidth={1.75} />
                          <span>Clear</span>
                        </button>
                      )}
                    </div>
                  )
                })()}

                {(canCreateExamOrImport || canShowExport) && (
                  <div className="space-y-0.5">
                    {canCreateExamOrImport && (
                      <button
                        onClick={() => setImportDocOpen(true)}
                        className="group w-full h-7 px-2 rounded-md flex items-center gap-2 cursor-pointer bg-transparent border-none transition-colors duration-150 hover:bg-white/[0.04]"
                        style={{ color: 'var(--color-text-4)', fontSize: '11.5px', fontWeight: 450 }}
                      >
                        <Upload size={13} strokeWidth={1.75} className="shrink-0" style={{ color: 'var(--color-accent)' }} />
                        <span className="truncate group-hover:text-[var(--color-text)]">Import Notes / PDF</span>
                        <span className="ml-auto text-[10px]" style={{ color: 'var(--color-text-3)' }}>Exam</span>
                      </button>
                    )}
                    {canShowExport && (
                      <button
                        onClick={() => setExportOpen(true)}
                        className="group w-full h-7 px-2 rounded-md flex items-center gap-2 cursor-pointer bg-transparent border-none transition-colors duration-150 hover:bg-white/[0.04]"
                        style={{ color: 'var(--color-text-4)', fontSize: '11.5px', fontWeight: 450 }}
                      >
                        <Share2 size={13} strokeWidth={1.75} className="shrink-0" style={{ color: 'var(--color-text-3)' }} />
                        <span className="truncate group-hover:text-[var(--color-text)]">Export, PR & Share</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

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
                  const myClientId = room.provider?.awareness?.clientID
                  const isMe = (myClientId != null && user.clientId != null)
                    ? Number(user.clientId) === Number(myClientId)
                    : user.username === userName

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
                          {user.userRole && user.userRole !== 'guest' && (
                            <span
                              className="pill uppercase"
                              style={{
                                fontSize: '7.5px',
                                padding: '0px 4px',
                                color: user.userRole === 'admin' ? '#f0c35a' : user.userRole === 'teacher' ? 'var(--color-accent)' : 'var(--color-teal)',
                                borderColor: 'var(--color-border)',
                              }}
                            >
                              {user.userRole}
                            </span>
                          )}
                          {isUserHost && <span className="pill pill--accent" style={{ fontSize: '8px', padding: '0px 4px' }}>HOST</span>}
                          {user.readOnly && <span className="pill pill--danger" style={{ fontSize: '8px', padding: '0px 4px' }}>RO</span>}
                        </div>
                      </div>

                      <div className="ml-auto flex items-center gap-0.5 shrink-0">
                        {user.handRaised && <Hand size={11} style={{ color: '#f97316' }} />}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            const key = user.socketId || String(user.clientId || user.username)
                            setOpenUserMenuId(prev => prev === key ? null : key)
                          }}
                          className="p-1 rounded cursor-pointer bg-transparent border-none hover:bg-white/10"
                          style={{ color: 'var(--color-text-3)' }}
                          aria-label={`User actions for ${user.username}`}
                          title="User actions"
                        >
                          <MoreHorizontal size={12} />
                        </button>
                      </div>
                    </li>
                  )
                })}
                {users.map((user) => {
                  const key = user.socketId || String(user.clientId || user.username)
                  if (openUserMenuId !== key) return null
                  const myClientId = room.provider?.awareness?.clientID
                  const isMe = (myClientId != null && user.clientId != null)
                    ? Number(user.clientId) === Number(myClientId)
                    : user.username === userName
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
                    setOpenUserMenuId(null)
                  }

                  const handlePing = (e) => {
                    e.stopPropagation()
                    room.mainSocket?.emit('ping:send', { targetClientId: clientId })
                    addToast(`Pinged ${user.username}`, 'info')
                    setOpenUserMenuId(null)
                  }

                  return (
                    <li
                      key={`${key}-actions`}
                      className="flex flex-wrap items-center gap-1 px-2 py-1.5 rounded-md mb-1"
                      style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
                    >
                      {isHost && roomMode === 'teaching' && !isMe && user.socketId && (
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); room.grantWriteAccess(user.socketId, !user.hasWriteAccess); setOpenUserMenuId(null) }}
                          className="px-1.5 py-0.5 rounded text-[10px] cursor-pointer bg-transparent"
                          style={{ color: user.hasWriteAccess ? 'var(--color-teal)' : 'var(--color-text-3)', border: '1px solid var(--color-border)' }}
                        >
                          {user.hasWriteAccess ? 'Write✓' : '+Write'}
                        </button>
                      )}
                      {isHost && !isMe && user.socketId && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); room.toggleUserReadOnly(user.socketId, !user.readOnly); setOpenUserMenuId(null) }}
                            className="px-1.5 py-0.5 rounded text-[10px] flex items-center gap-1 cursor-pointer bg-transparent"
                            style={{ color: user.readOnly ? 'var(--color-error)' : 'var(--color-text-3)', border: '1px solid var(--color-border)' }}
                          >
                            <Lock size={10} /> {user.readOnly ? 'Unfreeze' : 'Read-Only'}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              if (confirm(`Transfer host role to ${user.username}?`)) room.transferHost(user.socketId)
                              setOpenUserMenuId(null)
                            }}
                            className="px-1.5 py-0.5 rounded text-[10px] flex items-center gap-1 cursor-pointer bg-transparent"
                            style={{ color: 'var(--color-text-3)', border: '1px solid var(--color-border)' }}
                          >
                            <Crown size={10} /> Host
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              if (confirm(`Kick ${user.username}?`)) room.kickUser(user.socketId)
                              setOpenUserMenuId(null)
                            }}
                            className="px-1.5 py-0.5 rounded text-[10px] flex items-center gap-1 cursor-pointer bg-transparent"
                            style={{ color: 'var(--color-error)', border: '1px solid var(--color-border)' }}
                          >
                            <UserX size={10} /> Kick
                          </button>
                        </>
                      )}
                      {isMe ? (
                        <>
                          <button
                            type="button"
                            onClick={() => { room.toggleHand(); setOpenUserMenuId(null) }}
                            className="px-1.5 py-0.5 rounded text-[10px] flex items-center gap-1 cursor-pointer bg-transparent"
                            style={{ color: user.handRaised ? '#f97316' : 'var(--color-text-3)', border: '1px solid var(--color-border)' }}
                          >
                            <Hand size={10} /> {user.handRaised ? 'Lower Hand' : 'Raise Hand'}
                          </button>
                          <button
                            type="button"
                            onClick={handleSpotlight}
                            className="px-1.5 py-0.5 rounded text-[10px] cursor-pointer bg-transparent"
                            style={{ color: 'var(--color-text-3)', border: '1px solid var(--color-border)' }}
                          >
                            {isHost ? 'Broadcast' : 'Spotlight'}
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={handlePing}
                            className="px-1.5 py-0.5 rounded text-[10px] flex items-center gap-1 cursor-pointer bg-transparent"
                            style={{ color: 'var(--color-text-3)', border: '1px solid var(--color-border)' }}
                          >
                            <Bell size={10} /> Ping
                          </button>
                          <button
                            type="button"
                            onClick={handleSpotlight}
                            className="px-1.5 py-0.5 rounded text-[10px] cursor-pointer bg-transparent"
                            style={{ color: 'var(--color-text-3)', border: '1px solid var(--color-border)' }}
                          >
                            Follow
                          </button>
                        </>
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
          {isHost && !room.executionAvailable && (
            <div
              role="status"
              className="px-3 py-1.5 text-xs flex items-center justify-between gap-2 shrink-0"
              style={{ background: 'rgba(240, 195, 90, 0.12)', borderBottom: '1px solid rgba(240, 195, 90, 0.35)', color: '#f0c35a' }}
            >
              <span>Code execution is currently unavailable — Docker or the remote runner is offline. Code runs and auto-graded tests cannot execute until restored.</span>
            </div>
          )}
          <div className="flex-1 min-h-0 flex flex-col relative">
            <div className="flex-1 min-h-0 flex flex-col w-full">
              <Suspense fallback={<div className="flex-1 flex items-center justify-center text-xs" style={{ color: 'var(--color-text-3)' }}>Loading editor...</div>}>
                <EditorPane />
              </Suspense>
            </div>
            <OutputConsole isOpen={consoleOpen} onClose={() => setConsoleOpen(false)} onToggle={() => setConsoleOpen(p => !p)} />
          </div>
        </div>

        {/* Right Panels */}
        <Suspense fallback={null}>
          {activePanel === 'chat' && <ChatPanel isOpen onClose={() => setActivePanel(null)} />}
          {activePanel === 'history' && <HistoryPanel isOpen onClose={() => setActivePanel(null)} />}
          {activePanel === 'scratch' && <ScratchPadPanel isOpen onClose={() => setActivePanel(null)} />}
          {activePanel === 'notes' && <NotesHubPanel isOpen onClose={() => setActivePanel(null)} />}
          {activePanel === 'exam' && <ExamPanel isOpen onClose={() => setActivePanel(null)} />}
          {activePanel === 'interview' && <InterviewPanel isOpen onClose={() => setActivePanel(null)} />}
          {activePanel === 'whiteboard' && <WhiteboardPanel isOpen onClose={() => setActivePanel(null)} />}
          {activePanel === 'comments' && <CommentsPanel isOpen onClose={() => setActivePanel(null)} initialTarget={commentTarget} />}
          {activePanel === 'assignments' && <AssignmentsPanel isOpen onClose={() => setActivePanel(null)} />}
          {activePanel === 'squad' && <SquadPanel isOpen onClose={() => setActivePanel(null)} />}
          {activePanel === 'ai' && canShowAiHelp && <AIHelpPanel isOpen initialHostTab={aiDefaultTab} onClose={() => setActivePanel(null)} />}
          {awaySummary && <AwaySummaryPanel summary={awaySummary} onClose={() => setAwaySummary(null)} />}
        </Suspense>
      </main>

      <Suspense fallback={null}>
        {paletteOpen && <CommandPalette isOpen onClose={() => setPaletteOpen(false)} onAction={handlePaletteAction} />}
        {exportOpen && <ExportMenu isOpen onClose={() => setExportOpen(false)} />}
        {settingsOpen && <RoomSettingsModal isOpen onClose={() => setSettingsOpen(false)} />}
        {importDocOpen && <DocumentImportModal isOpen onClose={() => setImportDocOpen(false)} />}
      </Suspense>
    </>
  )
}

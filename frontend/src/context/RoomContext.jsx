import { createContext, useContext, useReducer, useMemo, useCallback, useEffect, useState, useRef } from 'react'
import * as Y from 'yjs'
import { SocketIOProvider } from 'y-socket.io'
import { io as socketIOClient } from 'socket.io-client'
import { generateId, detectLanguage, getUserColor, getSessionToken, authHeaders, BACKEND_URL } from '../utils/helpers'

const RoomContext = createContext(null)

export const ROOM_MODES = {
  pairing: {
    name: 'Pairing',
    defaultWriteAccess: true,
    showNotes: false,
    pasteBlocking: false,
    autoBroadcast: false,
    proctoring: false,
  },
  teaching: {
    name: 'Teaching',
    defaultWriteAccess: false,
    showNotes: false,
    pasteBlocking: false,
    autoBroadcast: true,
    proctoring: false,
  },
  interview: {
    name: 'Interview',
    defaultWriteAccess: true,
    showNotes: true,
    pasteBlocking: true,
    autoBroadcast: false,
    proctoring: false,
  },
  exam: {
    name: 'Exam',
    defaultWriteAccess: true,
    showNotes: false,
    pasteBlocking: true,
    autoBroadcast: false,
    proctoring: true,
  },
  friends: {
    name: 'Friends Squad',
    defaultWriteAccess: true,
    showNotes: false,
    pasteBlocking: false,
    autoBroadcast: false,
    proctoring: false,
  },
}

const ACTIONS = {
  SET_ACTIVE_FILE: 'SET_ACTIVE_FILE',
  OPEN_TAB: 'OPEN_TAB',
  CLOSE_TAB: 'CLOSE_TAB',
  SET_FILES: 'SET_FILES',
  SET_USERS: 'SET_USERS',
  SET_CONNECTED: 'SET_CONNECTED',
  SET_FOLLOWING: 'SET_FOLLOWING',
}

function reducer(state, action) {
  switch (action.type) {
    case ACTIONS.SET_ACTIVE_FILE:
      return { ...state, activeFileId: action.payload }
    case ACTIONS.OPEN_TAB: {
      const { fileId } = action.payload
      if (state.openTabs.includes(fileId)) {
        return { ...state, activeFileId: fileId }
      }
      return { ...state, openTabs: [...state.openTabs, fileId], activeFileId: fileId }
    }
    case ACTIONS.CLOSE_TAB: {
      const { fileId } = action.payload
      const newTabs = state.openTabs.filter(id => id !== fileId)
      let newActive = state.activeFileId
      if (state.activeFileId === fileId) {
        const idx = state.openTabs.indexOf(fileId)
        newActive = newTabs[Math.min(idx, newTabs.length - 1)] || null
      }
      return { ...state, openTabs: newTabs, activeFileId: newActive }
    }
    case ACTIONS.SET_FILES:
      return { ...state, files: action.payload }
    case ACTIONS.SET_USERS:
      return { ...state, users: action.payload }
    case ACTIONS.SET_CONNECTED:
      return { ...state, connected: action.payload }
    case ACTIONS.SET_FOLLOWING:
      return { ...state, followingId: action.payload }
    default:
      return state
  }
}

const initialState = {
  activeFileId: null,
  openTabs: [],
  files: [],
  users: [],
  connected: false,
  followingId: null,
}

export function RoomProvider({ roomId, userName, initialModeFromUrl = null, isAuthenticated = false, authUserRole = 'guest', children }) {
  const [state, dispatch] = useReducer(reducer, initialState)
  const [provider, setProvider] = useState(null)
  const [mainSocket, setMainSocket] = useState(null)
  const [sessionToken] = useState(() => getSessionToken())

  const [isHost, setIsHost] = useState(false)
  const [userRole, setUserRole] = useState(isAuthenticated ? authUserRole : 'guest')
  const [serverReadOnly, setServerReadOnly] = useState(false)
  const [hasWriteAccess, setHasWriteAccess] = useState(false)
  const [roomMode, setRoomModeState] = useState(initialModeFromUrl || 'pairing')
  const [modeConfig, setModeConfig] = useState(ROOM_MODES[initialModeFromUrl] || ROOM_MODES.pairing)
  const [publicEmbedEnabled, setPublicEmbedState] = useState(false)
  const [forkedFrom, setForkedFrom] = useState(null)
  const [awaySummary, setAwaySummary] = useState(null)

  const [passwordRequired, setPasswordRequired] = useState(false)
  const [passwordError, setPasswordError] = useState('')
  const [roomPassword, setRoomPassword] = useState(() => sessionStorage.getItem(`collabos-pw-${roomId}`) || '')
  const [authReady, setAuthReady] = useState(false)

  const [roomError, setRoomError] = useState(null)
  const [kickedMessage, setKickedMessage] = useState(null)
  const [roomDeletedMessage, setRoomDeletedMessage] = useState(null)

  const [serverUsers, setServerUsers] = useState([])
  const [comments, setComments] = useState([])
  const [chatMessages, setChatMessages] = useState([])
  const [unreadChatCount, setUnreadChatCount] = useState(0)
  const [focusedPanel, setFocusedPanel] = useState(null)
  const isChatOpenRef = useRef(false)
  const [unsyncedTabs, setUnsyncedTabs] = useState(new Set())
  const [fontSize, setFontSizeState] = useState(() => parseInt(localStorage.getItem('collabos-font-size') || '15', 10))

  const [examStatus, setExamStatus] = useState('draft')
  const [executionAvailable, setExecutionAvailable] = useState(true)
  const [requireLogin, setRequireLoginState] = useState(false)
  const [keepRecords, setKeepRecordsState] = useState(false)
  const [aiEnabled, setAiEnabled] = useState(true)
  const [aiHintsOnly, setAiHintsOnly] = useState(false)
  const [aiLearnEnabled, setAiLearnEnabled] = useState(true)
  const [aiCodeIndexEnabled, setAiCodeIndexEnabled] = useState(false)
  const [excludedCodeFiles, setExcludedCodeFiles] = useState([])

  useEffect(() => {
    let active = true
    fetch(`${BACKEND_URL}/api/capabilities`)
      .then(r => r.json())
      .then(data => {
        if (active && typeof data.executionAvailable === 'boolean') {
          setExecutionAvailable(data.executionAvailable)
        }
      })
      .catch(() => {})
    return () => { active = false }
  }, [])

  const awaySnapshotRef = useRef(null)

  const ydocRef = useRef(null)
  if (!ydocRef.current) {
    ydocRef.current = new Y.Doc()
  }
  const ydoc = ydocRef.current

  const yFiles = useMemo(() => ydoc.getMap('files'), [ydoc])
  const yFileTree = useMemo(() => ydoc.getArray('fileTree'), [ydoc])
  const yMeta = useMemo(() => ydoc.getMap('metadata'), [ydoc])
  const yComments = useMemo(() => ydoc.getArray('comments'), [ydoc])
  const yWhiteboard = useMemo(() => ydoc.getArray('whiteboard'), [ydoc])

  const setFontSize = useCallback((nextSize) => {
    const clamped = Math.max(11, Math.min(24, Number(nextSize) || 15))
    setFontSizeState(clamped)
    localStorage.setItem('collabos-font-size', String(clamped))
  }, [])

  // Pre-check room password before connecting Yjs so protected files never leak
  useEffect(() => {
    let cancelled = false
    const checkAccess = async () => {
      try {
        const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}`, {
          credentials: 'include',
        })
        if (res.status === 404) {
          if (!cancelled) {
            setPasswordRequired(false)
            setAuthReady(false)
            setRoomError('Room not found. Enter the Room ID or invite link from your host (not the room password).')
          }
          return
        }
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          if (!cancelled) {
            setPasswordRequired(false)
            setAuthReady(false)
            setRoomError(data.error || 'Unable to access room right now.')
          }
          return
        }
        if (!cancelled) {
          if (data.mode) {
            setRoomModeState(data.mode)
            setModeConfig(ROOM_MODES[data.mode] || ROOM_MODES.pairing)
          }
          if (data.hasPassword) {
            // Try verifying stored password or session cookie
            const vRes = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/verify-password`, {
              method: 'POST',
              credentials: 'include',
              headers: authHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({ password: roomPassword || undefined }),
            })
            if (vRes.ok) {
              setPasswordRequired(false)
              setAuthReady(true)
            } else {
              setPasswordRequired(true)
              setAuthReady(false)
            }
          } else {
            setPasswordRequired(false)
            setAuthReady(true)
          }
        }
      } catch {
        if (!cancelled) setAuthReady(true)
      }
    }
    checkAccess()
    return () => { cancelled = true }
  }, [roomId, roomPassword, initialModeFromUrl])

  const submitPassword = useCallback(async (pw) => {
    setPasswordError('')
    try {
      const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/verify-password`, {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ password: pw }),
      })
      const data = await res.json()
      if (!res.ok || !data.valid) {
        setPasswordError(data.error || 'Incorrect password')
        return false
      }
      sessionStorage.setItem(`collabos-pw-${roomId}`, pw)
      setRoomPassword(pw)
      setPasswordRequired(false)
      setAuthReady(true)
      return true
    } catch {
      setPasswordError('Could not verify password')
      return false
    }
  }, [roomId])

  // ── Connect Yjs provider + main socket once authorized ──
  useEffect(() => {
    if (!authReady) return
    let cancelled = false

    const newProvider = new SocketIOProvider(
      BACKEND_URL,
      roomId,
      ydoc,
      {
        autoConnect: false,
        withCredentials: true,
        auth: {
          roomId,
          username: userName,
          password: roomPassword || undefined,
        },
      }
    )

    newProvider.on('sync', (synced) => {
      dispatch({ type: ACTIONS.SET_CONNECTED, payload: !!synced })
    })

    newProvider.awareness.setLocalStateField('user', {
      username: userName,
      color: getUserColor(userName),
      currentFileId: null,
      status: 'idle',
      lastActivity: Date.now(),
      viewport: null,
      handRaised: false,
    })

    const updateAwarenessUsers = () => {
      const states = Array.from(newProvider.awareness.getStates().entries())
      const awarenessList = states
        .map(([clientId, s]) => ({ ...s.user, clientId }))
        .filter(u => u?.username && !u.isEmbed)
      dispatch({ type: ACTIONS.SET_USERS, payload: awarenessList })
    }
    updateAwarenessUsers()
    newProvider.awareness.on('change', updateAwarenessUsers)

    const handleBeforeUnload = () => {
      newProvider.awareness.setLocalStateField('user', null)
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    window.__AWARENESS__ = newProvider.awareness
    setProvider(newProvider)

    const sock = socketIOClient(BACKEND_URL, {
      transports: ['websocket'],
      autoConnect: false,
      withCredentials: true,
      reconnection: true,
      reconnectionAttempts: 15,
      reconnectionDelay: 1000,
    })

    const applyInitialMode = () => {}

    let guestTokenMem = ''
    const initAndConnect = async () => {
      if (!isAuthenticated) {
        try {
          const gRes = await fetch(`${BACKEND_URL}/api/auth/guest`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: userName }),
          })
          const gData = await gRes.json().catch(() => ({}))
          if (!gRes.ok) {
            if (!cancelled) {
              setRoomError(gData.error || 'Authentication required for this username')
            }
            return
          }
          guestTokenMem = gData.guestToken || ''
        } catch {
          if (!cancelled) {
            setRoomError('Unable to reach server for session authentication')
          }
          return
        }
      }
      if (!cancelled) {
        sock.connect()
      }
    }

    sock.on('connect', () => {
      sock.emit('join-room', {
        roomId,
        username: userName,
        password: roomPassword || undefined,
        color: getUserColor(userName),
        clientId: newProvider.awareness.clientID,
        initialMode: initialModeFromUrl || undefined,
        guestToken: guestTokenMem || undefined,
      })
    })

    sock.on('password-required', () => {
      setPasswordRequired(true)
      setAuthReady(false)
    })

    sock.on('password-invalid', ({ message }) => {
      setPasswordError(message || 'Incorrect password')
      setPasswordRequired(true)
      setAuthReady(false)
    })

    sock.on('auth-required', ({ message }) => {
      setRoomError(message || 'Authentication required for this session')
    })

    sock.on('room-error', ({ message }) => {
      setRoomError(message)
      window.dispatchEvent(new CustomEvent('toast', { detail: { message, type: 'error' } }))
    })

    sock.on('session-replaced', ({ reason, message }) => {
      if (reason === 'replaced-by-newer-connection') {
        sock.io.opts.reconnection = false
        try { newProvider.disconnect() } catch { /* ignore disconnect cleanup */ }
        try { sock.disconnect() } catch { /* ignore disconnect cleanup */ }
      }
      setRoomError(message || 'This room is open in another tab')
    })

    sock.on('kicked', ({ message }) => {
      setKickedMessage(message || 'You have been removed from the room')
    })

    sock.on('server-restarting', ({ message }) => {
      window.dispatchEvent(new CustomEvent('toast', {
        detail: { message: message || 'Server restarting, reconnecting...', type: 'info' },
      }))
    })

    sock.on('room-deleted', ({ message }) => {
      setRoomDeletedMessage(message || 'Room has been deleted by the host')
    })

    sock.on('host-assigned', (data) => {
      setIsHost(!!data.isHost)
      if (data.isHost) applyInitialMode()
    })

    sock.on('room-joined', (data) => {
      setIsHost(!!data.isHost)
      if (data.userRole) setUserRole(data.userRole)
      setServerReadOnly(!!data.readOnly)
      setHasWriteAccess(!!data.hasWriteAccess)
      if (data.guestToken) {
        guestTokenMem = data.guestToken
      }
      if (data.userId || data.username) {
        const curUser = newProvider.awareness.getLocalState()?.user || {}
        newProvider.awareness.setLocalStateField('user', {
          ...curUser,
          username: data.username || userName,
          userId: data.userId,
        })
      }
      if (data.mode && ROOM_MODES[data.mode]) {
        setRoomModeState(data.mode)
        setModeConfig(ROOM_MODES[data.mode])
      }
      setPublicEmbedState(!!data.publicEmbedEnabled)
      setRequireLoginState(!!data.requireLogin)
      setKeepRecordsState(!!data.keepRecords)
      setAiEnabled(data.aiEnabled !== false)
      setAiHintsOnly(!!data.aiHintsOnly)
      setAiLearnEnabled(data.aiLearnEnabled !== false)
      setAiCodeIndexEnabled(!!data.aiCodeIndexEnabled)
      setExcludedCodeFiles(Array.isArray(data.excludedCodeFiles) ? data.excludedCodeFiles : [])
      if (data.users) setServerUsers(data.users)
      if (data.spotlightClientId && !data.isHost && newProvider.awareness.clientID !== data.spotlightClientId) {
        dispatch({ type: ACTIONS.SET_FOLLOWING, payload: data.spotlightClientId })
      }
      if (data.isHost) applyInitialMode(data.mode)

      // Connect Yjs ONLY after main socket confirms an active joined session
      if (newProvider.socket) {
        newProvider.socket.auth = {
          roomId,
          username: data.username || userName,
          password: roomPassword || undefined,
          ...(guestTokenMem ? { guestToken: guestTokenMem } : {}),
        }
      }
      newProvider.connect()
      sock.emit('chat:history', { roomId })
    })

    sock.on('chat:history', ({ messages }) => {
      setChatMessages(Array.isArray(messages) ? messages : [])
    })

    sock.on('chat:message', (msg) => {
      if (!msg) return
      setChatMessages((prev) => {
        if (msg.id && prev.some((m) => m.id === msg.id)) return prev
        return [...prev, msg]
      })
      if (!isChatOpenRef.current) {
        setUnreadChatCount((c) => c + 1)
      }
    })

    sock.on('chat:error', ({ message }) => {
      window.dispatchEvent(new CustomEvent('toast', {
        detail: { message: message || 'Unable to send chat message', type: 'error' },
      }))
    })

    sock.on('room:focus-panel', ({ panel }) => {
      if (panel) setFocusedPanel(panel)
    })

    sock.on('room:mode-changed', ({ mode }) => {
      if (mode && ROOM_MODES[mode]) {
        setRoomModeState(mode)
        setModeConfig(ROOM_MODES[mode])
      }
    })

    sock.on('room:embed-changed', ({ enabled }) => {
      setPublicEmbedState(!!enabled)
    })

    sock.on('room:require-login-changed', ({ enabled }) => {
      setRequireLoginState(!!enabled)
    })

    sock.on('room:keep-records-changed', ({ keepRecords: nextKeep }) => {
      setKeepRecordsState(!!nextKeep)
    })

    sock.on('ai:policy-changed', ({ enabled, hintsOnly }) => {
      setAiEnabled(!!enabled)
      setAiHintsOnly(!!hintsOnly)
    })

    sock.on('kb:learn-changed', ({ enabled }) => {
      setAiLearnEnabled(!!enabled)
    })

    sock.on('kb:code-index-changed', ({ enabled }) => {
      setAiCodeIndexEnabled(!!enabled)
    })

    sock.on('kb:file-excluded-changed', ({ excludedCodeFiles: list }) => {
      if (Array.isArray(list)) setExcludedCodeFiles(list)
    })

    sock.on('users-updated', ({ users: srvUsers }) => {
      if (srvUsers) {
        setServerUsers(srvUsers)
        const me = srvUsers.find(u => u.socketId === sock.id)
        if (me) {
          setIsHost(!!me.isHost)
          setServerReadOnly(!!me.readOnly)
          setHasWriteAccess(!!me.hasWriteAccess)
        }
      }
    })

    sock.on('readonly-changed', ({ readOnly }) => {
      setServerReadOnly(!!readOnly)
      window.dispatchEvent(new CustomEvent('toast', {
        detail: { message: readOnly ? 'You are now in read-only mode' : 'Write access restored', type: readOnly ? 'info' : 'success' }
      }))
    })

    sock.on('write-access-changed', ({ hasWriteAccess: granted }) => {
      setHasWriteAccess(!!granted)
      window.dispatchEvent(new CustomEvent('toast', {
        detail: { message: granted ? 'Host granted you write access' : 'Host revoked your write access', type: granted ? 'success' : 'info' }
      }))
    })

    sock.on('force-spotlight', ({ clientId }) => {
      if (newProvider.awareness.clientID !== clientId) {
        dispatch({ type: ACTIONS.SET_FOLLOWING, payload: clientId })
      }
    })

    sock.on('exam:state', (exData) => {
      if (exData?.exam?.status) setExamStatus(exData.exam.status)
    })

    sock.on('exam:ended', () => {
      setExamStatus('ended')
    })

    setMainSocket(sock)
    initAndConnect()

    return () => {
      cancelled = true
      newProvider.awareness.off('change', updateAwarenessUsers)
      newProvider.disconnect()
      window.removeEventListener('beforeunload', handleBeforeUnload)
      if (window.__AWARENESS__ === newProvider.awareness) {
        delete window.__AWARENESS__
      }
      sock.disconnect()
    }
  }, [authReady, roomId, userName, isAuthenticated, ydoc, roomPassword, initialModeFromUrl])

  // Merge awareness users with server authoritative roles by clientId / userId (never collide duplicate names)
  const mergedUsers = useMemo(() => {
    return state.users.map(u => {
      const srv = serverUsers.find(s =>
        (s.clientId != null && u.clientId != null && Number(s.clientId) === Number(u.clientId)) ||
        (s.userId && u.userId && s.userId === u.userId)
      ) || serverUsers.find(s => s.clientId == null && !s.userId && s.username === u.username)
      return {
        ...u,
        userId: srv?.userId || u.userId,
        socketId: srv?.socketId || u.socketId,
        userRole: srv?.userRole || u.userRole || 'guest',
        isHost: srv ? !!srv.isHost : false,
        readOnly: srv ? !!srv.readOnly : false,
        hasWriteAccess: srv ? !!srv.hasWriteAccess : false,
      }
    })
  }, [state.users, serverUsers])

  const isReadOnly = useMemo(() => {
    if (isHost) return false
    if (serverReadOnly) return true
    if (modeConfig.defaultWriteAccess === false && !hasWriteAccess) return true
    if (roomMode === 'exam' && examStatus === 'ended') return true
    return false
  }, [isHost, serverReadOnly, modeConfig.defaultWriteAccess, hasWriteAccess, roomMode, examStatus])

  // Idle/Away logic
  useEffect(() => {
    const interval = setInterval(() => {
      if (!provider) return
      const lState = provider.awareness.getLocalState()
      if (!lState || !lState.user) return

      const now = Date.now()
      const isHidden = document.hidden
      const timeSinceActivity = now - lState.user.lastActivity

      let newStatus = lState.user.status
      if (timeSinceActivity > 120000 || (isHidden && timeSinceActivity > 30000)) {
        newStatus = 'away'
      } else if (newStatus === 'away' && !isHidden) {
        newStatus = 'idle'
      }

      if (newStatus !== lState.user.status) {
        if (newStatus === 'away') {
          const snapshot = new Map()
          yFiles.forEach((yText, id) => snapshot.set(id, yText.toString()))
          awaySnapshotRef.current = { timestamp: now, files: snapshot }
        } else if (lState.user.status === 'away') {
          if (awaySnapshotRef.current) {
            const timeAway = now - awaySnapshotRef.current.timestamp
            if (timeAway > 60000) {
              const summary = []
              yFiles.forEach((yText, id) => {
                const oldText = awaySnapshotRef.current.files.get(id) || ''
                const newText = yText.toString()
                if (oldText !== newText) {
                  const deltaLines = newText.split('\n').length - oldText.split('\n').length
                  const delta = yText.toDelta()
                  const authors = new Set()
                  delta.forEach(op => {
                    if (op.attributes?.time > awaySnapshotRef.current.timestamp && op.attributes?.author && op.attributes.author !== userName) {
                      authors.add(op.attributes.author)
                    }
                  })
                  if (authors.size > 0 || oldText !== newText) {
                    const fileMeta = yFileTree.toArray().find(f => f.id === id)
                    summary.push({
                      fileId: id,
                      name: fileMeta?.name || 'Unknown',
                      deltaLines,
                      authors: Array.from(authors),
                      originalText: oldText,
                      modifiedText: newText,
                      language: fileMeta?.language || 'plaintext',
                    })
                  }
                }
              })
              if (summary.length > 0) {
                setAwaySummary({ timeAway, files: summary })
              }
            }
            awaySnapshotRef.current = null
          }
        }

        provider.awareness.setLocalStateField('user', {
          ...lState.user,
          status: newStatus,
        })
      }
    }, 5000)
    return () => clearInterval(interval)
  }, [provider, yFiles, yFileTree, userName])

  // Sync yMeta only for forkedFrom (roomMode and publicEmbedEnabled live strictly on server)
  useEffect(() => {
    const updateMeta = () => {
      setForkedFrom(yMeta.get('forkedFrom') || null)
    }
    updateMeta()
    yMeta.observe(updateMeta)
    return () => yMeta.unobserve(updateMeta)
  }, [yMeta])

  // Sync inline comments from Yjs
  useEffect(() => {
    const updateComments = () => setComments(yComments.toArray())
    updateComments()
    yComments.observe(updateComments)
    return () => yComments.unobserve(updateComments)
  }, [yComments])

  // Auto-broadcast in Teaching mode
  useEffect(() => {
    if (isHost && modeConfig.autoBroadcast && mainSocket && provider?.awareness?.clientID) {
      mainSocket.emit('host:force-spotlight', { clientId: provider.awareness.clientID })
    }
  }, [isHost, modeConfig.autoBroadcast, mainSocket, provider])

  // ── Sync file tree from Yjs -> React state ──
  useEffect(() => {
    const syncFileTree = () => {
      const files = yFileTree.toArray()
      dispatch({ type: ACTIONS.SET_FILES, payload: files })

      if (files.length > 0 && !state.activeFileId) {
        const firstFile = files.find(f => f.type === 'file')
        if (firstFile) {
          dispatch({ type: ACTIONS.OPEN_TAB, payload: { fileId: firstFile.id } })
        }
      }
    }

    syncFileTree()
    yFileTree.observe(syncFileTree)
    return () => yFileTree.unobserve(syncFileTree)
  }, [yFileTree, state.activeFileId])

  // ── Follow user file sync ──
  useEffect(() => {
    if (!state.followingId || !provider) return

    const handleAwarenessChange = () => {
      const followedState = provider.awareness.getStates().get(state.followingId)
      if (!followedState || !followedState.user) return

      if (followedState.user.currentFileId && followedState.user.currentFileId !== state.activeFileId) {
        dispatch({ type: ACTIONS.OPEN_TAB, payload: { fileId: followedState.user.currentFileId } })
      }
    }

    provider.awareness.on('change', handleAwarenessChange)
    handleAwarenessChange()

    return () => provider.awareness.off('change', handleAwarenessChange)
  }, [state.followingId, provider, state.activeFileId])

  // ── File operations ──
  const createFile = useCallback((name, parentId = null, initialContent = '') => {
    if (isReadOnly) return null
    const fileId = generateId()
    const language = detectLanguage(name)
    ydoc.transact(() => {
      // Nested Y.Text must be created with `new Y.Text()`, NOT `ydoc.getText(...)`
      const yText = new Y.Text(initialContent)
      yFiles.set(fileId, yText)
      yFileTree.push([{
        id: fileId,
        name,
        type: 'file',
        parentId,
        language,
      }])
    })
    dispatch({ type: ACTIONS.OPEN_TAB, payload: { fileId } })
    return fileId
  }, [ydoc, yFiles, yFileTree, isReadOnly])

  const createFolder = useCallback((name, parentId = null) => {
    if (isReadOnly) return null
    const folderId = generateId()
    yFileTree.push([{
      id: folderId,
      name,
      type: 'folder',
      parentId,
    }])
    return folderId
  }, [yFileTree, isReadOnly])

  const deleteFile = useCallback((fileId) => {
    if (isReadOnly) return
    const files = yFileTree.toArray()
    const target = files.find(f => f.id === fileId)
    if (!target) return

    // Collect target + all recursive descendants
    const idsToDelete = new Set([fileId])
    if (target.type === 'folder') {
      let added = true
      while (added) {
        added = false
        for (const item of files) {
          if (item.parentId && idsToDelete.has(item.parentId) && !idsToDelete.has(item.id)) {
            idsToDelete.add(item.id)
            added = true
          }
        }
      }
    }

    ydoc.transact(() => {
      // Delete backwards by index so indices stay valid
      const current = yFileTree.toArray()
      for (let i = current.length - 1; i >= 0; i--) {
        if (idsToDelete.has(current[i].id)) {
          yFileTree.delete(i, 1)
          if (current[i].type === 'file') {
            yFiles.delete(current[i].id)
          }
        }
      }
    })

    idsToDelete.forEach(id => {
      dispatch({ type: ACTIONS.CLOSE_TAB, payload: { fileId: id } })
    })
  }, [ydoc, yFiles, yFileTree, isReadOnly])

  const renameFile = useCallback((fileId, newName) => {
    if (isReadOnly) return
    const files = yFileTree.toArray()
    const idx = files.findIndex(f => f.id === fileId)
    if (idx === -1) return

    const file = { ...files[idx], name: newName }
    if (file.type === 'file') {
      file.language = detectLanguage(newName)
    }

    ydoc.transact(() => {
      yFileTree.delete(idx, 1)
      yFileTree.insert(idx, [file])
    })
  }, [ydoc, yFileTree, isReadOnly])

  const setFileLanguage = useCallback((fileId, language) => {
    if (isReadOnly) return
    const files = yFileTree.toArray()
    const idx = files.findIndex(f => f.id === fileId)
    if (idx === -1) return
    const updated = { ...files[idx], language }
    ydoc.transact(() => {
      yFileTree.delete(idx, 1)
      yFileTree.insert(idx, [updated])
    })
  }, [ydoc, yFileTree, isReadOnly])

  const getFileContent = useCallback((fileId) => {
    let yText = yFiles.get(fileId)
    if (yText) return yText
    // Legacy fallback if a room created root-level text previously
    const fallback = ydoc.getText(`file-${fileId}`)
    return fallback
  }, [yFiles, ydoc])

  const markTabSyncing = useCallback((fileId) => {
    setUnsyncedTabs(prev => {
      const next = new Set(prev)
      next.add(fileId)
      return next
    })
    setTimeout(() => {
      setUnsyncedTabs(prev => {
        const next = new Set(prev)
        next.delete(fileId)
        return next
      })
    }, 500)
  }, [])

  const openTab = useCallback((fileId) => {
    dispatch({ type: ACTIONS.OPEN_TAB, payload: { fileId } })
    if (provider) {
      const lState = provider.awareness.getLocalState()
      provider.awareness.setLocalStateField('user', {
        ...(lState?.user || { username: userName, color: getUserColor(userName) }),
        currentFileId: fileId,
        lastActivity: Date.now(),
        status: lState?.user?.status === 'away' ? 'idle' : (lState?.user?.status || 'idle'),
      })
    }
  }, [provider, userName])

  const closeTab = useCallback((fileId) => {
    dispatch({ type: ACTIONS.CLOSE_TAB, payload: { fileId } })
  }, [])

  const setActiveFile = useCallback((fileId) => {
    dispatch({ type: ACTIONS.SET_ACTIVE_FILE, payload: fileId })
    if (provider) {
      const lState = provider.awareness.getLocalState()
      provider.awareness.setLocalStateField('user', {
        ...(lState?.user || { username: userName, color: getUserColor(userName) }),
        currentFileId: fileId,
        lastActivity: Date.now(),
        status: lState?.user?.status === 'away' ? 'idle' : (lState?.user?.status || 'idle'),
      })
    }
  }, [provider, userName])

  const toggleHand = useCallback(() => {
    if (provider) {
      const lState = provider.awareness.getLocalState()
      provider.awareness.setLocalStateField('user', {
        ...(lState?.user || { username: userName, color: getUserColor(userName) }),
        handRaised: !lState?.user?.handRaised,
        lastActivity: Date.now(),
      })
    }
  }, [provider, userName])

  // ── Inline Comments operations (synced via yComments) ──
  const addComment = useCallback(({ fileId, fileName, lineNumber, text }) => {
    if (isReadOnly || !text?.trim()) return
    const comment = {
      id: generateId(),
      fileId,
      fileName,
      lineNumber: Number(lineNumber) || 1,
      author: userName,
      color: getUserColor(userName),
      text: text.trim(),
      resolved: false,
      createdAt: new Date().toISOString(),
      replies: [],
    }
    yComments.push([comment])
  }, [yComments, userName, isReadOnly])

  const replyComment = useCallback((commentId, text) => {
    if (isReadOnly || !text?.trim()) return
    const list = yComments.toArray()
    const idx = list.findIndex(c => c.id === commentId)
    if (idx === -1) return
    const item = {
      ...list[idx],
      replies: [
        ...(list[idx].replies || []),
        {
          id: generateId(),
          author: userName,
          color: getUserColor(userName),
          text: text.trim(),
          createdAt: new Date().toISOString(),
        },
      ],
    }
    ydoc.transact(() => {
      yComments.delete(idx, 1)
      yComments.insert(idx, [item])
    })
  }, [yComments, ydoc, userName, isReadOnly])

  const toggleResolveComment = useCallback((commentId) => {
    if (isReadOnly) return
    const list = yComments.toArray()
    const idx = list.findIndex(c => c.id === commentId)
    if (idx === -1) return
    const item = { ...list[idx], resolved: !list[idx].resolved }
    ydoc.transact(() => {
      yComments.delete(idx, 1)
      yComments.insert(idx, [item])
    })
  }, [yComments, ydoc, isReadOnly])

  const deleteComment = useCallback((commentId) => {
    if (isReadOnly) return
    const list = yComments.toArray()
    const idx = list.findIndex(c => c.id === commentId)
    if (idx === -1) return
    yComments.delete(idx, 1)
  }, [yComments, isReadOnly])

  // ── Host controls (server-authoritative) ──
  const setRoomMode = useCallback((mode) => {
    if (!isHost || !mainSocket) return
    mainSocket.emit('host:set-mode', { mode })
  }, [isHost, mainSocket])

  const setPublicEmbedEnabled = useCallback((enabled) => {
    if (!isHost || !mainSocket) return
    mainSocket.emit('host:set-embed', { enabled: !!enabled })
  }, [isHost, mainSocket])

  const setRequireLogin = useCallback((enabled) => {
    if (!isHost || !mainSocket) return
    mainSocket.emit('host:set-require-login', { enabled: !!enabled })
  }, [isHost, mainSocket])

  const setKeepRecords = useCallback((enabled) => {
    if (!isHost || !mainSocket) return
    mainSocket.emit('host:set-keep-records', { keepRecords: !!enabled })
  }, [isHost, mainSocket])

  const setAiPolicy = useCallback((enabled, hintsOnly) => {
    if (!isHost || !mainSocket) return
    mainSocket.emit('ai:set-policy', { enabled: !!enabled, hintsOnly: !!hintsOnly })
  }, [isHost, mainSocket])

  const setKbLearnEnabled = useCallback((enabled) => {
    if (!isHost || !mainSocket) return
    mainSocket.emit('kb:set-learn', { enabled: !!enabled })
  }, [isHost, mainSocket])

  const setKbCodeIndexEnabled = useCallback((enabled) => {
    if (!isHost || !mainSocket) return
    mainSocket.emit('kb:set-code-index', { enabled: !!enabled })
  }, [isHost, mainSocket])

  const setKbFileExcluded = useCallback((fileId, excluded) => {
    if (!isHost || !mainSocket || !fileId) return
    mainSocket.emit('kb:set-file-excluded', { fileId: String(fileId), excluded: !!excluded })
  }, [isHost, mainSocket])

  const kickUser = useCallback((targetSocketId) => {
    if (!isHost || !mainSocket || !targetSocketId) return
    mainSocket.emit('host:kick', { targetSocketId })
  }, [isHost, mainSocket])

  const toggleUserReadOnly = useCallback((targetSocketId, readOnly) => {
    if (!isHost || !mainSocket || !targetSocketId) return
    mainSocket.emit('host:set-readonly', { targetSocketId, readOnly })
  }, [isHost, mainSocket])

  const grantWriteAccess = useCallback((targetSocketId, grant) => {
    if (!isHost || !mainSocket || !targetSocketId) return
    mainSocket.emit('host:grant-write', { targetSocketId, grant })
  }, [isHost, mainSocket])

  const transferHost = useCallback((targetSocketId) => {
    if (!isHost || !mainSocket || !targetSocketId) return
    mainSocket.emit('host:transfer', { targetSocketId })
  }, [isHost, mainSocket])

  const sendChatMessage = useCallback((text) => {
    const clean = String(text || '').trim()
    if (!clean) return false
    if (!mainSocket || !mainSocket.connected) {
      window.dispatchEvent(new CustomEvent('toast', {
        detail: { message: 'Chat is reconnecting to server. Please try again in a moment.', type: 'error' },
      }))
      return false
    }
    mainSocket.emit('chat:send', { message: clean })
    return true
  }, [mainSocket])

  const refreshChatHistory = useCallback(() => {
    if (mainSocket && mainSocket.connected && roomId) {
      mainSocket.emit('chat:history', { roomId })
    }
  }, [mainSocket, roomId])

  const setChatPanelOpen = useCallback((open) => {
    isChatOpenRef.current = !!open
    if (open) setUnreadChatCount(0)
  }, [])

  const focusRoomPanel = useCallback((panel) => {
    if (!isHost || !mainSocket || !mainSocket.connected) return
    mainSocket.emit('host:focus-panel', { panel })
  }, [isHost, mainSocket])

  const clearFocusedPanel = useCallback(() => {
    setFocusedPanel(null)
  }, [])

  const value = useMemo(() => ({
    ...state,
    users: mergedUsers,
    provider,
    mainSocket,
    ydoc,
    yFiles,
    yFileTree,
    yMeta,
    yComments,
    yWhiteboard,
    comments,
    chatMessages,
    unreadChatCount,
    sendChatMessage,
    refreshChatHistory,
    setChatPanelOpen,
    focusedPanel,
    focusRoomPanel,
    clearFocusedPanel,
    roomId,
    userName,
    sessionToken,
    isHost,
    userRole,
    isReadOnly,
    serverReadOnly,
    hasWriteAccess,
    roomMode,
    modeConfig,
    publicEmbedEnabled,
    requireLogin,
    aiEnabled,
    aiHintsOnly,
    aiLearnEnabled,
    aiCodeIndexEnabled,
    excludedCodeFiles,
    forkedFrom,
    awaySummary,
    unsyncedTabs,
    fontSize,
    setFontSize,
    passwordRequired,
    passwordError,
    submitPassword,
    roomError,
    kickedMessage,
    roomDeletedMessage,
    examStatus,
    executionAvailable,
    setRoomMode,
    setPublicEmbedEnabled,
    setRequireLogin,
    keepRecords,
    setKeepRecords,
    setAiPolicy,
    setKbLearnEnabled,
    setKbCodeIndexEnabled,
    setKbFileExcluded,
    kickUser,
    toggleUserReadOnly,
    grantWriteAccess,
    transferHost,
    setFollowingId: (id) => dispatch({ type: ACTIONS.SET_FOLLOWING, payload: id }),
    createFile,
    createFolder,
    deleteFile,
    renameFile,
    setFileLanguage,
    getFileContent,
    markTabSyncing,
    openTab,
    closeTab,
    setActiveFile,
    toggleHand,
    setAwaySummary,
    addComment,
    replyComment,
    toggleResolveComment,
    deleteComment,
  }), [
    state, mergedUsers, provider, mainSocket, ydoc, yFiles, yFileTree, yMeta, yComments, yWhiteboard, comments,
    chatMessages, unreadChatCount, sendChatMessage, refreshChatHistory, setChatPanelOpen, focusedPanel, focusRoomPanel, clearFocusedPanel,
    roomId, userName, sessionToken, isHost, userRole, isReadOnly, serverReadOnly, hasWriteAccess,
    roomMode, modeConfig, publicEmbedEnabled, requireLogin, keepRecords, aiEnabled, aiHintsOnly, aiLearnEnabled, aiCodeIndexEnabled, excludedCodeFiles, forkedFrom, awaySummary, unsyncedTabs, fontSize, setFontSize,
    passwordRequired, passwordError, submitPassword, roomError, kickedMessage, roomDeletedMessage, examStatus, executionAvailable,
    setRoomMode, setPublicEmbedEnabled, setRequireLogin, setKeepRecords, setAiPolicy, setKbLearnEnabled, setKbCodeIndexEnabled, setKbFileExcluded, kickUser, toggleUserReadOnly, grantWriteAccess, transferHost,
    createFile, createFolder, deleteFile, renameFile, setFileLanguage, getFileContent, markTabSyncing,
    openTab, closeTab, setActiveFile, toggleHand, addComment, replyComment, toggleResolveComment, deleteComment,
  ])

  return (
    <RoomContext.Provider value={value}>
      {children}
    </RoomContext.Provider>
  )
}

export function useRoom() {
  const ctx = useContext(RoomContext)
  if (!ctx) throw new Error('useRoom must be used within RoomProvider')
  return ctx
}

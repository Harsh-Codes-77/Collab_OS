import { createContext, useContext, useReducer, useMemo, useCallback, useEffect, useState, useRef } from 'react'
import * as Y from 'yjs'
import { SocketIOProvider } from 'y-socket.io'
import { io as socketIOClient } from 'socket.io-client'
import { generateId, detectLanguage, getUserColor } from '../utils/helpers'

const RoomContext = createContext(null)

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000'

// Default file when creating a new room
const DEFAULT_FILE = {
  name: 'main.js',
  language: 'javascript',
  type: 'file',
}

export const ROOM_MODES = {
  pairing: {
    name: 'Pairing',
    defaultWriteAccess: true,
    showNotes: false,
    pasteBlocking: false,
    autoBroadcast: false,
  },
  teaching: {
    name: 'Teaching',
    defaultWriteAccess: false,
    showNotes: false,
    pasteBlocking: false,
    autoBroadcast: true,
  },
  interview: {
    name: 'Interview',
    defaultWriteAccess: true,
    showNotes: true,
    pasteBlocking: true,
    autoBroadcast: false,
  }
}

// ── Actions ──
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
  files: [], // Array of { id, name, type, parentId, language }
  users: [],
  connected: false,
  followingId: null,
}

export function RoomProvider({ roomId, userName, children }) {
  const [state, dispatch] = useReducer(reducer, initialState)
  const [provider, setProvider] = useState(null)
  
  const [isHost, setIsHost] = useState(false)
  const [roomMode, setRoomMode] = useState('pairing')
  const [modeConfig, setModeConfig] = useState(ROOM_MODES.pairing)
  const [publicEmbedEnabled, setPublicEmbedEnabled] = useState(false)
  const [awaySummary, setAwaySummary] = useState(null)
  
  const awaySnapshotRef = useRef(null)

  // Main-namespace socket for custom events (chat, execute, checkpoints, etc.)
  // This is SEPARATE from the y-socket.io provider's socket, which lives on /yjs|{roomId}
  const [mainSocket, setMainSocket] = useState(null)

  // Stable Yjs doc
  const ydocRef = useRef(null)
  if (!ydocRef.current) {
    ydocRef.current = new Y.Doc()
  }
  const ydoc = ydocRef.current

  // Yjs shared types
  const yFiles = useMemo(() => ydoc.getMap('files'), [ydoc])       // fileId -> Y.Text
  const yFileTree = useMemo(() => ydoc.getArray('fileTree'), [ydoc]) // array of file metadata
  const yMeta = useMemo(() => ydoc.getMap('metadata'), [ydoc])
  const yComments = useMemo(() => ydoc.getArray('comments'), [ydoc])

  // ── Connect Yjs provider + main socket ──
  useEffect(() => {
    // 1. Yjs CRDT provider (connects on /yjs|{roomId} namespace)
    const newProvider = new SocketIOProvider(
      BACKEND_URL,
      roomId,
      ydoc,
      { autoConnect: true }
    )

    newProvider.on('sync', (synced) => {
      if (synced) {
        dispatch({ type: ACTIONS.SET_CONNECTED, payload: true })
      }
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

    const updatePresence = (updates) => {
      const state = newProvider.awareness.getLocalState()
      newProvider.awareness.setLocalStateField('user', { ...state?.user, ...updates })
    }

    // Track users
    const updateUsers = () => {
      const states = Array.from(newProvider.awareness.getStates().entries())
      const userList = states
        .map(([clientId, state]) => ({ ...state.user, clientId }))
        .filter(u => u?.username)
      dispatch({ type: ACTIONS.SET_USERS, payload: userList })
    }
    updateUsers()
    newProvider.awareness.on('change', updateUsers)

    const handleBeforeUnload = () => {
      newProvider.awareness.setLocalStateField('user', null)
    }
    window.addEventListener('beforeunload', handleBeforeUnload)

    // Make awareness available to the window for debugging
    window.__AWARENESS__ = newProvider.awareness

    setProvider(newProvider)

    // 2. Main-namespace socket for custom features (chat, execution, checkpoints, host controls)
    const sock = socketIOClient(BACKEND_URL, {
      transports: ['websocket'],
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
    })

    sock.on('connect', () => {
      sock.emit('join-room', {
        roomId,
        username: userName,
        color: getUserColor(userName),
      })
    })

    const applyInitialMode = () => {
      const urlParams = new URLSearchParams(window.location.search)
      const initialMode = urlParams.get('mode') || 'pairing'
      if (!yMeta.get('roomMode')) {
        yMeta.set('roomMode', initialMode)
      }
    }

    sock.on('host-assigned', (data) => {
      setIsHost(data.isHost)
      if (data.isHost) applyInitialMode()
    })

    sock.on('room-joined', (data) => {
      setIsHost(data.isHost)
      if (data.isHost) applyInitialMode()
    })

    sock.on('force-spotlight', ({ clientId }) => {
      dispatch({ type: ACTIONS.SET_FOLLOWING, payload: clientId })
    })

    setMainSocket(sock)

    return () => {
      newProvider.awareness.off('change', updateUsers)
      newProvider.disconnect()
      window.removeEventListener('beforeunload', handleBeforeUnload)
      if (window.__AWARENESS__ === newProvider.awareness) {
        delete window.__AWARENESS__
      }
      sock.disconnect()
    }
  }, [roomId, userName, ydoc])

  // Idle/Away logic
  useEffect(() => {
    const interval = setInterval(() => {
      if (!provider) return
      const state = provider.awareness.getLocalState()
      if (!state || !state.user) return

      const now = Date.now()
      const isHidden = document.hidden
      const timeSinceActivity = now - state.user.lastActivity
      
      let newStatus = state.user.status
      if (timeSinceActivity > 120000 || (isHidden && timeSinceActivity > 30000)) {
        newStatus = 'away'
      } else if (newStatus === 'away' && !isHidden) {
        newStatus = 'idle'
      }

      if (newStatus !== state.user.status) {
        // Handle transitions
        if (newStatus === 'away') {
          const snapshot = new Map()
          yFiles.forEach((yText, id) => snapshot.set(id, yText.toString()))
          awaySnapshotRef.current = { timestamp: now, files: snapshot }
        } else if (state.user.status === 'away') {
          if (awaySnapshotRef.current) {
            const timeAway = now - awaySnapshotRef.current.timestamp
            // Trigger summary if away for > 60s
            if (timeAway > 60000) {
              const summary = []
              yFiles.forEach((yText, id) => {
                const oldText = awaySnapshotRef.current.files.get(id) || ''
                const newText = yText.toString()
                if (oldText !== newText) {
                  const oldLines = oldText.split('\n').length
                  const newLines = newText.split('\n').length
                  const deltaLines = newLines - oldLines
                  
                  const delta = yText.toDelta()
                  const authors = new Set()
                  delta.forEach(op => {
                    if (op.attributes?.time > awaySnapshotRef.current.timestamp && op.attributes?.author && op.attributes.author !== userName) {
                      authors.add(op.attributes.author)
                    }
                  })
                  
                  // Only add if someone else made changes
                  if (authors.size > 0 || oldText.length !== newText.length) {
                    const fileMeta = yFileTree.toArray().find(f => f.id === id)
                    summary.push({
                      fileId: id,
                      name: fileMeta?.name || 'Unknown',
                      deltaLines,
                      authors: Array.from(authors),
                      originalText: oldText,
                      modifiedText: newText,
                      language: fileMeta?.language || 'plaintext'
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
          ...state.user,
          status: newStatus
        })
      }
    }, 5000)
    return () => clearInterval(interval)
  }, [provider, yFiles, yFileTree, userName])

  // Sync yMeta for roomMode and publicEmbedEnabled
  useEffect(() => {
    const updateMeta = () => {
      const mode = yMeta.get('roomMode') || 'pairing'
      setRoomMode(mode)
      setModeConfig(ROOM_MODES[mode] || ROOM_MODES.pairing)
      setPublicEmbedEnabled(!!yMeta.get('publicEmbedEnabled'))
    }
    updateMeta()
    yMeta.observe(updateMeta)
    return () => yMeta.unobserve(updateMeta)
  }, [yMeta])

  // Broadcast if Teaching mode automatically
  useEffect(() => {
    if (isHost && modeConfig.autoBroadcast && mainSocket) {
      if (provider && provider.awareness.clientID) {
        mainSocket.emit('host:force-spotlight', { clientId: provider.awareness.clientID })
      }
    }
  }, [isHost, modeConfig.autoBroadcast, mainSocket, provider])

  // ── Sync file tree from Yjs -> React state ──
  useEffect(() => {
    const syncFileTree = () => {
      const files = yFileTree.toArray()
      dispatch({ type: ACTIONS.SET_FILES, payload: files })

      // Auto-open first file if nothing is open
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
  const createFile = useCallback((name, parentId = null) => {
    const fileId = generateId()
    const language = detectLanguage(name)
    ydoc.transact(() => {
      // Create Y.Text inside the doc context so it's properly linked
      const yText = ydoc.getText(`file-${fileId}`)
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
  }, [ydoc, yFiles, yFileTree])

  const createFolder = useCallback((name, parentId = null) => {
    const folderId = generateId()
    yFileTree.push([{
      id: folderId,
      name,
      type: 'folder',
      parentId,
    }])
    return folderId
  }, [yFileTree])

  const deleteFile = useCallback((fileId) => {
    const files = yFileTree.toArray()
    const idx = files.findIndex(f => f.id === fileId)
    if (idx === -1) return

    const file = files[idx]
    ydoc.transact(() => {
      // Delete the file entry
      yFileTree.delete(idx, 1)
      // Delete content if it's a file
      if (file.type === 'file') {
        yFiles.delete(fileId)
      }
      // Delete children if it's a folder
      if (file.type === 'folder') {
        const children = files.filter(f => f.parentId === fileId)
        children.forEach(child => {
          const childIdx = yFileTree.toArray().findIndex(f => f.id === child.id)
          if (childIdx !== -1) {
            yFileTree.delete(childIdx, 1)
            if (child.type === 'file') yFiles.delete(child.id)
          }
        })
      }
    })

    // Close tab if open
    dispatch({ type: ACTIONS.CLOSE_TAB, payload: { fileId } })
  }, [ydoc, yFiles, yFileTree])

  const renameFile = useCallback((fileId, newName) => {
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
  }, [ydoc, yFileTree])

  const getFileContent = useCallback((fileId) => {
    // Try the yFiles map first (for files created in this session)
    let yText = yFiles.get(fileId)
    if (yText) return yText
    // Fallback: try getText with the prefixed key (for newly created files)
    yText = ydoc.getText(`file-${fileId}`)
    return yText
  }, [yFiles, ydoc])

  const openTab = useCallback((fileId) => {
    dispatch({ type: ACTIONS.OPEN_TAB, payload: { fileId } })
    // Update awareness
    if (provider) {
      const state = provider.awareness.getLocalState()
      provider.awareness.setLocalStateField('user', {
        ...(state?.user || { username: userName, color: getUserColor(userName) }),
        currentFileId: fileId,
        lastActivity: Date.now(),
        status: state?.user?.status === 'away' ? 'idle' : (state?.user?.status || 'idle')
      })
    }
  }, [provider, userName])

  const closeTab = useCallback((fileId) => {
    dispatch({ type: ACTIONS.CLOSE_TAB, payload: { fileId } })
  }, [])

  const setActiveFile = useCallback((fileId) => {
    dispatch({ type: ACTIONS.SET_ACTIVE_FILE, payload: fileId })
    if (provider) {
      const state = provider.awareness.getLocalState()
      provider.awareness.setLocalStateField('user', {
        ...(state?.user || { username: userName, color: getUserColor(userName) }),
        currentFileId: fileId,
        lastActivity: Date.now(),
        status: state?.user?.status === 'away' ? 'idle' : (state?.user?.status || 'idle')
      })
    }
  }, [provider, userName])

  const toggleHand = useCallback(() => {
    if (provider) {
      const state = provider.awareness.getLocalState()
      provider.awareness.setLocalStateField('user', {
        ...(state?.user || { username: userName, color: getUserColor(userName) }),
        handRaised: !state?.user?.handRaised,
        lastActivity: Date.now()
      })
    }
  }, [provider, userName])

  const value = useMemo(() => ({
    ...state,
    provider,
    mainSocket,
    ydoc,
    yFiles,
    yFileTree,
    yMeta,
    yComments,
    roomId,
    userName,
    isHost,
    roomMode,
    modeConfig,
    publicEmbedEnabled,
    setRoomMode: (mode) => yMeta.set('roomMode', mode),
    setPublicEmbedEnabled: (enabled) => yMeta.set('publicEmbedEnabled', enabled),
    setFollowingId: (id) => dispatch({ type: ACTIONS.SET_FOLLOWING, payload: id }),
    createFile,
    createFolder,
    deleteFile,
    renameFile,
    getFileContent,
    openTab,
    closeTab,
    setActiveFile,
    toggleHand,
    setAwaySummary,
  }), [state, provider, mainSocket, ydoc, yFiles, yFileTree, yMeta, yComments, roomId, userName,
       isHost, roomMode, modeConfig, publicEmbedEnabled,
       createFile, createFolder, deleteFile, renameFile, getFileContent,
       openTab, closeTab, setActiveFile, toggleHand, awaySummary])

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

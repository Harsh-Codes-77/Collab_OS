import { useEffect, useState, useRef } from 'react'
import { useParams } from 'react-router-dom'
import * as Y from 'yjs'
import { SocketIOProvider } from 'y-socket.io'
import * as monaco from 'monaco-editor'
import { File, Code2 } from 'lucide-react'

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000'

export default function EmbedPage() {
  const { roomId } = useParams()
  const [provider, setProvider] = useState(null)
  const [files, setFiles] = useState([])
  const [activeFileId, setActiveFileId] = useState(null)
  const [publicEmbedEnabled, setPublicEmbedEnabled] = useState(null) // null = loading
  
  const ydoc = useRef(new Y.Doc()).current
  const yMeta = useRef(ydoc.getMap('metadata')).current
  const yFileTree = useRef(ydoc.getArray('fileTree')).current
  const yFiles = useRef(ydoc.getMap('files')).current
  
  const editorContainerRef = useRef(null)
  const editorRef = useRef(null)
  const bindingRef = useRef(null)
  const [users, setUsers] = useState([])

  useEffect(() => {
    let active = true
    let newProvider = null
    let updateUsersFn = null

    const connect = async () => {
      try {
        const res = await fetch(`${BACKEND_URL}/api/rooms/${roomId}/embed`)
        if (!res.ok) {
          if (res.status === 429) throw new Error('Rate limit exceeded. Please try again later.')
          throw new Error('Failed to load embed')
        }
      } catch (err) {
        if (active) setPublicEmbedEnabled('error')
        return
      }

      if (!active) return

      // 1. Connect Yjs
      newProvider = new SocketIOProvider(
        BACKEND_URL,
        roomId,
        ydoc,
        { autoConnect: true }
      )

      // Read-only awareness
      newProvider.awareness.setLocalStateField('user', {
        username: `embed-${Math.random().toString(36).substring(2,6)}`,
        status: 'idle',
        isEmbed: true,
      })

      updateUsersFn = () => {
        const states = Array.from(newProvider.awareness.getStates().entries())
        const userList = states
          .map(([clientId, state]) => ({ ...state.user, clientId }))
          .filter(u => u?.username && !u.isEmbed)
        setUsers(userList)
      }
      newProvider.awareness.on('change', updateUsersFn)
      setProvider(newProvider)
    }

    connect()

    return () => {
      active = false
      if (newProvider) {
        if (updateUsersFn) newProvider.awareness.off('change', updateUsersFn)
        newProvider.disconnect()
      }
    }
  }, [roomId, ydoc])

  useEffect(() => {
    // 2. Sync Meta
    const updateMeta = () => {
      setPublicEmbedEnabled(!!yMeta.get('publicEmbedEnabled'))
    }
    updateMeta()
    yMeta.observe(updateMeta)
    return () => yMeta.unobserve(updateMeta)
  }, [yMeta])

  useEffect(() => {
    // 3. Sync Files
    const updateFiles = () => {
      const fileArr = yFileTree.toArray().filter(f => f.type === 'file')
      setFiles(fileArr)
      if (fileArr.length > 0) {
        setActiveFileId(prev => {
          if (!prev || !fileArr.find(f => f.id === prev)) {
            return fileArr[0].id
          }
          return prev
        })
      }
    }
    updateFiles()
    yFileTree.observe(updateFiles)
    return () => yFileTree.unobserve(updateFiles)
  }, [yFileTree])

  // Editor setup
  useEffect(() => {
    if (publicEmbedEnabled === false) return
    if (!editorContainerRef.current) return

    const editor = monaco.editor.create(editorContainerRef.current, {
      theme: 'vs-dark',
      readOnly: true,
      minimap: { enabled: false },
      fontSize: 13,
      fontFamily: 'var(--font-mono, monospace)',
      scrollBeyondLastLine: false,
      padding: { top: 12 },
      automaticLayout: true,
    })
    editorRef.current = editor

    return () => {
      editor.dispose()
      editorRef.current = null
    }
  }, [publicEmbedEnabled])

  // Bind active file
  useEffect(() => {
    if (publicEmbedEnabled === false) return
    if (!activeFileId || !editorRef.current) return

    let yText = yFiles.get(activeFileId)
    if (!yText) {
      yText = ydoc.getText(`file-${activeFileId}`)
    }

    import('y-monaco').then(({ MonacoBinding }) => {
      if (bindingRef.current) {
        bindingRef.current.destroy()
      }
      const activeFile = files.find(f => f.id === activeFileId)
      const language = activeFile?.language || 'plaintext'
      
      const model = editorRef.current.getModel()
      if (model) {
        monaco.editor.setModelLanguage(model, language)
      } else {
        const newModel = monaco.editor.createModel('', language)
        editorRef.current.setModel(newModel)
      }

      bindingRef.current = new MonacoBinding(
        yText,
        editorRef.current.getModel(),
        new Set([editorRef.current]),
        provider?.awareness
      )
    })

    return () => {
      if (bindingRef.current) {
        bindingRef.current.destroy()
        bindingRef.current = null
      }
    }
  }, [activeFileId, files, provider, yFiles, ydoc, publicEmbedEnabled])

  // Spotlight Follow (M15)
  useEffect(() => {
    if (!provider || publicEmbedEnabled === false) return
    
    // We follow whoever is broadcasting (the host in teaching mode, or anyone who is spotlighting)
    // To make it simple, we just follow the first user who has a viewport set if teaching mode?
    // M15 follow-me sets `followingId` in RoomContext. Here we automatically follow the host if teaching, 
    // or we just follow the most recently active user. But let's just keep it static read-only unless we want to fully implement M15 tracking.
    // The prompt: "(or optionally live-follow via M15)" -> "optionally" means we can skip or do it simply. 
    // Let's just track the first user's file.
    const handleAwarenessChange = () => {
      const states = Array.from(provider.awareness.getStates().entries())
      const broadcaster = states.find(([_, state]) => state.user && state.user.currentFileId && !state.user.isEmbed)
      if (broadcaster && broadcaster[1].user.currentFileId) {
        const fileId = broadcaster[1].user.currentFileId
        if (fileId !== activeFileId && files.some(f => f.id === fileId)) {
          // Un-comment to auto-follow files:
          // setActiveFileId(fileId)
        }
      }
    }
    provider.awareness.on('change', handleAwarenessChange)
    return () => provider.awareness.off('change', handleAwarenessChange)
  }, [provider, activeFileId, files, publicEmbedEnabled])

  if (publicEmbedEnabled === null) {
    return <div className="flex items-center justify-center min-h-screen bg-black text-white text-sm">Loading...</div>
  }

  if (publicEmbedEnabled === 'error') {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen text-center p-4" style={{ background: 'var(--color-bg)', color: 'var(--color-text)' }}>
        <h2 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--color-text)' }}>Embed Unavailable</h2>
        <p style={{ fontSize: '13px', color: 'var(--color-text-3)', marginTop: '8px' }}>Rate limit exceeded or server unavailable.</p>
      </div>
    )
  }

  if (publicEmbedEnabled === false) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen text-center p-4" style={{ background: 'var(--color-bg)', color: 'var(--color-text)' }}>
        <div className="w-12 h-12 flex items-center justify-center rounded-full mb-4" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
          <Code2 size={24} style={{ color: 'var(--color-text-3)' }} />
        </div>
        <h2 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--color-text)' }}>Embed Disabled</h2>
        <p style={{ fontSize: '13px', color: 'var(--color-text-3)', marginTop: '8px' }}>The host has revoked public access to this room.</p>
      </div>
    )
  }

  return (
    <div className="w-full h-screen flex flex-col overflow-hidden" style={{ background: 'var(--color-bg)', color: 'var(--color-text)' }}>
      {/* Minimal File Tab Bar */}
      <div className="flex items-center flex-nowrap overflow-x-auto shrink-0 no-scrollbar" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)', height: '40px' }}>
        {files.map(f => (
          <button
            key={f.id}
            onClick={() => setActiveFileId(f.id)}
            className="flex items-center gap-2 px-4 h-full shrink-0 border-r transition-colors"
            style={{ 
              background: activeFileId === f.id ? 'var(--color-bg)' : 'transparent',
              borderColor: 'var(--color-border)',
              color: activeFileId === f.id ? 'var(--color-text)' : 'var(--color-text-3)',
              fontSize: '12px'
            }}
          >
            <File size={12} style={{ color: activeFileId === f.id ? 'var(--color-accent)' : 'inherit' }} />
            {f.name}
          </button>
        ))}
      </div>
      
      {/* Monaco Editor */}
      <div className="flex-1 relative w-full h-full">
        <div ref={editorContainerRef} className="absolute inset-0" />
      </div>
      
      {/* Minimal Footer (branding / users) */}
      <div className="flex items-center justify-between px-3 h-7 shrink-0" style={{ background: 'var(--color-surface)', borderTop: '1px solid var(--color-border)', fontSize: '10px', color: 'var(--color-text-4)' }}>
        <div className="flex items-center gap-1.5 font-semibold">
          <Code2 size={10} style={{ color: 'var(--color-accent)' }} /> CollabOS Embed
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="status-dot status-dot--online" />
            {users.length} {users.length === 1 ? 'user' : 'users'} live
          </div>
        </div>
      </div>
    </div>
  )
}

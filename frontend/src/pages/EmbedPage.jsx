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
  const [publicEmbedEnabled, setPublicEmbedEnabled] = useState(null) // null = loading, true, false, 'error'
  const [editorReady, setEditorReady] = useState(false)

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
        const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/embed`)
        if (res.status === 403 || res.status === 404) {
          if (active) setPublicEmbedEnabled(false)
          return
        }
        if (!res.ok) {
          throw new Error('Failed to load embed')
        }
      } catch {
        if (active) setPublicEmbedEnabled('error')
        return
      }

      if (!active) return

      newProvider = new SocketIOProvider(
        BACKEND_URL,
        roomId,
        ydoc,
        {
          autoConnect: true,
          auth: { isEmbed: true, roomId },
        }
      )

      newProvider.awareness.setLocalStateField('user', {
        username: `embed-${Math.random().toString(36).substring(2, 6)}`,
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
      setPublicEmbedEnabled(true)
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
    const updateMeta = () => {
      const val = yMeta.get('publicEmbedEnabled')
      if (val === false) setPublicEmbedEnabled(false)
      else if (val === true) setPublicEmbedEnabled(true)
    }
    yMeta.observe(updateMeta)
    return () => yMeta.unobserve(updateMeta)
  }, [yMeta])

  useEffect(() => {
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

  // Editor setup once publicEmbedEnabled === true
  useEffect(() => {
    if (publicEmbedEnabled !== true) return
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
    setEditorReady(true)

    return () => {
      setEditorReady(false)
      editor.dispose()
      editorRef.current = null
    }
  }, [publicEmbedEnabled])

  // Bind active file once editor is mounted & ready
  useEffect(() => {
    if (publicEmbedEnabled !== true || !editorReady) return
    if (!activeFileId || !editorRef.current) return

    let yText = yFiles.get(activeFileId)
    if (!yText) {
      yText = ydoc.getText(`file-${activeFileId}`)
    }

    let cancelled = false
    import('y-monaco').then(({ MonacoBinding }) => {
      if (cancelled || !editorRef.current) return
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
      cancelled = true
      if (bindingRef.current) {
        bindingRef.current.destroy()
        bindingRef.current = null
      }
    }
  }, [activeFileId, files, provider, yFiles, ydoc, publicEmbedEnabled, editorReady])

  if (publicEmbedEnabled === null) {
    return <div className="flex items-center justify-center min-h-screen bg-black text-white text-sm">Loading embed...</div>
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
        <p style={{ fontSize: '13px', color: 'var(--color-text-3)', marginTop: '8px' }}>This room does not exist or public embedding is disabled by the host.</p>
      </div>
    )
  }

  return (
    <div className="w-full h-screen flex flex-col overflow-hidden" style={{ background: 'var(--color-bg)', color: 'var(--color-text)' }}>
      <div className="flex items-center flex-nowrap overflow-x-auto shrink-0 no-scrollbar" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)', height: '40px' }}>
        {files.map(f => (
          <button
            key={f.id}
            onClick={() => setActiveFileId(f.id)}
            className="flex items-center gap-2 px-4 h-full shrink-0 border-r transition-colors cursor-pointer"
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

      <div className="flex-1 relative w-full h-full">
        <div ref={editorContainerRef} className="absolute inset-0" />
      </div>

      <div className="flex items-center justify-between px-3 h-7 shrink-0" style={{ background: 'var(--color-surface)', borderTop: '1px solid var(--color-border)', fontSize: '10px', color: 'var(--color-text-4)' }}>
        <div className="flex items-center gap-1.5 font-semibold">
          <Code2 size={10} style={{ color: 'var(--color-accent)' }} /> CollabOS Embed (Read-Only)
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

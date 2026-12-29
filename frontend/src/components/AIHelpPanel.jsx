import { useState, useRef, useEffect, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { useRoom } from '../context/RoomContext'
import { useAuth } from '../context/AuthContext'
import { BACKEND_URL } from '../utils/helpers'
import { Sparkles, Send, Square, Copy, Check, AlertCircle, ShieldCheck, X, BookOpen, Trash2, Code2, Mic } from 'lucide-react'

function CodeBlock({ code, language }) {
  const [copied, setCopied] = useState(false)
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard API unavailable
    }
  }

  return (
    <div className="my-2 rounded-md overflow-hidden" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
      <div className="flex items-center justify-between px-2.5 py-1" style={{ background: 'var(--color-surface-raised)', borderBottom: '1px solid var(--color-border)' }}>
        <span className="font-mono uppercase" style={{ fontSize: '9px', color: 'var(--color-text-3)' }}>
          {language || 'code'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1 px-1.5 py-0.5 rounded cursor-pointer bg-transparent border-none hover:bg-white/10"
          style={{ fontSize: '10px', color: copied ? 'var(--color-teal)' : 'var(--color-text-4)' }}
          aria-label="Copy code block"
        >
          {copied ? <Check size={10} /> : <Copy size={10} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="p-2.5 overflow-x-auto font-mono m-0" style={{ fontSize: '11px', lineHeight: 1.5, color: 'var(--color-text)' }}>
        <code>{code}</code>
      </pre>
    </div>
  )
}

function renderAssistantContent(text) {
  if (!text) return null
  const segments = []
  const regex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g
  let lastIndex = 0
  let match

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, match.index) })
    }
    segments.push({ type: 'code', language: match[1] || '', value: match[2].replace(/\n$/, '') })
    lastIndex = regex.lastIndex
  }
  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) })
  }

  return segments.map((seg, idx) =>
    seg.type === 'code' ? (
      <CodeBlock key={idx} code={seg.value} language={seg.language} />
    ) : (
      <div key={idx} className="whitespace-pre-wrap break-words" style={{ lineHeight: 1.55 }}>
        {seg.value}
      </div>
    )
  )
}

export default function AIHelpPanel({ isOpen, onClose, initialHostTab = 'chat' }) {
  const {
    mainSocket,
    roomId,
    roomMode,
    userRole,
    isHost,
    files,
    activeFileId,
    aiEnabled,
    aiHintsOnly,
    aiLearnEnabled,
    aiCodeIndexEnabled,
    setAiPolicy,
    setKbLearnEnabled,
    setKbCodeIndexEnabled,
  } = useRoom()

  const { authFetch } = useAuth()
  const [aiMode, setAiMode] = useState('class') // 'class' | 'coding'
  const [hostTab, setHostTab] = useState(initialHostTab || 'chat') // 'chat' | 'knowledge'
  const [kbItems, setKbItems] = useState([])
  const [voiceEdits, setVoiceEdits] = useState({}) // itemId -> { lines: [{ id, text, timestamp }] }
  const [messages, setMessages] = useState([])
  const [question, setQuestion] = useState('')
  const [includeCode, setIncludeCode] = useState(true)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [statusState, setStatusState] = useState({
    checked: false,
    enabled: false,
    configured: true,
    reason: '',
    providerName: '',
    noticeVersion: '',
    privacyAccepted: true,
    acceptingPrivacy: false,
    aiEmbeddingsReady: true,
  })
  const endRef = useRef(null)
  const activeFile = files?.find((f) => f.id === activeFileId) || null
  const isGuest = !userRole || userRole === 'guest'
  const isModeBlocked = roomMode === 'exam' || roomMode === 'interview'

  useEffect(() => {
    if (!isOpen || !roomId || isGuest) return
    let cancelled = false
    fetch(`${BACKEND_URL}/api/ai/status?roomId=${encodeURIComponent(roomId)}`, {
      credentials: 'include',
    })
      .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
      .then(({ ok, body }) => {
        if (cancelled) return
        if (!ok) {
          setStatusState((prev) => ({
            ...prev,
            checked: true,
            enabled: false,
            configured: false,
            reason: body?.error || 'AI unavailable',
          }))
          return
        }
        setStatusState((prev) => ({
          ...prev,
          checked: true,
          enabled: !!body.enabled,
          configured: body.configured !== false,
          reason: body.reason || '',
          providerName: body.providerName || '',
          model: body.model || '',
          freeFallbackEnabled: !!body.freeFallbackEnabled,
          noticeVersion: body.noticeVersion || '',
          privacyAccepted: body.privacyAccepted !== false,
          aiEmbeddingsReady: body.aiEmbeddingsReady !== false,
        }))
      })
      .catch(() => {
        if (!cancelled) {
          setStatusState((prev) => ({
            ...prev,
            checked: true,
            enabled: false,
            configured: false,
            reason: 'Unable to check AI status',
          }))
        }
      })
    return () => {
      cancelled = true
    }
  }, [isOpen, roomId, roomMode, aiEnabled, isGuest])

  const handleAcceptPrivacy = useCallback(async () => {
    setStatusState((prev) => ({ ...prev, acceptingPrivacy: true }))
    setErrorMsg('')
    try {
      await authFetch('/api/ai/privacy-accept', { method: 'POST' })
      setStatusState((prev) => ({ ...prev, privacyAccepted: true, acceptingPrivacy: false }))
    } catch (err) {
      setErrorMsg(err.message || 'Unable to save privacy acceptance')
      setStatusState((prev) => ({ ...prev, acceptingPrivacy: false }))
    }
  }, [authFetch])

  useEffect(() => {
    if (isOpen && initialHostTab === 'knowledge' && isHost) {
      setHostTab('knowledge')
    }
  }, [isOpen, initialHostTab, isHost])

  useEffect(() => {
    if (!mainSocket || !isOpen || !isHost || isModeBlocked) return
    if (hostTab === 'knowledge') {
      mainSocket.emit('kb:list', {})
    }
    const onKbList = (data) => {
      if (Array.isArray(data?.items)) {
        setKbItems(data.items)
        setVoiceEdits((prev) => {
          const next = { ...prev }
          for (const item of data.items) {
            if (item.source_type === 'voice' && item.status === 'pending') {
              const serverLines = Array.isArray(item.draftLines)
                ? item.draftLines
                : String(item.draftText || '')
                    .split('\n')
                    .filter(Boolean)
                    .map((text, idx) => ({ id: `${item.id}-${idx}`, text }))
              next[item.id] = { lines: serverLines }
            }
          }
          return next
        })
      }
    }
    const onKbUpdated = () => {
      if (hostTab === 'knowledge') mainSocket.emit('kb:list', {})
    }
    mainSocket.on('kb:list', onKbList)
    mainSocket.on('kb:updated', onKbUpdated)
    return () => {
      mainSocket.off('kb:list', onKbList)
      mainSocket.off('kb:updated', onKbUpdated)
    }
  }, [mainSocket, isOpen, isHost, isModeBlocked, hostTab])

  useEffect(() => {
    if (!mainSocket) return

    const onChunk = ({ requestId, delta }) => {
      if (!delta) return
      setMessages((prev) =>
        prev.map((m) => (m.requestId === requestId && m.role === 'assistant' ? { ...m, content: m.content + delta } : m))
      )
    }

    const onDone = ({ requestId, cancelled, sources, notCovered }) => {
      setLoading(false)
      setMessages((prev) =>
        prev.map((m) =>
          m.requestId === requestId && m.role === 'assistant'
            ? {
                ...m,
                content: cancelled ? (m.content || '(Cancelled)') : m.content,
                cancelled: !!cancelled,
                sources: Array.isArray(sources) ? sources : [],
                notCovered: !!notCovered,
              }
            : m
        )
      )
    }

    const onError = ({ code, message, providerName, noticeVersion }) => {
      setLoading(false)
      if (code === 'PRIVACY_CONSENT_REQUIRED') {
        setStatusState((prev) => ({
          ...prev,
          privacyAccepted: false,
          providerName: providerName || prev.providerName,
          noticeVersion: noticeVersion || prev.noticeVersion,
        }))
      }
      setErrorMsg(message || 'AI request failed')
    }

    const onDisconnect = () => {
      setLoading((wasLoading) => {
        if (wasLoading) {
          setErrorMsg('Connection interrupted while waiting for AI response. Please try again.')
        }
        return false
      })
    }

    mainSocket.on('ai:chunk', onChunk)
    mainSocket.on('ai:done', onDone)
    mainSocket.on('ai:error', onError)
    mainSocket.on('disconnect', onDisconnect)

    return () => {
      mainSocket.off('ai:chunk', onChunk)
      mainSocket.off('ai:done', onDone)
      mainSocket.off('ai:error', onError)
      mainSocket.off('disconnect', onDisconnect)
    }
  }, [mainSocket])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, loading])

  const handleAsk = useCallback(
    (e) => {
      e?.preventDefault()
      const clean = question.trim()
      if (!clean || !mainSocket || loading || isGuest || isModeBlocked || !aiEnabled || !statusState.configured) return

      setErrorMsg('')
      setLoading(true)
      const localId = `ai-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      const effectiveIncludeCode = aiMode === 'coding' && !!includeCode
      setMessages((prev) => [
        ...prev,
        { id: `${localId}-u`, role: 'user', content: clean, includeCode: effectiveIncludeCode, aiMode },
        { id: `${localId}-a`, role: 'assistant', requestId: null, content: '', sources: [], notCovered: false, pending: true },
      ])

      const onFirstChunk = ({ requestId, delta }) => {
        setMessages((prev) => {
          const next = [...prev]
          for (let i = next.length - 1; i >= 0; i--) {
            if (next[i].role === 'assistant' && !next[i].requestId) {
              next[i] = { ...next[i], requestId, content: delta || '', pending: false }
              break
            }
          }
          return next
        })
      }

      const cleanupListeners = () => {
        mainSocket.off('ai:chunk', handleChunkOnce)
        mainSocket.off('ai:done', handleDoneOnce)
        mainSocket.off('ai:error', handleErrOnce)
      }

      const handleChunkOnce = (payload) => {
        onFirstChunk(payload)
        mainSocket.off('ai:chunk', handleChunkOnce)
      }

      const handleDoneOnce = ({ requestId, sources, notCovered }) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.role === 'assistant' && !m.requestId
              ? { ...m, requestId, sources: Array.isArray(sources) ? sources : [], notCovered: !!notCovered, pending: false }
              : m
          )
        )
        cleanupListeners()
      }

      const handleErrOnce = () => {
        setMessages((prev) => prev.filter((m) => !(m.role === 'assistant' && !m.requestId && !m.content)))
        cleanupListeners()
      }

      mainSocket.on('ai:chunk', handleChunkOnce)
      mainSocket.once('ai:done', handleDoneOnce)
      mainSocket.once('ai:error', handleErrOnce)

      mainSocket.emit('ai:ask', {
        question: clean,
        mode: aiMode,
        includeCode: effectiveIncludeCode,
        language: activeFile?.language || '',
        fileId: activeFile?.id || null,
      })
      setQuestion('')
    },
    [question, mainSocket, loading, isGuest, isModeBlocked, aiEnabled, statusState.configured, includeCode, aiMode, activeFile]
  )

  const handleCancel = useCallback(() => {
    if (!mainSocket || !loading) return
    mainSocket.emit('ai:cancel', {})
  }, [mainSocket, loading])

  if (!isOpen) return null

  const aiBlockedBanner = isGuest
    ? 'Sign in with a Student or Teacher account to use AI Help.'
    : isModeBlocked
    ? `AI Help is disabled during ${roomMode} sessions.`
    : statusState.checked && !statusState.configured
    ? 'AI is not enabled (server API key missing).'
    : !aiEnabled
    ? 'AI Help has been turned off by the host for this room.'
    : ''

  return (
    <div
      className="absolute inset-y-0 right-0 z-40 md:relative md:inset-auto h-full w-full md:w-80 flex flex-col shrink-0"
      style={{
        background: 'var(--color-bg)',
        borderLeft: '1px solid var(--color-border)',
        fontFamily: 'var(--font-ui)',
      }}
    >
      <div className="flex items-center justify-between px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2">
          <Sparkles size={13} style={{ color: 'var(--color-accent)' }} />
          <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-text)' }}>AI Help</span>
          {aiHintsOnly && (
            <span className="pill pill--accent" style={{ fontSize: '9px', padding: '1px 5px' }}>
              Hints Only
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded cursor-pointer"
          style={{ color: 'var(--color-text-3)', background: 'none', border: 'none' }}
          aria-label="Close AI Help"
        >
          <X size={14} />
        </button>
      </div>

      {/* Mode Switcher: Ask the class vs Coding help */}
      {!isModeBlocked && (
        <div className="px-2.5 py-1.5 flex items-center gap-1.5 shrink-0" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
          <button
            type="button"
            onClick={() => { setHostTab('chat'); setAiMode('class') }}
            className="flex-1 py-1 px-2 rounded text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer border-none"
            style={{
              background: hostTab === 'chat' && aiMode === 'class' ? 'var(--color-accent-muted)' : 'transparent',
              color: hostTab === 'chat' && aiMode === 'class' ? 'var(--color-accent)' : 'var(--color-text-3)',
            }}
          >
            <BookOpen size={11} /> Ask the class
          </button>
          <button
            type="button"
            onClick={() => { setHostTab('chat'); setAiMode('coding') }}
            className="flex-1 py-1 px-2 rounded text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer border-none"
            style={{
              background: hostTab === 'chat' && aiMode === 'coding' ? 'var(--color-accent-muted)' : 'transparent',
              color: hostTab === 'chat' && aiMode === 'coding' ? 'var(--color-accent)' : 'var(--color-text-3)',
            }}
          >
            <Code2 size={11} /> Coding help
          </button>
          {isHost && (
            <button
              type="button"
              onClick={() => setHostTab(hostTab === 'knowledge' ? 'chat' : 'knowledge')}
              className="py-1 px-2 rounded text-[11px] font-medium cursor-pointer border-none"
              style={{
                background: hostTab === 'knowledge' ? 'var(--color-teal-muted)' : 'transparent',
                color: hostTab === 'knowledge' ? 'var(--color-teal)' : 'var(--color-text-3)',
              }}
              title="Manage Class knowledge"
            >
              Class knowledge
            </button>
          )}
        </div>
      )}

      {isHost && !isModeBlocked && (
        <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0 text-[11px]" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
          <label className="flex items-center gap-1.5 cursor-pointer" htmlFor="ai-host-enabled">
            <input
              id="ai-host-enabled"
              type="checkbox"
              checked={aiEnabled}
              onChange={(e) => setAiPolicy(e.target.checked, aiHintsOnly)}
            />
            <span>Allow AI for this class</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer" htmlFor="ai-host-hints-only">
            <input
              id="ai-host-hints-only"
              type="checkbox"
              checked={aiHintsOnly}
              disabled={!aiEnabled}
              onChange={(e) => setAiPolicy(aiEnabled, e.target.checked)}
            />
            <span>Hints Only</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer pt-1" style={{ borderTop: '1px solid var(--color-border)' }} htmlFor="ai-host-learn">
            <input
              id="ai-host-learn"
              type="checkbox"
              checked={aiLearnEnabled}
              onChange={(e) => setKbLearnEnabled(e.target.checked)}
            />
            <span>Learn from this room</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer pt-1" style={{ borderTop: '1px solid var(--color-border)' }} htmlFor="ai-host-code-index">
            <input
              id="ai-host-code-index"
              type="checkbox"
              checked={!!aiCodeIndexEnabled}
              disabled={!aiLearnEnabled}
              onChange={(e) => setKbCodeIndexEnabled(e.target.checked)}
            />
            <span>Index my code</span>
          </label>
        </div>
      )}

      {hostTab === 'knowledge' && isHost && !isModeBlocked ? (
        <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-3">
          {(() => {
            const pendingVoice = kbItems.filter((i) => i.source_type === 'voice' && i.status === 'pending')
            const pendingApprovals = kbItems.filter((i) => i.source_type !== 'voice' && i.status === 'pending')
            const publishedItems = kbItems.filter((i) => i.status !== 'pending')

            const getEditableLines = (item) => {
              if (voiceEdits[item.id]?.lines) return voiceEdits[item.id].lines
              if (Array.isArray(item.draftLines)) return item.draftLines
              return String(item.draftText || '')
                .split('\n')
                .filter(Boolean)
                .map((text, idx) => ({ id: `${item.id}-${idx}`, text }))
            }

            const updateLocalLine = (item, idx, value) => {
              const cur = getEditableLines(item)
              const nextLines = cur.map((l, i) => (i === idx ? { ...l, text: value } : l))
              setVoiceEdits((prev) => ({ ...prev, [item.id]: { lines: nextLines } }))
            }

            const deleteVoiceLine = (item, idx) => {
              const cur = getEditableLines(item)
              const nextLines = cur.filter((_, i) => i !== idx)
              setVoiceEdits((prev) => ({ ...prev, [item.id]: { lines: nextLines } }))
              if (nextLines.length === 0) {
                mainSocket?.emit('kb:delete', { itemId: item.id })
              } else {
                mainSocket?.emit('kb:voice-update', { itemId: item.id, lines: nextLines })
              }
            }

            return (
              <>
                {statusState.checked && !statusState.aiEmbeddingsReady && (
                  <div className="p-2.5 rounded-md text-xs flex items-start gap-2" style={{ background: 'rgba(240, 195, 90, 0.1)', border: '1px solid rgba(240, 195, 90, 0.3)', color: '#f0c35a' }}>
                    <AlertCircle size={14} className="shrink-0 mt-0.5" />
                    <span>Class Memory is not ready: embedding model weights are not loaded on the server.</span>
                  </div>
                )}
                {pendingVoice.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[11px] font-semibold flex items-center gap-1.5" style={{ color: 'var(--color-accent)' }}>
                        <Mic size={11} /> Voice Review — Pending ({pendingVoice.length})
                      </span>
                    </div>
                    {pendingVoice.map((item) => {
                      const lines = getEditableLines(item)
                      return (
                        <div
                          key={item.id}
                          className="p-2.5 rounded-md space-y-2"
                          style={{ background: 'var(--color-surface)', border: '1px solid var(--color-accent-border)' }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-medium truncate" style={{ color: 'var(--color-text)' }}>
                              {item.title}
                            </span>
                            <button
                              type="button"
                              onClick={() => mainSocket?.emit('kb:delete', { itemId: item.id })}
                              className="p-1 rounded cursor-pointer bg-transparent border-none hover:bg-white/10 shrink-0"
                              style={{ color: 'var(--color-error)' }}
                              aria-label={`Discard ${item.title}`}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                          <div className="space-y-1.5">
                            {lines.map((line, idx) => (
                              <div key={line.id || idx} className="flex items-center gap-1">
                                <input
                                  type="text"
                                  value={line.text}
                                  onChange={(e) => updateLocalLine(item, idx, e.target.value)}
                                  className="flex-1 min-w-0 px-2 py-1 rounded text-[11px] outline-none"
                                  style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                                  aria-label={`Edit transcript line ${idx + 1}`}
                                />
                                <button
                                  type="button"
                                  onClick={() => deleteVoiceLine(item, idx)}
                                  className="p-1 rounded cursor-pointer bg-transparent border-none hover:bg-white/10 shrink-0"
                                  style={{ color: 'var(--color-text-3)' }}
                                  aria-label={`Delete line ${idx + 1}`}
                                  title="Delete line"
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            ))}
                          </div>
                          <div className="flex items-center gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => mainSocket?.emit('kb:voice-update', { itemId: item.id, lines })}
                              className="px-2 py-1 rounded text-[10px] font-medium cursor-pointer bg-transparent"
                              style={{ color: 'var(--color-text-2)', border: '1px solid var(--color-border)' }}
                            >
                              Save draft
                            </button>
                            <button
                              type="button"
                              onClick={() => mainSocket?.emit('kb:voice-publish', { itemId: item.id, lines })}
                              className="flex-1 py-1 px-2 rounded text-[10px] font-semibold cursor-pointer border-none"
                              style={{ background: 'var(--color-teal)', color: '#0b0e14' }}
                            >
                              Publish to class memory
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}

                {pendingApprovals.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[11px] font-semibold" style={{ color: 'var(--color-accent)' }}>
                        Teacher Approval Required ({pendingApprovals.length})
                      </span>
                    </div>
                    {pendingApprovals.map((item) => (
                      <div
                        key={item.id}
                        className="p-2.5 rounded-md space-y-2"
                        style={{ background: 'var(--color-surface)', border: '1px solid var(--color-accent-border)' }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-medium truncate" style={{ color: 'var(--color-text)' }}>{item.title}</div>
                            <div className="text-[10px] mt-0.5 flex items-center gap-1.5" style={{ color: 'var(--color-text-3)' }}>
                              <span className="uppercase">{item.source_type}</span>
                              <span>· PENDING APPROVAL</span>
                              {item.meta?.diffSummary && <span className="truncate">· {item.meta.diffSummary}</span>}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => mainSocket?.emit('kb:delete', { itemId: item.id })}
                            className="p-1 rounded cursor-pointer bg-transparent border-none hover:bg-white/10 shrink-0"
                            style={{ color: 'var(--color-error)' }}
                            aria-label={`Discard ${item.title}`}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                        {item.draftText && (
                          <pre className="text-[10px] p-1.5 rounded max-h-20 overflow-y-auto whitespace-pre-wrap font-mono m-0" style={{ background: 'var(--color-bg)', color: 'var(--color-text-3)' }}>
                            {item.draftText.slice(0, 260)}{item.draftText.length > 260 ? '…' : ''}
                          </pre>
                        )}
                        <button
                          type="button"
                          onClick={() => mainSocket?.emit('kb:publish', { itemId: item.id })}
                          className="w-full py-1 px-2 rounded text-[10px] font-semibold cursor-pointer border-none"
                          style={{ background: 'var(--color-teal)', color: '#0b0e14' }}
                        >
                          Publish to class memory
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[11px] font-semibold" style={{ color: 'var(--color-text)' }}>
                      Class knowledge ({publishedItems.length})
                    </span>
                  </div>
                  {publishedItems.length === 0 ? (
                    <div className="text-center py-6 text-xs" style={{ color: 'var(--color-text-3)' }}>
                      No published teacher materials yet. Shared notes, uploaded docs, code snapshots, voice transcripts, assignment descriptions, and host chat appear here.
                    </div>
                  ) : (
                    publishedItems.map((item) => (
                      <div
                        key={item.id}
                        className="p-2.5 rounded-md flex items-start justify-between gap-2"
                        style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate" style={{ color: 'var(--color-text)' }}>{item.title}</div>
                          <div className="text-[10px] mt-0.5 flex items-center gap-1.5" style={{ color: 'var(--color-text-3)' }}>
                            <span className="uppercase">{item.source_type}</span>
                            <span>· {item.chunk_count} chunks</span>
                            {item.meta?.diffSummary && <span className="truncate">· {item.meta.diffSummary}</span>}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => mainSocket?.emit('kb:delete', { itemId: item.id })}
                          className="p-1 rounded cursor-pointer bg-transparent border-none hover:bg-white/10 shrink-0"
                          style={{ color: 'var(--color-error)' }}
                          aria-label={`Delete ${item.title}`}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </>
            )
          })()}
        </div>
      ) : (
        <>
          <div className="px-3 py-1.5 text-[10px] flex items-center gap-1.5 shrink-0" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)', color: 'var(--color-text-3)' }}>
            <ShieldCheck size={11} style={{ color: 'var(--color-teal)', flexShrink: 0 }} />
            <span>Your question and, if you tick it, your code are sent to {statusState.providerName || 'the configured AI provider'}.</span>
          </div>

          {!aiBlockedBanner && statusState.checked && !statusState.privacyAccepted && (
            <div className="mx-2.5 mt-2 p-3 rounded-md space-y-2 text-xs shrink-0" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-accent-border)' }}>
              <div className="font-semibold" style={{ color: 'var(--color-text)' }}>
                AI Privacy Notice
              </div>
              <p className="m-0 leading-relaxed" style={{ color: 'var(--color-text-4)', fontSize: '11px' }}>
                Your question and, if you tick it, your code are sent to{' '}
                <strong style={{ color: 'var(--color-text-6)' }}>{statusState.providerName || 'the configured AI provider'}</strong>
                {statusState.model ? <> (model <code className="font-mono">{statusState.model}</code>)</> : null}{' '}
                (Notice v{statusState.noticeVersion || '2026-12-v2'}).{' '}
                {statusState.freeFallbackEnabled && (
                  <span>Your questions and class notes may be processed by one of several third-party free models. </span>
                )}
                <Link to="/privacy" className="underline" style={{ color: 'var(--color-accent)' }}>Read privacy details</Link>
              </p>
              <button
                type="button"
                disabled={statusState.acceptingPrivacy}
                onClick={handleAcceptPrivacy}
                className="w-full py-1.5 px-2.5 rounded text-xs font-medium cursor-pointer border-none disabled:opacity-50"
                style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}
              >
                {statusState.acceptingPrivacy ? 'Saving...' : 'Accept & Continue'}
              </button>
            </div>
          )}

          {aiBlockedBanner && (
            <div className="mx-2.5 mt-2 p-2.5 rounded-md text-xs flex items-start gap-2" style={{ background: 'rgba(240, 195, 90, 0.1)', border: '1px solid rgba(240, 195, 90, 0.3)', color: '#f0c35a' }}>
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
              <span>{aiBlockedBanner}</span>
            </div>
          )}

          {errorMsg && (
            <div className="mx-2.5 mt-2 p-2.5 rounded-md text-xs flex items-start gap-2" style={{ background: 'var(--color-error-muted)', border: '1px solid var(--color-error-border)', color: 'var(--color-error)' }}>
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-2">
            {messages.length === 0 && !aiBlockedBanner && (
              <div className="text-center py-8" style={{ color: 'var(--color-text-3)', fontSize: '12px' }}>
                <Sparkles size={26} className="mx-auto mb-2 opacity-25" />
                <p>{aiMode === 'class' ? 'Ask from class notes & lectures' : 'Ask a coding question'}</p>
                <p className="mt-1" style={{ fontSize: '11px', color: 'var(--color-text-2)' }}>
                  {aiMode === 'class'
                    ? 'Answers cite teacher material stored in Class Memory'
                    : (aiHintsOnly ? 'Hints-only mode: guides without full answers' : 'Server reads your current file when checked')}
                </p>
              </div>
            )}

            {messages.map((msg) => (
              <div
                key={msg.id}
                className="rounded-md px-2.5 py-2"
                style={{
                  background: msg.role === 'user' ? 'var(--color-surface-raised)' : 'var(--color-surface)',
                  border: '1px solid var(--color-border)',
                }}
              >
                <div className="flex items-center justify-between mb-1" style={{ fontSize: '10px', color: msg.role === 'user' ? 'var(--color-accent)' : 'var(--color-teal)', fontWeight: 600 }}>
                  <span>{msg.role === 'user' ? 'You' : (msg.sources?.length ? 'Class Memory' : 'AI Tutor')}</span>
                  {msg.includeCode && msg.role === 'user' && (
                    <span style={{ color: 'var(--color-text-3)', fontWeight: 400 }}>+ file context</span>
                  )}
                </div>
                <div style={{ fontSize: '12px', color: 'var(--color-text-4)' }}>
                  {msg.role === 'assistant' ? (
                    msg.content ? renderAssistantContent(msg.content) : <span style={{ color: 'var(--color-text-3)' }}>Thinking...</span>
                  ) : (
                    <div className="whitespace-pre-wrap break-words" style={{ lineHeight: 1.5 }}>{msg.content}</div>
                  )}
                </div>

                {msg.role === 'assistant' && msg.sources?.length > 0 && (
                  <div className="mt-2 pt-2 space-y-1.5" style={{ borderTop: '1px solid var(--color-border)' }}>
                    <div className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--color-text-3)' }}>
                      Sources
                    </div>
                    {msg.sources.map((src) => (
                      <div key={`${msg.id}-src-${src.index}`} className="p-2 rounded text-[11px]" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                        <div className="flex items-center justify-between gap-2 font-medium" style={{ color: 'var(--color-text)' }}>
                          <span className="truncate">[{src.index}] {src.title}</span>
                          <span className="text-[9px] uppercase shrink-0" style={{ color: 'var(--color-teal)' }}>{src.type}</span>
                        </div>
                        <div className="mt-1 line-clamp-2" style={{ color: 'var(--color-text-3)', fontSize: '10px' }}>{src.snippet}</div>
                      </div>
                    ))}
                  </div>
                )}

                {msg.role === 'assistant' && msg.notCovered && (
                  <button
                    type="button"
                    onClick={() => setAiMode('coding')}
                    className="mt-2 px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer"
                    style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)', color: 'var(--color-accent)' }}
                  >
                    Try Coding help instead
                  </button>
                )}
              </div>
            ))}
            <div ref={endRef} />
          </div>

          <form onSubmit={handleAsk} className="px-2.5 py-2 space-y-2 shrink-0" style={{ borderTop: '1px solid var(--color-border)' }}>
            <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--color-text-3)' }}>
              {aiMode === 'coding' ? (
                <label htmlFor="ai-include-code" className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    id="ai-include-code"
                    type="checkbox"
                    checked={includeCode}
                    onChange={(e) => setIncludeCode(e.target.checked)}
                  />
                  <span>Include my code{activeFile ? ` (${activeFile.name})` : ''}</span>
                </label>
              ) : (
                <span>Searching teacher materials only</span>
              )}
              <span className="font-mono text-[10px]">{question.length}/2000</span>
            </div>

            <div className="flex items-end gap-2 rounded-md px-2.5 py-1.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              <textarea
                rows={2}
                value={question}
                maxLength={2000}
                disabled={!!aiBlockedBanner || loading || (statusState.checked && !statusState.privacyAccepted)}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    handleAsk()
                  }
                }}
                placeholder={
                  aiBlockedBanner
                    ? 'AI Help unavailable'
                    : (aiMode === 'class' ? 'Ask what was taught in class...' : 'Ask about your code or a concept...')
                }
                className="flex-1 bg-transparent outline-none resize-none"
                style={{ fontSize: '12px', color: 'var(--color-text)', fontFamily: 'var(--font-ui)' }}
              />
              {loading ? (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="p-1.5 rounded cursor-pointer border-none"
                  style={{ background: 'var(--color-error-muted)', color: 'var(--color-error)' }}
                  aria-label="Stop AI response"
                  title="Cancel request"
                >
                  <Square size={13} />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!question.trim() || !!aiBlockedBanner || (statusState.checked && !statusState.privacyAccepted)}
                  className="p-1.5 rounded cursor-pointer border-none disabled:opacity-40"
                  style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}
                  aria-label="Ask AI"
                  title="Ask AI"
                >
                  <Send size={13} />
                </button>
              )}
            </div>
          </form>
        </>
      )}
    </div>
  )
}

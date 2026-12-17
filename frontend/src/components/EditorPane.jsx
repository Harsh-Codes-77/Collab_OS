import { Editor } from '@monaco-editor/react'
import { MonacoBinding } from 'y-monaco'
import { useRef, useEffect, useState, useCallback } from 'react'
import { useRoom } from '../context/RoomContext'
import { escapeCssString } from '../utils/helpers'
import { initLocalMonaco } from '../utils/monacoSetup'
import { MessageSquarePlus, RefreshCw, AlertTriangle } from 'lucide-react'

import prettier from 'prettier/standalone'
import babelPlugin from 'prettier/plugins/babel'
import estreePlugin from 'prettier/plugins/estree'
import htmlPlugin from 'prettier/plugins/html'
import cssPlugin from 'prettier/plugins/postcss'
import markdownPlugin from 'prettier/plugins/markdown'

export default function EditorPane() {
  const {
    activeFileId, files, getFileContent, provider, followingId, setFollowingId,
    userName, isHost, isReadOnly, modeConfig, roomMode, mainSocket,
    fontSize, markTabSyncing, comments
  } = useRoom()

  const editorRef = useRef(null)
  const bindingRef = useRef(null)
  const wrapperRef = useRef(null)
  const [editorReady, setEditorReady] = useState(false)
  const [monacoLoaded, setMonacoLoaded] = useState(false)
  const [editorError, setEditorError] = useState(null)
  const [retryCount, setRetryCount] = useState(0)
  const [isEmpty, setIsEmpty] = useState(true)
  const [showHeatmap, setShowHeatmap] = useState(false)
  const [currentLine, setCurrentLine] = useState(1)

  useEffect(() => {
    let active = true
    setEditorError(null)
    initLocalMonaco()
      .then(() => {
        if (active) setMonacoLoaded(true)
      })
      .catch((err) => {
        if (active) setEditorError(err?.message || 'Failed to load code editor engine')
      })
    return () => { active = false }
  }, [retryCount])

  const showHeatmapRef = useRef(showHeatmap)
  useEffect(() => { showHeatmapRef.current = showHeatmap }, [showHeatmap])

  const commentsRef = useRef(comments)
  useEffect(() => {
    commentsRef.current = comments
    if (updateDecorationsRef.current) updateDecorationsRef.current()
  }, [comments])

  const updateDecorationsRef = useRef(null)
  useEffect(() => {
    if (updateDecorationsRef.current) updateDecorationsRef.current()
  }, [showHeatmap])

  const activeFile = files.find(f => f.id === activeFileId)
  const language = activeFile?.language || 'plaintext'

  const isHostRef = useRef(isHost)
  const modeConfigRef = useRef(modeConfig)
  const roomModeRef = useRef(roomMode)
  const activeFileRef = useRef(activeFile)
  const mainSocketRef = useRef(mainSocket)

  useEffect(() => { isHostRef.current = isHost }, [isHost])
  useEffect(() => { modeConfigRef.current = modeConfig }, [modeConfig])
  useEffect(() => { roomModeRef.current = roomMode }, [roomMode])
  useEffect(() => { activeFileRef.current = activeFile }, [activeFile])
  useEffect(() => { mainSocketRef.current = mainSocket }, [mainSocket])

  const reportBlockedPaste = useCallback(() => {
    const modeName = roomModeRef.current === 'exam' ? 'Exam' : 'Interview'
    window.dispatchEvent(new CustomEvent('toast', {
      detail: { message: `Pasting is disabled in ${modeName} mode`, type: 'error' }
    }))
    const sock = mainSocketRef.current
    const fName = activeFileRef.current?.name || 'editor'
    if (sock) {
      if (roomModeRef.current === 'exam') {
        sock.emit('exam:proctor-event', { eventType: 'paste_attempt', details: `File: ${fName}` })
      } else if (roomModeRef.current === 'interview') {
        sock.emit('interview:paste-attempt', { fileName: fName })
      }
    }
  }, [])

  // Capture-phase DOM paste & drop blocking for Interview / Exam modes
  useEffect(() => {
    const el = wrapperRef.current
    if (!el) return
    const handlePaste = (e) => {
      if (!isHostRef.current && modeConfigRef.current.pasteBlocking) {
        e.preventDefault()
        e.stopPropagation()
        reportBlockedPaste()
      }
    }
    const handleDrop = (e) => {
      if (!isHostRef.current && modeConfigRef.current.pasteBlocking) {
        e.preventDefault()
        e.stopPropagation()
        reportBlockedPaste()
      }
    }
    el.addEventListener('paste', handlePaste, true)
    el.addEventListener('drop', handleDrop, true)
    return () => {
      el.removeEventListener('paste', handlePaste, true)
      el.removeEventListener('drop', handleDrop, true)
    }
  }, [reportBlockedPaste])

  // Sync fontSize and readOnly dynamically on mounted Monaco editor
  useEffect(() => {
    if (editorRef.current) {
      editorRef.current.updateOptions({ fontSize, readOnly: isReadOnly })
    }
  }, [fontSize, isReadOnly])

  const formatCurrentDocument = useCallback(async () => {
    const editor = editorRef.current
    if (!editor || isReadOnly) return
    const model = editor.getModel()
    if (!model) return
    const content = model.getValue()
    const lang = model.getLanguageId()

    try {
      let parser = null
      let plugins = [estreePlugin]

      if (lang === 'javascript' || lang === 'typescript') {
        parser = 'babel'
        plugins.push(babelPlugin)
      } else if (lang === 'html') {
        parser = 'html'
        plugins.push(htmlPlugin)
      } else if (lang === 'css' || lang === 'scss') {
        parser = 'css'
        plugins.push(cssPlugin)
      } else if (lang === 'markdown') {
        parser = 'markdown'
        plugins.push(markdownPlugin)
      }

      if (!parser) {
        window.dispatchEvent(new CustomEvent('toast', { detail: { message: `Formatting not configured for ${lang}`, type: 'info' } }))
        return
      }

      const formatted = await prettier.format(content, {
        parser,
        plugins,
        semi: false,
        singleQuote: true,
      })

      if (formatted !== content) {
        editor.pushUndoStop()
        editor.executeEdits('prettier', [{
          range: model.getFullModelRange(),
          text: formatted
        }])
        editor.pushUndoStop()
        window.dispatchEvent(new CustomEvent('toast', { detail: { message: 'Formatted with Prettier', type: 'success' } }))
      } else {
        window.dispatchEvent(new CustomEvent('toast', { detail: { message: 'Already formatted', type: 'info' } }))
      }
    } catch (err) {
      window.dispatchEvent(new CustomEvent('toast', { detail: { message: `Format failed: ${err.message}`, type: 'error' } }))
    }
  }, [isReadOnly])

  useEffect(() => {
    const onFormat = () => formatCurrentDocument()
    window.addEventListener('collabos-format-code', onFormat)
    return () => window.removeEventListener('collabos-format-code', onFormat)
  }, [formatCurrentDocument])

  // Jump to line listener (for Comments panel / search)
  useEffect(() => {
    const onRevealLine = (e) => {
      const line = e.detail?.lineNumber
      if (editorRef.current && line && window.monaco) {
        editorRef.current.revealLineInCenter(line, window.monaco.editor.ScrollType.Smooth)
        editorRef.current.setPosition({ lineNumber: line, column: 1 })
        editorRef.current.focus()
      }
    }
    window.addEventListener('collabos-reveal-line', onRevealLine)
    return () => window.removeEventListener('collabos-reveal-line', onRevealLine)
  }, [])

  const handleMount = useCallback((editor, monacoInstance) => {
    editorRef.current = editor
    setEditorReady(true)
    setIsEmpty(editor.getModel()?.getValue() === '')

    editor.onDidChangeCursorPosition((e) => {
      setCurrentLine(e.position.lineNumber)
      window.dispatchEvent(new CustomEvent('collabos-cursor', {
        detail: { line: e.position.lineNumber, column: e.position.column }
      }))

      if (provider && provider.awareness) {
        const state = provider.awareness.getLocalState()
        provider.awareness.setLocalStateField('user', {
          ...state?.user,
          lastActivity: Date.now(),
          status: state?.user?.status === 'away' ? 'idle' : (state?.user?.status || 'idle')
        })
      }
    })

    editor.onKeyDown((e) => {
      if (!isHostRef.current && modeConfigRef.current.pasteBlocking) {
        const isPasteCombo =
          (e.keyCode === monacoInstance.KeyCode.KeyV && (e.ctrlKey || e.metaKey)) ||
          (e.keyCode === monacoInstance.KeyCode.Insert && e.shiftKey)
        if (isPasteCombo) {
          e.preventDefault()
          e.stopPropagation()
          reportBlockedPaste()
        }
      }
    })

    let typingTimeout
    editor.onDidChangeModelContent(() => {
      setIsEmpty(editor.getModel()?.getValue() === '')
      if (activeFileRef.current?.id) {
        markTabSyncing(activeFileRef.current.id)
      }
      if (provider && provider.awareness) {
        const state = provider.awareness.getLocalState()
        provider.awareness.setLocalStateField('user', {
          ...state?.user,
          status: 'typing',
          lastActivity: Date.now(),
          handRaised: false
        })

        clearTimeout(typingTimeout)
        typingTimeout = setTimeout(() => {
          const currentState = provider.awareness.getLocalState()
          if (currentState && currentState.user) {
            provider.awareness.setLocalStateField('user', {
              ...currentState.user,
              status: 'idle'
            })
          }
        }, 1500)
      }
    })

    let scrollTimeout
    editor.onDidScrollChange(() => {
      clearTimeout(scrollTimeout)
      scrollTimeout = setTimeout(() => {
        if (provider && provider.awareness) {
          const state = provider.awareness.getLocalState()
          const visibleRanges = editor.getVisibleRanges()
          if (visibleRanges.length > 0) {
            const range = visibleRanges[0]
            provider.awareness.setLocalStateField('user', {
              ...state?.user,
              viewport: [range.startLineNumber, range.endLineNumber],
              lastActivity: Date.now()
            })
          }
        }
      }, 150)
    })

    editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS, () => {
      window.dispatchEvent(new CustomEvent('collabos-format-code'))
    })
  }, [provider, reportBlockedPaste, markTabSyncing])

  // Reset editorReady on file switch
  useEffect(() => {
    if (!activeFileId) return
    setEditorReady(false)
    const timer = setTimeout(() => {
      if (editorRef.current && editorRef.current.getModel()) {
        setEditorReady(true)
      }
    }, 0)
    return () => clearTimeout(timer)
  }, [activeFileId])

  // Rebind Monaco to the active file's Y.Text
  useEffect(() => {
    if (!editorReady || !activeFileId || !provider) return

    const editor = editorRef.current
    if (!editor) return

    if (bindingRef.current) {
      if (bindingRef.current._cleanupBlame) bindingRef.current._cleanupBlame()
      bindingRef.current.destroy()
      bindingRef.current = null
    }

    const yText = getFileContent(activeFileId)
    if (!yText) return

    const model = editor.getModel()
    if (model && window.monaco) {
      window.monaco.editor.setModelLanguage(model, language)
    }

    const timer = setTimeout(() => {
      if (!editorRef.current) return
      const currentModel = editorRef.current.getModel()
      if (!currentModel) return
      try {
        const binding = new MonacoBinding(
          yText,
          currentModel,
          new Set([editorRef.current]),
          provider.awareness
        )
        bindingRef.current = binding
        setIsEmpty(currentModel.getValue() === '')

        let decorationsCollection = null
        if (window.monaco) {
          decorationsCollection = editor.createDecorationsCollection()
        }

        const updateDecorations = () => {
          if (!decorationsCollection || !yText.doc || !editorRef.current || !window.monaco) return
          const delta = yText.toDelta()
          const decorations = []
          const now = Date.now()

          let lineCursor = 1
          let currentCol = 1
          const lineMap = new Map()

          delta.forEach(op => {
            if (typeof op.insert === 'string') {
              const parts = op.insert.split('\n')
              const author = op.attributes?.author
              const time = op.attributes?.time

              for (let i = 0; i < parts.length; i++) {
                if (i > 0) {
                  lineCursor++
                  currentCol = 1
                }
                const text = parts[i]
                if (text.length > 0) {
                  if (author || time) {
                    if (!lineMap.has(lineCursor)) lineMap.set(lineCursor, { authors: new Set(), maxTime: 0 })
                    const l = lineMap.get(lineCursor)
                    if (author) l.authors.add(author)
                    if (time) l.maxTime = Math.max(l.maxTime, time)
                  }

                  if (showHeatmapRef.current && time) {
                    const age = now - time
                    const opacityIndex = Math.max(2, Math.floor(10 - (age / (3600000 / 8))))
                    decorations.push({
                      range: new window.monaco.Range(lineCursor, currentCol, lineCursor, currentCol + text.length),
                      options: { inlineClassName: `heatmap-${opacityIndex}` }
                    })
                  }
                  currentCol += text.length
                }
              }
            }
          })

          // Commented lines lookup for this file
          const fileCommentsByLine = new Map()
          ;(commentsRef.current || []).forEach(c => {
            if (c.fileId === activeFileId && !c.resolved) {
              const arr = fileCommentsByLine.get(c.lineNumber) || []
              arr.push(c)
              fileCommentsByLine.set(c.lineNumber, arr)
            }
          })

          lineMap.forEach((data, lineIdx) => {
            const authorsStr = Array.from(data.authors).join(', ')
            const age = now - data.maxTime
            let timeStr = 'just now'
            if (age < 60000) timeStr = `${Math.max(1, Math.floor(age / 1000))}s ago`
            else if (age < 3600000) timeStr = `${Math.floor(age / 60000)}m ago`
            else if (age < 86400000) timeStr = `${Math.floor(age / 3600000)}h ago`
            else timeStr = `${Math.floor(age / 86400000)}d ago`

            const lineComments = fileCommentsByLine.get(lineIdx)
            const commentHover = lineComments
              ? `\n\n💬 **${lineComments.length} comment(s)** — ${lineComments[0].author}: ${lineComments[0].text}`
              : ''

            decorations.push({
              range: new window.monaco.Range(lineIdx, 1, lineIdx, 1),
              options: {
                isWholeLine: false,
                glyphMarginClassName: lineComments ? 'blame-glyph comment-glyph' : 'blame-glyph',
                glyphMarginHoverMessage: { value: `**${authorsStr}** • ${timeStr}${commentHover}` }
              }
            })
          })

          // Also show glyph on commented lines without blame metadata yet
          fileCommentsByLine.forEach((cArr, lineIdx) => {
            if (!lineMap.has(lineIdx)) {
              decorations.push({
                range: new window.monaco.Range(lineIdx, 1, lineIdx, 1),
                options: {
                  isWholeLine: false,
                  glyphMarginClassName: 'comment-glyph',
                  glyphMarginHoverMessage: { value: `💬 **${cArr[0].author}**: ${cArr[0].text}` }
                }
              })
            }
          })

          decorationsCollection.set(decorations)
        }

        updateDecorationsRef.current = updateDecorations

        const observeFn = (event, transaction) => {
          if (transaction.local && transaction.origin !== 'blame' && yText.doc) {
            const formatsToApply = []
            let offset = 0
            event.changes.delta.forEach(op => {
              if (op.retain) offset += op.retain
              if (op.insert) {
                const len = typeof op.insert === 'string' ? op.insert.length : 1
                formatsToApply.push({ offset, len })
                offset += len
              }
            })
            if (formatsToApply.length > 0) {
              const nowTs = Date.now()
              yText.doc.transact(() => {
                for (const f of formatsToApply) {
                  yText.format(f.offset, f.len, { author: userName, time: nowTs })
                }
              }, 'blame')
            }
          }
          updateDecorations()
        }

        yText.observe(observeFn)
        updateDecorations()

        const intervalId = setInterval(updateDecorations, 10000)

        bindingRef.current._cleanupBlame = () => {
          yText.unobserve(observeFn)
          clearInterval(intervalId)
          updateDecorationsRef.current = null
        }
      } catch (err) {
        console.error('MonacoBinding failed:', err)
      }
    }, 30)

    return () => {
      clearTimeout(timer)
      if (bindingRef.current) {
        if (bindingRef.current._cleanupBlame) bindingRef.current._cleanupBlame()
        bindingRef.current.destroy()
        bindingRef.current = null
      }
    }
  }, [activeFileId, editorReady, provider, getFileContent, language, userName])

  // Track awareness states for cursors
  const [awarenessStates, setAwarenessStates] = useState(new Map())

  useEffect(() => {
    if (!provider) return
    const updateAwareness = () => setAwarenessStates(new Map(provider.awareness.getStates()))
    provider.awareness.on('change', updateAwareness)
    updateAwareness()
    return () => provider.awareness.off('change', updateAwareness)
  }, [provider])

  // Viewport sync for Follow-me feature
  useEffect(() => {
    if (!followingId || !provider || !editorRef.current || !editorReady) return

    const editor = editorRef.current
    let isAutoScrolling = false

    const handleAwarenessChange = () => {
      const followedState = provider.awareness.getStates().get(followingId)
      if (!followedState || !followedState.user) return

      if (followedState.user.currentFileId === activeFileId && followedState.user.viewport) {
        const [startLine] = followedState.user.viewport
        isAutoScrolling = true
        if (window.monaco) {
          editor.revealLineInCenterIfOutsideViewport(startLine, window.monaco.editor.ScrollType.Smooth)
        }
        setTimeout(() => { isAutoScrolling = false }, 300)
      }
    }

    provider.awareness.on('change', handleAwarenessChange)
    handleAwarenessChange()

    const scrollDisposable = editor.onMouseWheel(() => {
      if (!isAutoScrolling) setFollowingId(null)
    })

    const keyDisposable = editor.onKeyDown(() => {
      setFollowingId(null)
    })

    return () => {
      provider.awareness.off('change', handleAwarenessChange)
      scrollDisposable.dispose()
      keyDisposable.dispose()
    }
  }, [followingId, provider, editorReady, activeFileId, setFollowingId])

  const cursorCss = Array.from(awarenessStates.entries())
    .map(([clientId, state]) => {
      if (!state.user || !state.user.color || clientId === provider?.awareness?.clientID) return ''
      const safeName = escapeCssString(state.user.username || 'Anonymous')
      const isTyping = state.user.status === 'typing'
      return `
        .yRemoteSelection-${clientId} {
          background-color: ${state.user.color}33;
        }
        .yRemoteSelectionHead-${clientId} {
          position: absolute;
          border-left: 2px solid ${state.user.color};
          border-top: 2px solid ${state.user.color};
          border-bottom: 2px solid ${state.user.color};
          height: 100%;
          box-sizing: border-box;
          transition: left 0.08s linear, top 0.08s linear;
        }
        .yRemoteSelectionHead-${clientId}::after {
          position: absolute;
          content: '${safeName}';
          border: 1px solid ${state.user.color};
          border-radius: 4px;
          border-bottom-left-radius: 0;
          background-color: ${state.user.color};
          color: #fff;
          font-family: var(--font-ui), sans-serif;
          font-size: 10px;
          font-weight: 600;
          padding: 1px 5px;
          top: -19px;
          left: -2px;
          white-space: nowrap;
          pointer-events: none;
          z-index: 10;
          opacity: ${isTyping ? '1' : '0'};
          transition: opacity 0.25s ease-in-out;
        }
        .yRemoteSelectionHead-${clientId}:hover::after {
          opacity: 1;
        }
      `
    })
    .join('\n')

  const globalCss = `
    .editor-wrapper-bg {
      background-image: radial-gradient(color-mix(in srgb, var(--color-border) 40%, transparent) 1px, transparent 1px);
      background-size: 24px 24px;
      background-position: -12px -12px;
    }
    .monaco-editor .current-line-margin {
      background-color: color-mix(in srgb, var(--color-text-7) 15%, transparent);
    }
    .blame-glyph {
      border-left: 2px solid var(--color-border);
      margin-left: 4px;
      opacity: 0.55;
      transition: opacity 0.2s;
    }
    .blame-glyph:hover {
      opacity: 1;
      border-left-color: var(--color-accent);
    }
    .comment-glyph {
      border-left: 3px solid #f0c35a !important;
      opacity: 1 !important;
      background: rgba(240, 195, 90, 0.14);
    }
    .heatmap-10 { opacity: 1; }
    .heatmap-9 { opacity: 0.9; }
    .heatmap-8 { opacity: 0.8; }
    .heatmap-7 { opacity: 0.7; }
    .heatmap-6 { opacity: 0.6; }
    .heatmap-5 { opacity: 0.5; }
    .heatmap-4 { opacity: 0.4; }
    .heatmap-3 { opacity: 0.3; }
    .heatmap-2 { opacity: 0.2; }
  `

  if (!activeFileId) {
    return (
      <div
        className="flex-1 flex items-center justify-center"
        style={{ background: 'var(--color-bg)', fontFamily: 'var(--font-ui)' }}
      >
        <div className="text-center space-y-2">
          <div style={{ fontFamily: 'var(--font-display)', fontSize: '28px', fontWeight: 700, color: 'var(--color-text-3)', letterSpacing: '-0.02em' }}>
            CollabOS
          </div>
          <p style={{ color: 'var(--color-text-3)', fontSize: '12px' }}>
            Select or create a file to start coding
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {followingId && (
        <div
          className="px-3 py-1 flex items-center justify-between shrink-0"
          style={{
            background: 'var(--color-accent-muted)',
            borderBottom: '1px solid var(--color-accent-border)',
            color: 'var(--color-text)',
            fontSize: '11px',
            fontFamily: 'var(--font-ui)',
          }}
        >
          <div className="flex items-center gap-2 font-medium">
            <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: 'var(--color-accent)' }} />
            <span>Following {awarenessStates.get(followingId)?.user?.username || 'instructor'}&apos;s broadcast</span>
          </div>
          <button
            onClick={() => setFollowingId(null)}
            className="px-2 py-0.5 rounded text-[10px] cursor-pointer bg-transparent hover:bg-white/10"
            style={{ border: '1px solid var(--color-accent-border)', color: 'var(--color-accent)' }}
          >
            Unfollow
          </button>
        </div>
      )}

      <div className="flex items-center justify-end gap-1.5 px-3 py-1.5 shrink-0" style={{ borderBottom: '1px solid var(--color-border-subtle)', background: 'var(--color-surface)' }}>
        {!isReadOnly && (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('collabos-add-comment', { detail: { fileId: activeFileId, fileName: activeFile?.name, lineNumber: currentLine } }))}
            className="px-2 py-1 rounded-md transition-colors cursor-pointer flex items-center gap-1 whitespace-nowrap"
            style={{
              background: 'var(--color-bg)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-text-3)',
              fontSize: '11px',
              fontFamily: 'var(--font-ui)',
            }}
            title={`Comment on line ${currentLine}`}
          >
            <MessageSquarePlus size={12} />
            <span className="hidden sm:inline">Line {currentLine}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setShowHeatmap(p => !p)}
          className="px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap"
          style={{
            background: showHeatmap ? 'var(--color-accent-muted)' : 'var(--color-bg)',
            border: `1px solid ${showHeatmap ? 'var(--color-accent-border)' : 'var(--color-border)'}`,
            color: showHeatmap ? 'var(--color-accent)' : 'var(--color-text-3)',
            fontSize: '11px',
            fontFamily: 'var(--font-ui)',
          }}
        >
          Heatmap {showHeatmap ? 'On' : 'Off'}
        </button>
      </div>

      <div ref={wrapperRef} className="flex-1 relative editor-wrapper-bg min-h-0">
        <style>{cursorCss}</style>
        <style>{globalCss}</style>

        {isEmpty && monacoLoaded && !editorError && (
          <div
            className="absolute top-[20px] left-[65px] right-4 pointer-events-none z-10 italic truncate"
            style={{ color: 'var(--color-text-4)', fontFamily: "'JetBrains Mono', 'Fira Code', monospace", fontSize: `${fontSize}px` }}
          >
            // start typing, or invite someone to join you
          </div>
        )}

        {editorError ? (
          <div className="h-full flex items-center justify-center p-6">
            <div className="max-w-sm w-full rounded-lg p-5 text-center space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              <AlertTriangle size={20} className="mx-auto" style={{ color: 'var(--color-error)' }} />
              <div className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                Editor failed to load
              </div>
              <p className="text-xs" style={{ color: 'var(--color-text-3)' }}>
                {editorError}
              </p>
              <button
                type="button"
                onClick={() => {
                  setMonacoLoaded(false)
                  setRetryCount(c => c + 1)
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer border-none"
                style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)' }}
              >
                <RefreshCw size={12} /> Retry
              </button>
            </div>
          </div>
        ) : !monacoLoaded ? (
          <div className="h-full flex items-center justify-center text-xs" style={{ color: 'var(--color-text-3)', fontFamily: 'var(--font-ui)' }}>
            Initializing local editor...
          </div>
        ) : (
          <Editor
            key={`monaco-${retryCount}`}
            height="100%"
            language={language}
            theme="collabos-dark"
            loading={<div className="h-full flex items-center justify-center text-xs" style={{ color: 'var(--color-text-3)' }}>Preparing editor...</div>}
            beforeMount={(monaco) => {
              monaco.editor.defineTheme('collabos-dark', {
                base: 'vs-dark',
                inherit: true,
                rules: [],
                colors: {
                  'editor.background': '#00000000',
                  'editor.lineHighlightBackground': '#14141400',
                  'editorLineNumber.activeForeground': '#ffffff',
                }
              })
            }}
            onMount={handleMount}
            options={{
              readOnly: isReadOnly,
              minimap: { enabled: false },
              glyphMargin: true,
              fontSize,
              fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
              padding: { top: 20 },
              smoothScrolling: true,
              cursorBlinking: 'smooth',
              cursorSmoothCaretAnimation: 'on',
              renderLineHighlight: 'gutter',
              scrollBeyondLastLine: false,
              lineHeight: 1.7,
              letterSpacing: 0.3,
              multiCursorModifier: 'alt',
              automaticLayout: true,
            }}
          />
        )}
      </div>
    </div>
  )
}

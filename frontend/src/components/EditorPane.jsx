import { Editor } from '@monaco-editor/react'
import { MonacoBinding } from 'y-monaco'
import { useRef, useEffect, useState, useCallback } from 'react'
import { useRoom } from '../context/RoomContext'

import prettier from 'prettier/standalone'
import babelPlugin from 'prettier/plugins/babel'
import estreePlugin from 'prettier/plugins/estree'
import htmlPlugin from 'prettier/plugins/html'
import cssPlugin from 'prettier/plugins/postcss'
import markdownPlugin from 'prettier/plugins/markdown'

export default function EditorPane() {
  const { activeFileId, files, getFileContent, provider, followingId, setFollowingId, userName, isHost, modeConfig, yMeta } = useRoom()
  const editorRef = useRef(null)
  const bindingRef = useRef(null)
  const [editorReady, setEditorReady] = useState(false)
  const [isEmpty, setIsEmpty] = useState(true)
  const [showHeatmap, setShowHeatmap] = useState(false)
  
  const showHeatmapRef = useRef(showHeatmap)
  useEffect(() => { showHeatmapRef.current = showHeatmap }, [showHeatmap])

  // Need a ref to trigger re-decorations when heatmap is toggled
  const updateDecorationsRef = useRef(null)
  useEffect(() => {
    if (updateDecorationsRef.current) updateDecorationsRef.current()
  }, [showHeatmap])

  const activeFile = files.find(f => f.id === activeFileId)
  const language = activeFile?.language || 'plaintext'

  // Refs for event handlers
  const isHostRef = useRef(isHost)
  const modeConfigRef = useRef(modeConfig)
  useEffect(() => { isHostRef.current = isHost }, [isHost])
  useEffect(() => { modeConfigRef.current = modeConfig }, [modeConfig])

  // Track explicit write access from yMeta for Teaching mode
  const [hasExplicitWrite, setHasExplicitWrite] = useState(false)
  useEffect(() => {
    if (!provider || !provider.awareness.clientID) return
    const updateWriteAccess = () => {
      setHasExplicitWrite(yMeta.get(`write_access_${provider.awareness.clientID}`) === true)
    }
    updateWriteAccess()
    yMeta.observe(updateWriteAccess)
    return () => yMeta.unobserve(updateWriteAccess)
  }, [yMeta, provider])

  const isReadOnly = modeConfig.defaultWriteAccess === false ? (!isHost && !hasExplicitWrite) : false

  const handleMount = useCallback((editor, monacoInstance) => {
    editorRef.current = editor
    setEditorReady(true)
    setIsEmpty(editor.getModel()?.getValue() === '')

    editor.onDidChangeCursorPosition((e) => {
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
        // Block paste (Cmd/Ctrl + V)
        if (e.keyCode === monacoInstance.KeyCode.KeyV && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          e.stopPropagation()
          // Optionally trigger a toast
          window.dispatchEvent(new CustomEvent('toast', { detail: { message: 'Pasting is disabled in Interview mode', type: 'error' } }))
        }
      }
    })

    let typingTimeout
    editor.onDidChangeModelContent(() => {
      setIsEmpty(editor.getModel()?.getValue() === '')
      if (provider && provider.awareness) {
        const state = provider.awareness.getLocalState()
        provider.awareness.setLocalStateField('user', {
          ...state?.user,
          status: 'typing',
          lastActivity: Date.now(),
          handRaised: false // auto-clear on activity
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

    // Format on save (Cmd/Ctrl + S)
    editor.addCommand(window.monaco?.KeyMod.CtrlCmd | window.monaco?.KeyCode.KeyS, async () => {
      const model = editor.getModel()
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

        if (parser) {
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
          }
        }
      } catch (err) {
        console.error('Format failed:', err)
      }
    })
  }, [provider])

  // Reset editorReady on file switch to prevent stale ref issues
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

    // Destroy previous binding
    if (bindingRef.current) {
      bindingRef.current.destroy()
      bindingRef.current = null
    }

    const yText = getFileContent(activeFileId)
    if (!yText) {
      console.warn('No Y.Text found for file:', activeFileId)
      return
    }

    // Update language on the current model
    const model = editor.getModel()
    if (model && window.monaco) {
      window.monaco.editor.setModelLanguage(model, language)
    }

    // Small delay to ensure Yjs state and model are ready after file creation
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

        let decorationsCollection = null
        if (window.monaco) {
          decorationsCollection = editor.createDecorationsCollection()
        }

        const updateDecorations = () => {
          if (!decorationsCollection || !yText.doc || !editorRef.current) return
          const delta = yText.toDelta()
          const decorations = []
          const now = Date.now()
          
          let currentLine = 1
          let currentCol = 1
          const lineMap = new Map()
          
          delta.forEach(op => {
            if (typeof op.insert === 'string') {
              const parts = op.insert.split('\n')
              const author = op.attributes?.author
              const time = op.attributes?.time
              
              for (let i = 0; i < parts.length; i++) {
                if (i > 0) {
                  currentLine++
                  currentCol = 1
                }
                const text = parts[i]
                if (text.length > 0) {
                  if (author || time) {
                    if (!lineMap.has(currentLine)) lineMap.set(currentLine, { authors: new Set(), maxTime: 0 })
                    const l = lineMap.get(currentLine)
                    if (author) l.authors.add(author)
                    if (time) l.maxTime = Math.max(l.maxTime, time)
                  }
                  
                  if (showHeatmapRef.current && time) {
                    const age = now - time
                    // heat index from 10 (recent) down to 2 (old, e.g. > 1 hour)
                    const opacityIndex = Math.max(2, Math.floor(10 - (age / (3600000 / 8)))) 
                    decorations.push({
                      range: new window.monaco.Range(currentLine, currentCol, currentLine, currentCol + text.length),
                      options: { inlineClassName: `heatmap-${opacityIndex}` }
                    })
                  }
                  currentCol += text.length
                }
              }
            }
          })
          
          lineMap.forEach((data, lineIdx) => {
            const authorsStr = Array.from(data.authors).join(', ')
            const age = now - data.maxTime
            let timeStr = ''
            if (age < 60000) timeStr = `${Math.floor(age/1000)}s ago`
            else if (age < 3600000) timeStr = `${Math.floor(age/60000)}m ago`
            else if (age < 86400000) timeStr = `${Math.floor(age/3600000)}h ago`
            else timeStr = `${Math.floor(age/86400000)}d ago`
            
            decorations.push({
              range: new window.monaco.Range(lineIdx, 1, lineIdx, 1),
              options: {
                isWholeLine: false,
                glyphMarginClassName: 'blame-glyph',
                glyphMarginHoverMessage: { value: `**${authorsStr}** • ${timeStr}` }
              }
            })
          })
          
          decorationsCollection.set(decorations)
        }

        updateDecorationsRef.current = updateDecorations

        const observeFn = (event, transaction) => {
          if (transaction.local) {
            let offset = 0
            event.changes.delta.forEach(op => {
              if (op.retain) offset += op.retain
              if (op.insert) {
                const len = typeof op.insert === 'string' ? op.insert.length : 1
                const currentOffset = offset
                setTimeout(() => {
                  if (yText.doc) {
                    yText.format(currentOffset, len, { author: userName, time: Date.now() })
                  }
                }, 0)
                offset += len
              }
            })
          }
          updateDecorations()
        }
        
        yText.observe(observeFn)
        updateDecorations()

        // Refresh relative times and heatmap every 10 seconds
        const intervalId = setInterval(updateDecorations, 10000)

        // Store cleanup to execute on unmount
        bindingRef.current._cleanupBlame = () => {
          yText.unobserve(observeFn)
          clearInterval(intervalId)
          updateDecorationsRef.current = null
        }

      } catch (err) {
        console.error('MonacoBinding failed:', err)
      }
    }, 50)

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

    const updateAwareness = () => {
      setAwarenessStates(new Map(provider.awareness.getStates()))
    }
    provider.awareness.on('change', updateAwareness)
    updateAwareness()

    return () => {
      provider.awareness.off('change', updateAwareness)
    }
  }, [provider])

  // Viewport sync for Follow-me feature
  useEffect(() => {
    if (!followingId || !provider || !editorRef.current || !editorReady) return

    const editor = editorRef.current
    let isAutoScrolling = false

    const handleAwarenessChange = () => {
      const followedState = provider.awareness.getStates().get(followingId)
      if (!followedState || !followedState.user) return

      // Sync viewport if in same file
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

  // Generate dynamic CSS for cursors
  const cursorCss = Array.from(awarenessStates.entries())
    .map(([clientId, state]) => {
      if (!state.user || !state.user.color) return ''
      return `
        .yRemoteSelection-${clientId} {
          background-color: ${state.user.color}40; /* 25% opacity */
        }
        .yRemoteSelectionHead-${clientId} {
          position: absolute;
          border-left: 2px solid ${state.user.color};
          border-top: 2px solid ${state.user.color};
          border-bottom: 2px solid ${state.user.color};
          height: 100%;
          box-sizing: border-box;
          transition: left 0.1s linear, top 0.1s linear;
        }
        .yRemoteSelectionHead-${clientId}::after {
          position: absolute;
          content: '${state.user.username || 'Anonymous'}';
          border: 1px solid ${state.user.color};
          border-radius: 4px;
          border-bottom-left-radius: 0;
          background-color: ${state.user.color};
          color: #fff;
          font-family: var(--font-ui), sans-serif;
          font-size: 11px;
          font-weight: 600;
          padding: 2px 6px;
          top: -20px;
          left: -2px;
          white-space: nowrap;
          pointer-events: none;
          z-index: 10;
          opacity: 0;
          transition: opacity 0.3s ease-in-out;
          transition-delay: 1.5s;
        }
        /* Fade out nametag when not active (hover to see or while moving) */
        .yRemoteSelectionHead-${clientId}:hover::after,
        .yRemoteSelectionHead-${clientId}.moving::after {
          opacity: 1;
          transition-delay: 0s;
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
      opacity: 0.5;
      transition: opacity 0.2s;
    }
    .blame-glyph:hover {
      opacity: 1;
      border-left-color: var(--color-accent);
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
        style={{
          background: 'var(--color-bg)',
          fontFamily: 'var(--font-ui)',
        }}
      >
        <div className="text-center space-y-2">
          <div
            style={{ fontFamily: 'var(--font-display)', fontSize: '28px', fontWeight: 700, color: 'var(--color-text-3)', letterSpacing: '-0.02em' }}
          >
            CollabOS
          </div>
          <p style={{ color: 'var(--color-text-3)', fontSize: '12px' }}>
            Select a file to start editing
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex-1 relative editor-wrapper-bg">
      <style>{cursorCss}</style>
      <style>{globalCss}</style>
      
      {isEmpty && (
        <div 
          className="absolute top-[20px] left-[65px] pointer-events-none z-10 italic"
          style={{ color: 'var(--color-text-4)', fontFamily: "'JetBrains Mono', 'Fira Code', monospace", fontSize: '15px' }}
        >
          // start typing, or invite someone to join you
        </div>
      )}

      {followingId && (
        <div 
          className="absolute top-[20px] left-1/2 -translate-x-1/2 z-50 px-3 py-1.5 rounded-full cursor-pointer shadow-lg flex items-center gap-2 transition-all hover:scale-105 active:scale-95 border"
          style={{ background: 'var(--color-surface)', borderColor: 'var(--color-accent-border)', color: 'var(--color-text-1)', fontSize: '11px', fontFamily: 'var(--font-ui)', fontWeight: 500 }}
          onClick={() => setFollowingId(null)}
        >
          <div className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: 'var(--color-accent)' }} />
          Following {awarenessStates.get(followingId)?.user?.username || 'user'} — click to stop
        </div>
      )}
      
      {/* Heatmap Toggle */}
      <button 
        onClick={() => setShowHeatmap(p => !p)}
        className="absolute top-[20px] right-[20px] z-50 px-2.5 py-1 rounded-md transition-colors"
        style={{ 
          background: showHeatmap ? 'var(--color-accent-muted)' : 'var(--color-surface)', 
          border: `1px solid ${showHeatmap ? 'var(--color-accent-border)' : 'var(--color-border)'}`,
          color: showHeatmap ? 'var(--color-accent)' : 'var(--color-text-3)',
          fontSize: '11px',
          fontFamily: 'var(--font-ui)'
        }}
      >
        🔥 Heatmap {showHeatmap ? 'On' : 'Off'}
      </button>

      <Editor
        height="100%"
        language={language}
        theme="collabos-dark"
        beforeMount={(monaco) => {
          monaco.editor.defineTheme('collabos-dark', {
            base: 'vs-dark',
            inherit: true,
            rules: [],
            colors: {
              'editor.background': '#00000000', /* transparent to show background grid */
              'editor.lineHighlightBackground': '#14141400', /* make line highlight subtle/transparent if needed */
              'editorLineNumber.activeForeground': '#ffffff',
            }
          })
        }}
        onMount={handleMount}
        options={{
          readOnly: isReadOnly,
          minimap: { enabled: false },
          glyphMargin: true,
          fontSize: parseInt(localStorage.getItem('collabos-font-size') || '15'),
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
    </div>
  )
}

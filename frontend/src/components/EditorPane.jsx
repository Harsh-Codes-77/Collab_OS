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
  const { activeFileId, files, getFileContent, provider } = useRoom()
  const editorRef = useRef(null)
  const bindingRef = useRef(null)
  const [editorReady, setEditorReady] = useState(false)
  const [isEmpty, setIsEmpty] = useState(true)

  const activeFile = files.find(f => f.id === activeFileId)
  const language = activeFile?.language || 'plaintext'

  const handleMount = useCallback((editor) => {
    editorRef.current = editor
    setEditorReady(true)
    setIsEmpty(editor.getModel()?.getValue() === '')

    editor.onDidChangeCursorPosition((e) => {
      window.dispatchEvent(new CustomEvent('collabos-cursor', {
        detail: { line: e.position.lineNumber, column: e.position.column }
      }))
    })

    let typingTimeout
    editor.onDidChangeModelContent(() => {
      setIsEmpty(editor.getModel()?.getValue() === '')
      if (provider && provider.awareness) {
        const currentState = provider.awareness.getLocalState()
        if (!currentState?.user?.typing) {
          provider.awareness.setLocalStateField('user', {
            ...currentState.user,
            typing: true
          })
        }
        clearTimeout(typingTimeout)
        typingTimeout = setTimeout(() => {
          const state = provider.awareness.getLocalState()
          if (state && state.user) {
            provider.awareness.setLocalStateField('user', {
              ...state.user,
              typing: false
            })
          }
        }, 1500)
      }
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
      } catch (err) {
        console.error('MonacoBinding failed:', err)
      }
    }, 50)

    return () => {
      clearTimeout(timer)
      if (bindingRef.current) {
        bindingRef.current.destroy()
        bindingRef.current = null
      }
    }
  }, [activeFileId, editorReady, provider, getFileContent, language])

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
          minimap: { enabled: false },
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

import { useState, useCallback, useEffect, useRef } from 'react'
import { useRoom } from '../context/RoomContext'
import { SUPPORTED_LANGUAGES } from '../utils/helpers'
import { Play, Terminal, X, Clock, Loader2, Lock, Minus, Plus, Keyboard } from 'lucide-react'
import gsap from 'gsap'

const EXECUTABLE_LANGUAGES = ['javascript', 'typescript', 'python', 'c', 'cpp']

export default function OutputConsole({ isOpen, onClose, onToggle }) {
  const {
    mainSocket, activeFileId, files, getFileContent, connected,
    isReadOnly, executionAvailable = true, setFileLanguage, fontSize, setFontSize
  } = useRoom()
  const [output, setOutput] = useState(null)
  const [running, setRunning] = useState(false)
  const [stdin, setStdin] = useState('')
  const [showStdin, setShowStdin] = useState(false)
  const [cursorPos, setCursorPos] = useState({ line: 1, column: 1 })
  const consoleRef = useRef(null)

  const activeFile = files.find(f => f.id === activeFileId)
  const language = activeFile?.language || 'plaintext'
  const canRun = executionAvailable && EXECUTABLE_LANGUAGES.includes(language) && !isReadOnly

  useEffect(() => {
    const handler = (e) => setCursorPos(e.detail)
    window.addEventListener('collabos-cursor', handler)
    return () => window.removeEventListener('collabos-cursor', handler)
  }, [])

  useEffect(() => {
    if (consoleRef.current) {
      gsap.killTweensOf(consoleRef.current)
      if (isOpen) {
        gsap.to(consoleRef.current, { height: 220, duration: 0.25, ease: 'back.out(1.2)' })
      } else {
        gsap.to(consoleRef.current, { height: 0, duration: 0.2, ease: 'power2.in' })
      }
    }
  }, [isOpen])

  const handleRun = useCallback(async () => {
    if (!activeFileId || !canRun || running) return
    const yText = getFileContent(activeFileId)
    if (!yText) return

    const code = yText.toString()
    if (!code.trim()) {
      setOutput({ stdout: '', stderr: 'No code to execute.', exitCode: 1, executionTime: 0 })
      if (!isOpen) onToggle()
      return
    }
    const needsStdinHint = !stdin.trim() && /\b(prompt|confirm|input|scanf|cin\s*>>|readline)\b/.test(code)

    setRunning(true)
    if (!isOpen) onToggle()
    setOutput(null)

    if (!mainSocket || !mainSocket.connected) {
      setOutput({ stdout: '', stderr: 'Not connected to server.', exitCode: 1, executionTime: 0 })
      setRunning(false)
      return
    }

    let hasResponded = false
    const timeoutId = setTimeout(() => {
      if (hasResponded) return
      hasResponded = true
      setRunning(false)
      setOutput({ stdout: '', stderr: 'Execution timed out.', exitCode: 1, executionTime: 30000 })
    }, 30000)

    mainSocket.emit('execute', { code, language, stdin }, (result) => {
      if (hasResponded) return
      hasResponded = true
      clearTimeout(timeoutId)
      setOutput(result ? { ...result, needsStdinHint } : result)
      setRunning(false)
    })
  }, [activeFileId, canRun, running, getFileContent, mainSocket, language, stdin, isOpen, onToggle])

  useEffect(() => {
    const onRunEvent = () => handleRun()
    window.addEventListener('collabos-run-code', onRunEvent)
    return () => window.removeEventListener('collabos-run-code', onRunEvent)
  }, [handleRun])

  return (
    <>
      <div
        className="flex items-center gap-2 px-3 py-1.5 shrink-0 overflow-x-auto whitespace-nowrap"
        style={{
          background: 'var(--color-bg)',
          borderTop: '1px solid var(--color-border)',
          fontFamily: 'var(--font-ui)',
          position: 'relative',
          zIndex: 30,
        }}
      >
        <button
          onClick={handleRun}
          disabled={!canRun || running}
          title={!executionAvailable ? 'Code execution is not available' : isReadOnly ? 'Execution disabled in read-only mode' : (!EXECUTABLE_LANGUAGES.includes(language) ? `Cannot run ${language}` : 'Run active file')}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed transition-transform active:scale-95"
          style={{
            background: canRun && !running ? 'var(--color-teal-muted)' : 'var(--color-surface)',
            border: `1px solid ${canRun && !running ? 'var(--color-teal-border)' : 'var(--color-border)'}`,
            color: canRun && !running ? 'var(--color-teal)' : 'var(--color-text-3)',
            fontSize: '12px',
            fontWeight: 500,
          }}
          aria-label="Run code"
        >
          {running ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
          {running ? 'Running...' : 'Run'}
        </button>

        <div className="w-px h-4 mx-1" style={{ background: 'var(--color-border)' }} />

        <div className="flex items-center gap-1.5">
          <span
            className="w-1.5 h-1.5 rounded-full"
            style={{
              background: connected ? 'var(--color-teal)' : 'var(--color-danger)',
              boxShadow: connected ? '0 0 4px var(--color-teal)' : 'none'
            }}
          />
          <span style={{ fontSize: '11px', color: connected ? 'var(--color-text-5)' : 'var(--color-text-4)' }}>
            {connected ? 'Synced' : 'Connecting...'}
          </span>
        </div>

        {!executionAvailable && (
          <span className="pill pill--danger" style={{ fontSize: '10px', padding: '1px 6px' }}>
            Code execution is not available
          </span>
        )}

        {isReadOnly && (
          <span className="pill pill--danger" style={{ fontSize: '10px', padding: '1px 6px' }}>
            <Lock size={9} /> Read-only
          </span>
        )}

        <div className="ml-auto flex items-center gap-2.5" style={{ fontSize: '11px', color: 'var(--color-text-3)' }}>
          {/* Font size controls */}
          <div className="hidden sm:flex items-center gap-1 px-1.5 py-0.5 rounded" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <button onClick={() => setFontSize(fontSize - 1)} className="cursor-pointer hover:text-white bg-transparent border-none p-0.5" title="Decrease font size" aria-label="Decrease font size">
              <Minus size={10} />
            </button>
            <span style={{ fontSize: '10px', minWidth: 26, textAlign: 'center' }}>{fontSize}px</span>
            <button onClick={() => setFontSize(fontSize + 1)} className="cursor-pointer hover:text-white bg-transparent border-none p-0.5" title="Increase font size" aria-label="Increase font size">
              <Plus size={10} />
            </button>
          </div>

          {/* Language override selector */}
          {activeFile && (
            <select
              value={activeFile.language || 'plaintext'}
              disabled={isReadOnly}
              onChange={(e) => setFileLanguage(activeFile.id, e.target.value)}
              className="rounded px-1.5 py-0.5 uppercase tracking-wider outline-none cursor-pointer disabled:opacity-50"
              style={{
                background: 'var(--color-surface)',
                border: '1px solid var(--color-border)',
                color: 'var(--color-text-4)',
                fontSize: '10px',
              }}
              aria-label="Language mode"
            >
              {SUPPORTED_LANGUAGES.map(lang => (
                <option key={lang} value={lang}>{lang}</option>
              ))}
            </select>
          )}

          <span className="hidden sm:inline whitespace-nowrap shrink-0" style={{ fontVariantNumeric: 'tabular-nums' }}>
            Ln {cursorPos.line}, Col {cursorPos.column}
          </span>

          <button
            onClick={() => setShowStdin(s => !s)}
            className="flex items-center gap-1 px-2 py-1 rounded-md cursor-pointer transition-colors hover:bg-white/5 shrink-0"
            style={{
              color: showStdin || stdin ? 'var(--color-accent)' : 'var(--color-text-3)',
              background: showStdin ? 'var(--color-accent-muted)' : 'transparent',
              border: 'none',
            }}
            title="Toggle Stdin input"
          >
            <Keyboard size={11} />
            <span className="hidden sm:inline">Stdin</span>
          </button>

          <button
            onClick={onToggle}
            className="flex items-center gap-1.5 px-2 py-1 rounded-md cursor-pointer transition-colors hover:bg-white/5 active:scale-95 shrink-0"
            style={{
              color: isOpen ? 'var(--color-text)' : 'var(--color-text-3)',
              background: isOpen ? 'var(--color-surface)' : 'transparent',
              border: 'none',
            }}
            aria-label="Toggle output console"
          >
            <Terminal size={12} />
            <span className="hidden sm:inline">Console</span>
          </button>
        </div>
      </div>

      {/* Stdin Bar */}
      {showStdin && (
        <div className="px-3 py-1.5 flex items-center gap-2 shrink-0" style={{ background: 'var(--color-surface)', borderTop: '1px solid var(--color-border)' }}>
          <span className="eyebrow" style={{ fontSize: '9px', whiteSpace: 'nowrap' }}>Stdin:</span>
          <textarea
            rows={1}
            value={stdin}
            onChange={(e) => setStdin(e.target.value)}
            placeholder="Input passed to program stdin (supports multiline)..."
            className="flex-1 bg-transparent outline-none font-mono resize-none"
            style={{ fontSize: '11px', color: 'var(--color-text)', padding: '2px 4px' }}
          />
          {stdin && (
            <button onClick={() => setStdin('')} className="text-[10px] cursor-pointer px-1.5 py-0.5 rounded" style={{ color: 'var(--color-text-3)', background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
              Clear
            </button>
          )}
        </div>
      )}

      {/* Output panel */}
      <div
        ref={consoleRef}
        className="flex flex-col overflow-hidden h-0"
        style={{
          background: 'var(--color-bg)',
          borderTop: isOpen ? '1px solid var(--color-border)' : 'none',
        }}
      >
        <div className="flex items-center gap-2.5 px-3 py-1.5 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
          <div className="terminal-dots">
            <span className="dot-red" style={{ width: 8, height: 8 }} />
            <span className="dot-yellow" style={{ width: 8, height: 8 }} />
            <span className="dot-green" style={{ width: 8, height: 8 }} />
          </div>
          <span style={{ fontSize: '11px', color: 'var(--color-text-2)', fontWeight: 500 }}>Output</span>
          {output && (
            <span
              className={`pill ${output.exitCode === 0 ? 'pill--success' : 'pill--danger'}`}
              style={{ fontSize: '9px', padding: '1px 5px' }}
            >
              exit: {output.exitCode}
            </span>
          )}
          {output?.executionTime != null && (
            <span className="flex items-center gap-1" style={{ fontSize: '10px', color: 'var(--color-text-3)' }}>
              <Clock size={9} /> {output.executionTime}ms
            </span>
          )}
          <div className="flex items-center gap-2 ml-auto">
            <button
              onClick={(e) => { e.stopPropagation(); setOutput(null) }}
              className="px-2 py-0.5 rounded cursor-pointer hover:bg-white/10 transition-colors"
              style={{ fontSize: '11px', color: 'var(--color-text-2)', background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
              aria-label="Clear output"
            >
              Clear
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); onClose() }}
              className="p-1 rounded cursor-pointer hover:bg-white/10 transition-colors"
              style={{ color: 'var(--color-text-2)', background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
              aria-label="Close console"
            >
              <X size={13} />
            </button>
          </div>
        </div>

        <div
          className="flex-1 overflow-auto px-3 py-2"
          style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', lineHeight: 1.6 }}
        >
          {running && (
            <div className="flex items-center gap-2" style={{ color: 'var(--color-text-3)' }}>
              <Loader2 size={13} className="animate-spin" />
              Executing {language}...
            </div>
          )}
          {!running && !output && (
            <span style={{ color: 'var(--color-text-3)' }}>
              Run JS, TS, Python, C, or C++20 code to see output here.
            </span>
          )}
          {language === 'typescript' && (
            <div className="mb-1.5 text-[11px]" style={{ color: 'var(--color-text-3)' }}>
              Types are not checked, code is only run.
            </div>
          )}
          {output && (
            <>
              <div style={{ color: 'var(--color-accent)' }}>
                $ {language === 'python' ? 'python3' : language === 'cpp' ? 'g++ && ./main.out' : language === 'c' ? 'gcc && ./main.out' : 'node'} {activeFile?.name || 'script'}
              </div>
              {output.needsStdinHint && (
                <div className="my-1 px-2 py-1 rounded text-[11px] flex flex-wrap items-center justify-between gap-2" style={{ background: 'rgba(240, 195, 90, 0.1)', border: '1px solid rgba(240, 195, 90, 0.3)', color: '#f0c35a' }}>
                  <span>Tip: Your code calls interactive input (`prompt` / `input` / `scanf`). Add lines in Stdin above to supply values.</span>
                  <button
                    type="button"
                    onClick={() => setShowStdin(true)}
                    className="px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer bg-transparent"
                    style={{ border: '1px solid rgba(240, 195, 90, 0.4)', color: '#f0c35a' }}
                  >
                    Open Stdin
                  </button>
                </div>
              )}
              {output.stdout && (
                <pre style={{ color: 'var(--color-teal)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                  {output.stdout}
                </pre>
              )}
              {output.stderr && (
                <pre style={{ color: 'var(--color-error)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', marginTop: output.stdout ? 4 : 0 }}>
                  {output.stderr}
                </pre>
              )}
              {output.compileFailed && output.warnings && output.warnings !== output.stderr && (
                <pre style={{ color: '#f0c35a', whiteSpace: 'pre-wrap', wordBreak: 'break-word', marginTop: 4 }}>
                  {output.warnings}
                </pre>
              )}
              {output.error && (
                <pre style={{ color: 'var(--color-error)', whiteSpace: 'pre-wrap' }}>
                  {output.error}
                </pre>
              )}
              {output.exitCode === 0 && (
                <div style={{ color: 'var(--color-teal)', marginTop: 4 }}>✓ Process exited successfully</div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  )
}

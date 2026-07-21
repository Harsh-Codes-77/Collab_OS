import { useState, useCallback, useEffect, useRef } from 'react'
import { useRoom } from '../context/RoomContext'
import { Play, Terminal, X, Clock, Loader2 } from 'lucide-react'
import gsap from 'gsap'

const SUPPORTED_LANGUAGES = ['javascript', 'typescript', 'python']

export default function OutputConsole({ isOpen, onClose, onToggle }) {
  const { mainSocket, activeFileId, files, getFileContent, connected } = useRoom()
  const [output, setOutput] = useState(null)
  const [running, setRunning] = useState(false)
  const [cursorPos, setCursorPos] = useState({ line: 1, column: 1 })
  const consoleRef = useRef(null)

  const activeFile = files.find(f => f.id === activeFileId)
  const language = activeFile?.language || 'plaintext'
  const canRun = SUPPORTED_LANGUAGES.includes(language)

  useEffect(() => {
    const handler = (e) => setCursorPos(e.detail)
    window.addEventListener('collabos-cursor', handler)
    return () => window.removeEventListener('collabos-cursor', handler)
  }, [])

  useEffect(() => {
    if (consoleRef.current) {
      gsap.killTweensOf(consoleRef.current)
      if (isOpen) {
        gsap.to(consoleRef.current, { height: 200, duration: 0.25, ease: 'back.out(1.2)' })
      } else {
        gsap.to(consoleRef.current, { height: 0, duration: 0.2, ease: 'power2.in' })
      }
    }
  }, [isOpen])

  const handleRun = useCallback(async () => {
    console.log('Run clicked', { activeFileId, canRun, running })
    if (!activeFileId || !canRun || running) return

    const yText = getFileContent(activeFileId)
    if (!yText) return

    const code = yText.toString()
    if (!code.trim()) {
      setOutput({ stdout: '', stderr: 'No code to execute.', exitCode: 1, executionTime: 0 })
      if (!isOpen) onToggle()
      return
    }

    setRunning(true)
    if (!isOpen) onToggle()
    setOutput(null)

    if (!mainSocket) {
      setOutput({ stdout: '', stderr: 'Not connected to server.', exitCode: 1, executionTime: 0 })
      setRunning(false)
      return
    }

    console.log('Emitting execute event...')
    
    // Fallback timeout just in case
    let hasResponded = false
    const timeoutId = setTimeout(() => {
      if (hasResponded) return
      console.warn('Execution timed out client-side')
      hasResponded = true
      setRunning(false)
      setOutput({ stdout: '', stderr: 'Execution timed out.', exitCode: 1, executionTime: 30000 })
    }, 30000)

    mainSocket.emit('execute', { code, language }, (result) => {
      if (hasResponded) return
      hasResponded = true
      clearTimeout(timeoutId)
      console.log('Received execution result via callback', result)
      setOutput(result)
      setRunning(false)
    })
  }, [activeFileId, canRun, running, getFileContent, mainSocket, language, isOpen, onToggle])

  return (
    <>
      {/* Run toolbar / Status Bar */}
      <div
        className="flex items-center gap-2 px-3 py-1.5 shrink-0"
        style={{
          background: 'var(--color-bg)',
          borderTop: '1px solid var(--color-border)',
          fontFamily: 'var(--font-ui)',
          position: 'relative',
          zIndex: 50,
        }}
      >
        <button
          onClick={handleRun}
          disabled={!canRun || running}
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

        {/* Connection Status */}
        <div className="flex items-center gap-1.5">
          <span 
            className="w-1.5 h-1.5 rounded-full" 
            style={{ 
              background: connected ? 'var(--color-success)' : 'var(--color-danger)',
              boxShadow: connected ? '0 0 4px var(--color-success)' : 'none'
            }} 
          />
          <span style={{ fontSize: '11px', color: connected ? 'var(--color-text-5)' : 'var(--color-text-4)' }}>
            {connected ? 'Synced' : 'Offline'}
          </span>
        </div>

        <div className="ml-auto flex items-center gap-3" style={{ fontSize: '11px', color: 'var(--color-text-3)' }}>
          {activeFile && (
            <span className="uppercase tracking-wider">{activeFile.language}</span>
          )}
          
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>
            Ln {cursorPos.line}, Col {cursorPos.column}
          </span>

          <button
            onClick={onToggle}
            className="flex items-center gap-1.5 px-2 py-1 rounded-md cursor-pointer transition-colors hover:bg-white/5 active:scale-95"
            style={{
              color: isOpen ? 'var(--color-text)' : 'var(--color-text-3)',
              background: isOpen ? 'var(--color-surface)' : 'transparent',
              border: 'none',
            }}
            aria-label="Toggle output console"
          >
            <Terminal size={12} />
            Console
          </button>
        </div>
      </div>

      {/* Output panel — terminal style drawer */}
      <div
        ref={consoleRef}
        className="flex flex-col overflow-hidden h-0"
        style={{
          background: 'var(--color-bg)',
          borderTop: isOpen ? '1px solid var(--color-border)' : 'none',
        }}
      >
          {/* Console header with traffic lights */}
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
            <div className="flex items-center gap-2 ml-auto" style={{ pointerEvents: 'auto', zIndex: 50 }}>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  console.log('Clear clicked')
                  setOutput(null)
                }}
                className="px-2 py-1 rounded cursor-pointer hover:bg-white/10 active:bg-white/20 transition-colors relative z-50"
                style={{ fontSize: '11px', color: 'var(--color-text-2)', background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
                aria-label="Clear output"
              >
                Clear
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  console.log('Close clicked')
                  onClose()
                }}
                className="p-1 rounded cursor-pointer hover:bg-white/10 active:bg-white/20 transition-colors relative z-50"
                style={{ color: 'var(--color-text-2)', background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
                aria-label="Close console"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {/* Output content — color-coded terminal */}
          <div
            className="flex-1 overflow-auto px-3 py-2"
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: '12px',
              lineHeight: 1.6,
            }}
          >
            {running && (
              <div className="flex items-center gap-2" style={{ color: 'var(--color-text-3)' }}>
                <Loader2 size={13} className="animate-spin" />
                Executing...
              </div>
            )}
            {!running && !output && (
              <span style={{ color: 'var(--color-text-3)' }}>
                Run code to see output here.
              </span>
            )}
            {output && (
              <>
                {/* Echo the command in blue */}
                <div style={{ color: 'var(--color-accent)' }}>
                  $ {language === 'python' ? 'python3' : 'node'} {activeFile?.name || 'script'}
                </div>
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

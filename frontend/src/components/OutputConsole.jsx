import { useState, useCallback } from 'react'
import { useRoom } from '../context/RoomContext'
import { Play, Terminal, X, Clock, Loader2 } from 'lucide-react'

const SUPPORTED_LANGUAGES = ['javascript', 'typescript', 'python']

export default function OutputConsole({ isOpen, onClose, onToggle }) {
  const { mainSocket, activeFileId, files, getFileContent } = useRoom()
  const [output, setOutput] = useState(null)
  const [running, setRunning] = useState(false)

  const activeFile = files.find(f => f.id === activeFileId)
  const language = activeFile?.language || 'plaintext'
  const canRun = SUPPORTED_LANGUAGES.includes(language)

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

    setRunning(true)
    if (!isOpen) onToggle()
    setOutput(null)

    if (!mainSocket) {
      setOutput({ stdout: '', stderr: 'Not connected to server.', exitCode: 1, executionTime: 0 })
      setRunning(false)
      return
    }

    mainSocket.emit('execute', { code, language })

    const handleResult = (result) => {
      setOutput(result)
      setRunning(false)
      mainSocket.off('execution-result', handleResult)
    }

    mainSocket.on('execution-result', handleResult)

    setTimeout(() => {
      mainSocket.off('execution-result', handleResult)
      setRunning(false)
      setOutput(prev => prev || { stdout: '', stderr: 'Execution timed out.', exitCode: 1, executionTime: 30000 })
    }, 30000)
  }, [activeFileId, canRun, running, getFileContent, mainSocket, language, isOpen, onToggle])

  return (
    <>
      {/* Run toolbar */}
      <div
        className="flex items-center gap-2 px-3 py-1.5 shrink-0"
        style={{
          background: 'var(--color-bg)',
          borderTop: '1px solid var(--color-border)',
          fontFamily: 'var(--font-ui)',
        }}
      >
        <button
          onClick={handleRun}
          disabled={!canRun || running}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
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

        {!canRun && activeFile && (
          <span style={{ fontSize: '11px', color: 'var(--color-text-3)' }}>
            Not available for {activeFile.language}
          </span>
        )}

        <div className="ml-auto flex items-center gap-2">
          <button
            onClick={onToggle}
            className="flex items-center gap-1.5 px-2 py-1 rounded-md cursor-pointer"
            style={{
              color: isOpen ? 'var(--color-text-4)' : 'var(--color-text-3)',
              fontSize: '11px',
              background: 'none',
              border: 'none',
            }}
            aria-label="Toggle output console"
          >
            <Terminal size={12} />
            Console
          </button>
        </div>
      </div>

      {/* Output panel — terminal style */}
      {isOpen && (
        <div
          className="flex flex-col"
          style={{
            height: 200,
            background: 'var(--color-bg)',
            borderTop: '1px solid var(--color-border)',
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
            <div className="flex items-center gap-1 ml-auto">
              <button onClick={() => setOutput(null)} className="px-1.5 py-0.5 rounded cursor-pointer" style={{ fontSize: '10px', color: 'var(--color-text-3)', background: 'none', border: 'none' }} aria-label="Clear output">Clear</button>
              <button onClick={onClose} className="p-0.5 rounded cursor-pointer" style={{ color: 'var(--color-text-3)', background: 'none', border: 'none' }} aria-label="Close console">
                <X size={13} />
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
      )}
    </>
  )
}

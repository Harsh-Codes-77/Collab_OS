import { useState, useCallback } from 'react'
import { useRoom } from '../context/RoomContext'
import { Play, Square, Terminal, X, Clock, Loader2 } from 'lucide-react'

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

    // Timeout after 30s
    setTimeout(() => {
      mainSocket.off('execution-result', handleResult)
      setRunning(false)
      setOutput(prev => prev || { stdout: '', stderr: 'Execution timed out.', exitCode: 1, executionTime: 30000 })
    }, 30000)
  }, [activeFileId, canRun, running, getFileContent, mainSocket, language, isOpen, onToggle])

  return (
    <>
      {/* Run button — always visible in toolbar area */}
      <div
        className="flex items-center gap-2 px-3 py-1.5 shrink-0"
        style={{
          background: 'var(--color-base)',
          borderTop: '1px solid var(--color-border)',
          fontFamily: 'var(--font-ui)',
        }}
      >
        <button
          onClick={handleRun}
          disabled={!canRun || running}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          style={{
            background: canRun && !running ? 'var(--color-teal-muted)' : 'var(--color-surface)',
            border: `1px solid ${canRun && !running ? 'var(--color-teal-border)' : 'var(--color-border-subtle)'}`,
            color: canRun && !running ? 'var(--color-teal)' : 'var(--color-text-faint)',
            fontSize: 'var(--text-xs)',
            fontWeight: 600,
          }}
          aria-label="Run code"
        >
          {running ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
          {running ? 'Running...' : 'Run'}
        </button>

        {!canRun && activeFile && (
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-faint)' }}>
            Execution not available for {activeFile.language}
          </span>
        )}

        <div className="ml-auto flex items-center gap-2">
          <button
            onClick={onToggle}
            className="flex items-center gap-1.5 px-2 py-1 rounded-md transition-colors cursor-pointer"
            style={{
              color: isOpen ? 'var(--color-text-secondary)' : 'var(--color-text-faint)',
              fontSize: 'var(--text-xs)',
            }}
            aria-label="Toggle output console"
          >
            <Terminal size={13} />
            Console
          </button>
        </div>
      </div>

      {/* Output panel */}
      {isOpen && (
        <div
          className="flex flex-col"
          style={{
            height: 200,
            background: 'var(--color-base)',
            borderTop: '1px solid var(--color-border)',
          }}
        >
          {/* Console header */}
          <div
            className="flex items-center justify-between px-3 py-1.5 shrink-0"
            style={{ borderBottom: '1px solid var(--color-border-subtle)' }}
          >
            <div className="flex items-center gap-2">
              <Terminal size={13} style={{ color: 'var(--color-text-faint)' }} />
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', fontWeight: 600 }}>Output</span>
              {output && (
                <span
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded"
                  style={{
                    fontSize: '10px',
                    background: output.exitCode === 0 ? 'var(--color-teal-muted)' : 'var(--color-error-muted)',
                    color: output.exitCode === 0 ? 'var(--color-teal)' : 'var(--color-error)',
                    border: `1px solid ${output.exitCode === 0 ? 'var(--color-teal-border)' : 'var(--color-error-border)'}`,
                  }}
                >
                  exit: {output.exitCode}
                </span>
              )}
              {output?.executionTime != null && (
                <span className="flex items-center gap-1" style={{ fontSize: '10px', color: 'var(--color-text-faint)' }}>
                  <Clock size={10} />
                  {output.executionTime}ms
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setOutput(null)}
                className="px-2 py-0.5 rounded transition-colors cursor-pointer"
                style={{ fontSize: '10px', color: 'var(--color-text-faint)' }}
                aria-label="Clear output"
              >
                Clear
              </button>
              <button
                onClick={onClose}
                className="p-0.5 rounded transition-colors cursor-pointer"
                style={{ color: 'var(--color-text-faint)' }}
                aria-label="Close console"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {/* Output content */}
          <div
            className="flex-1 overflow-auto p-3"
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 'var(--text-sm)',
              lineHeight: 1.6,
            }}
          >
            {running && (
              <div className="flex items-center gap-2" style={{ color: 'var(--color-text-muted)' }}>
                <Loader2 size={14} className="animate-spin" />
                Executing...
              </div>
            )}
            {!running && !output && (
              <span style={{ color: 'var(--color-text-faint)' }}>
                Run code to see output here.
              </span>
            )}
            {output && (
              <>
                {output.stdout && (
                  <pre style={{ color: 'var(--color-text-primary)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                    {output.stdout}
                  </pre>
                )}
                {output.stderr && (
                  <pre style={{ color: 'var(--color-error)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', marginTop: output.stdout ? 8 : 0 }}>
                    {output.stderr}
                  </pre>
                )}
                {output.error && (
                  <pre style={{ color: 'var(--color-error)', whiteSpace: 'pre-wrap' }}>
                    {output.error}
                  </pre>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}

import { useState, useEffect, useCallback } from 'react'
import { X, Copy, Check, Download, GitPullRequest, Loader2, ExternalLink } from 'lucide-react'
import { useRoom } from '../context/RoomContext'
import { saveAs } from 'file-saver'
import { useToast } from './Toast'

export default function PRExportModal({ isOpen, onClose }) {
  const { files, getFileContent, roomId, comments } = useRoom()
  const { addToast } = useToast()

  const [markdown, setMarkdown] = useState('')
  const [copied, setCopied] = useState(false)
  const [githubPat, setGithubPat] = useState('')
  const [creatingGist, setCreatingGist] = useState(false)
  const [gistUrl, setGistUrl] = useState('')

  useEffect(() => {
    try { localStorage.removeItem('collabos-github-pat') } catch { /* noop */ }
  }, [])

  const generateMarkdown = useCallback(() => {
    const fileItems = files.filter(f => f.type === 'file')
    const contributors = new Map()
    const changedFiles = []

    fileItems.forEach(file => {
      const yText = getFileContent(file.id)
      if (!yText) return
      const delta = yText.toDelta()
      let fileHasChanges = false

      delta.forEach(op => {
        if (typeof op.insert === 'string') {
          const author = op.attributes?.author
          if (author) {
            const lines = op.insert.split('\n').length
            const current = contributors.get(author) || { lines: 0 }
            contributors.set(author, { lines: current.lines + lines })
            fileHasChanges = true
          }
        }
      })

      if (fileHasChanges || yText.toString().length > 0) changedFiles.push(file.name)
    })

    let commentsContext = ''
    const resolved = (comments || []).filter(c => c.resolved)
    const openComments = (comments || []).filter(c => !c.resolved)
    if (resolved.length > 0 || openComments.length > 0) {
      commentsContext = `\n## Code Review Comments\n`
      resolved.forEach(c => {
        commentsContext += `- [Resolved] **${c.author}** (${c.fileName}:${c.lineNumber}): ${c.text}\n`
      })
      openComments.forEach(c => {
        commentsContext += `- [Open] **${c.author}** (${c.fileName}:${c.lineNumber}): ${c.text}\n`
      })
    }

    let summary = `## Summary of Changes\nExported from CollabOS session: \`${roomId}\`\n\n`
    summary += `### Workspace Files\n`
    if (changedFiles.length > 0) {
      changedFiles.forEach(f => { summary += `- \`${f}\`\n` })
    } else {
      summary += `_No files found_\n`
    }

    summary += `\n### Contributors\n`
    if (contributors.size > 0) {
      Array.from(contributors.entries())
        .sort((a, b) => b[1].lines - a[1].lines)
        .forEach(([author, data]) => {
          summary += `- **${author}**: ${data.lines} line edits tracked\n`
        })
    } else {
      summary += `_No contributor blame attributes tracked yet_\n`
    }

    summary += commentsContext
    setMarkdown(summary)
  }, [files, getFileContent, roomId, comments])

  useEffect(() => {
    if (isOpen) {
      setGistUrl('')
      generateMarkdown()
    }
  }, [isOpen, generateMarkdown])

  const handleCopy = async () => {
    await navigator.clipboard.writeText(markdown)
    setCopied(true)
    addToast('Markdown copied to clipboard', 'success')
    setTimeout(() => setCopied(false), 2000)
  }

  const handleDownload = () => {
    const blob = new Blob([markdown], { type: 'text/markdown' })
    saveAs(blob, `PR-${roomId}.md`)
    addToast('Markdown downloaded', 'success')
  }

  const handleCreateGist = async () => {
    if (!githubPat.trim()) return
    setCreatingGist(true)
    try {
      const gistFiles = {
        'SUMMARY.md': { content: markdown },
      }
      files.filter(f => f.type === 'file').forEach(f => {
        const content = getFileContent(f.id)?.toString() || '// empty'
        gistFiles[f.name] = { content: content || '// empty' }
      })

      const res = await fetch('https://api.github.com/gists', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${githubPat.trim()}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          description: `CollabOS Session Export — ${roomId}`,
          public: false,
          files: gistFiles,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.message || 'GitHub API error')
      setGistUrl(data.html_url)
      addToast('Private GitHub Gist created!', 'success')
    } catch (err) {
      addToast(`Gist failed: ${err.message}`, 'error')
    } finally {
      setCreatingGist(false)
    }
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 flex items-center justify-center" style={{ zIndex: 60, background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(4px)' }} onClick={onClose}>
      <div className="w-full max-w-2xl flex flex-col rounded-lg shadow-2xl" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)', maxHeight: '90vh' }} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
          <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--color-text)' }}>Export PR Description / GitHub Gist</span>
          <button onClick={onClose} className="p-1 rounded transition-colors hover:bg-white/10 cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }}>
            <X size={14} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
          <div className="flex-1 min-h-[240px] relative rounded-md overflow-hidden" style={{ border: '1px solid var(--color-border)' }}>
            <textarea
              readOnly
              value={markdown}
              className="w-full h-full min-h-[240px] p-4 outline-none resize-none font-mono"
              style={{ background: 'var(--color-surface)', color: 'var(--color-text-4)', fontSize: '12px', lineHeight: 1.6 }}
            />
            <button onClick={handleCopy} className="absolute top-2 right-2 p-1.5 rounded-md cursor-pointer transition-colors" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: copied ? 'var(--color-teal)' : 'var(--color-text)' }}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
          </div>

          <div className="flex items-end gap-3 p-3 rounded-md" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
            <div className="flex-1 space-y-1.5">
              <label htmlFor="github-pat-input" className="eyebrow" style={{ fontSize: '10px' }}>GitHub PAT (in-memory only, creates private Gist)</label>
              <input
                id="github-pat-input"
                type="password"
                placeholder="ghp_... (gist scope)"
                value={githubPat}
                onChange={e => setGithubPat(e.target.value)}
                autoComplete="off"
                className="w-full rounded-md px-3 py-2 outline-none"
                style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '12px' }}
              />
            </div>
            <button onClick={handleCreateGist} disabled={!githubPat || creatingGist} className="px-3 py-2 rounded-md font-medium flex items-center gap-2 transition-opacity cursor-pointer" style={{ background: 'var(--color-text)', color: 'var(--color-bg)', fontSize: '12px', opacity: githubPat && !creatingGist ? 1 : 0.5 }}>
              {creatingGist ? <Loader2 size={14} className="animate-spin" /> : <GitPullRequest size={14} />}
              Export Gist
            </button>
          </div>

          {gistUrl && (
            <div className="flex items-center justify-between px-3 py-2 rounded-md" style={{ background: 'var(--color-teal-muted)', border: '1px solid var(--color-teal-border)' }}>
              <span style={{ fontSize: '12px', color: 'var(--color-teal)' }}>Gist created: {gistUrl}</span>
              <a href={gistUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-xs underline" style={{ color: 'var(--color-teal)' }}>
                Open <ExternalLink size={12} />
              </a>
            </div>
          )}
        </div>

        <div className="px-4 py-3 flex items-center justify-end gap-2 shrink-0" style={{ borderTop: '1px solid var(--color-border)', background: 'var(--color-surface)' }}>
          <button onClick={onClose} className="px-3 py-1.5 rounded-md transition-colors hover:bg-white/5 cursor-pointer bg-transparent border-none" style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>
            Close
          </button>
          <button onClick={handleDownload} className="px-3 py-1.5 rounded-md flex items-center gap-1.5 transition-colors cursor-pointer border-none" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)', fontSize: '12px', fontWeight: 500 }}>
            <Download size={13} /> Download .md
          </button>
        </div>
      </div>
    </div>
  )
}

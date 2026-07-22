import { useState, useEffect } from 'react'
import { X, Copy, Check, Download, GitPullRequest } from 'lucide-react'
import { useRoom } from '../context/RoomContext'
import { saveAs } from 'file-saver'
import { useToast } from './Toast'

export default function PRExportModal({ isOpen, onClose }) {
  const { files, getFileContent, roomId, yComments } = useRoom()
  const { addToast } = useToast()
  
  const [markdown, setMarkdown] = useState('')
  const [copied, setCopied] = useState(false)
  const [githubPat, setGithubPat] = useState(localStorage.getItem('collabos-github-pat') || '')

  useEffect(() => {
    if (isOpen) {
      generateMarkdown()
    }
  }, [isOpen])

  const generateMarkdown = () => {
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
      
      if (fileHasChanges) changedFiles.push(file.name)
    })
    
    let commentsContext = ''
    if (yComments && yComments.length > 0) {
      const resolved = yComments.toArray().filter(c => c.resolved)
      if (resolved.length > 0) {
        commentsContext = `\n## Resolved Comments Context\n`
        resolved.forEach(c => {
          commentsContext += `- **${c.author}**: ${c.text}\n`
        })
      }
    }

    let summary = `## Summary of Changes\nExported from CollabOS session: \`${roomId}\`\n\n`
    summary += `### Files Changed\n`
    if (changedFiles.length > 0) {
      changedFiles.forEach(f => { summary += `- \`${f}\`\n` })
    } else {
      summary += `_No tracked changes found_\n`
    }
    
    summary += `\n### Contributors\n`
    if (contributors.size > 0) {
      Array.from(contributors.entries())
        .sort((a,b) => b[1].lines - a[1].lines)
        .forEach(([author, data]) => {
          summary += `- **${author}**: ${data.lines} lines contributed\n`
        })
    } else {
      summary += `_No contributor data found_\n`
    }
    
    summary += commentsContext
    
    setMarkdown(summary)
  }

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

  const handleCreatePR = () => {
    // Save PAT for future
    if (githubPat) localStorage.setItem('collabos-github-pat', githubPat)
    
    // In a real implementation this would use the Octokit API to create a branch, 
    // commit files, and open a PR. Since this is an optional stretch flow, we'll 
    // just open github.com/new for now, but notify the user.
    addToast('GitHub API integration is mocked for this scope. See console.', 'info')
    console.log('Would create PR with PAT:', githubPat, '\\n\\nContent:\\n', markdown)
    window.open('https://github.com/new', '_blank')
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 flex items-center justify-center" style={{ zIndex: 60, background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(4px)' }} onClick={onClose}>
      <div className="w-full max-w-2xl flex flex-col rounded-lg shadow-2xl" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)', maxHeight: '90vh' }} onClick={e => e.stopPropagation()}>
        
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
          <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--color-text)' }}>Export PR Description</span>
          <button onClick={onClose} className="p-1 rounded transition-colors hover:bg-white/10" style={{ color: 'var(--color-text-3)' }}>
            <X size={14} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
          <div className="flex-1 min-h-[250px] relative rounded-md overflow-hidden" style={{ border: '1px solid var(--color-border)' }}>
            <textarea
              readOnly
              value={markdown}
              className="w-full h-full p-4 outline-none resize-none font-mono"
              style={{ background: 'var(--color-surface)', color: 'var(--color-text-3)', fontSize: '12px', lineHeight: 1.6 }}
            />
            <button onClick={handleCopy} className="absolute top-2 right-2 p-1.5 rounded-md cursor-pointer transition-colors" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: copied ? 'var(--color-teal)' : 'var(--color-text)' }}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
          </div>
          
          <div className="flex items-end gap-3 p-3 rounded-md" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
            <div className="flex-1 space-y-1.5">
              <label className="eyebrow" style={{ fontSize: '10px' }}>GitHub PAT (Optional)</label>
              <input 
                type="password"
                placeholder="ghp_..."
                value={githubPat}
                onChange={e => setGithubPat(e.target.value)}
                className="w-full rounded-md px-3 py-2 outline-none"
                style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '12px' }}
              />
            </div>
            <button onClick={handleCreatePR} disabled={!githubPat} className="px-3 py-2 rounded-md font-medium flex items-center gap-2 transition-opacity" style={{ background: 'var(--color-text)', color: 'var(--color-bg)', fontSize: '12px', opacity: githubPat ? 1 : 0.5 }}>
              <GitPullRequest size={14} /> Create PR
            </button>
          </div>
        </div>
        
        {/* Footer */}
        <div className="px-4 py-3 flex items-center justify-end gap-2 shrink-0" style={{ borderTop: '1px solid var(--color-border)', background: 'var(--color-surface)' }}>
          <button onClick={onClose} className="px-3 py-1.5 rounded-md transition-colors hover:bg-white/5" style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>
            Cancel
          </button>
          <button onClick={handleDownload} className="px-3 py-1.5 rounded-md flex items-center gap-1.5 transition-colors" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)', fontSize: '12px', fontWeight: 500 }}>
            <Download size={13} /> Download .md
          </button>
        </div>

      </div>
    </div>
  )
}

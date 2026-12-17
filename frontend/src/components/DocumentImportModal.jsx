import { useState, useEffect, useRef } from 'react'
import { useRoom } from '../context/RoomContext'
import { useToast } from './Toast'
import { Upload, FileText, Sparkles, X, Check, Trash2, Loader2, Code, ListChecks } from 'lucide-react'

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000'

export default function DocumentImportModal({ isOpen, onClose, initialText = '', initialFilename = '' }) {
  const { roomId, sessionToken, mainSocket, isHost } = useRoom()
  const { addToast } = useToast()
  const fileInputRef = useRef(null)

  const [rawText, setRawText] = useState('')
  const [filename, setFilename] = useState('')
  const [extracting, setExtracting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [questions, setQuestions] = useState([])
  const [summary, setSummary] = useState('')
  const [extractMode, setExtractMode] = useState('')

  const runTextExtraction = async (textToExtract, name = 'notes.txt') => {
    if (!textToExtract.trim()) return
    setExtracting(true)
    try {
      const headers = { 'Content-Type': 'application/json' }
      const authTok = localStorage.getItem('collabos-auth-token')
      if (authTok) headers.Authorization = `Bearer ${authTok}`
      const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/extract-document`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ text: textToExtract, filename: name }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Extraction failed')
      setQuestions((data.questions || []).map((q, i) => ({ ...q, _selected: true, _key: `${Date.now()}-${i}` })))
      setSummary(data.summary || '')
      setExtractMode(data.mode || '')
      setFilename(data.filename || name)
    } catch (err) {
      addToast(err.message, 'error')
    } finally {
      setExtracting(false)
    }
  }

  useEffect(() => {
    if (isOpen) {
      if (initialText) {
        setRawText(initialText)
        setFilename(initialFilename || 'note.md')
        runTextExtraction(initialText, initialFilename || 'note.md')
      } else {
        setRawText('')
        setFilename('')
        setQuestions([])
        setSummary('')
        setExtractMode('')
      }
    }
  }, [isOpen, initialText, initialFilename])

  const handleFileUpload = async (file) => {
    if (!file) return
    setExtracting(true)
    setFilename(file.name)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const authTok = localStorage.getItem('collabos-auth-token')
      const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/extract-document`, {
        method: 'POST',
        headers: authTok ? { Authorization: `Bearer ${authTok}` } : undefined,
        body: fd,
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Extraction failed')
      setRawText(data.rawText || '')
      setSummary(data.summary || '')
      setExtractMode(data.mode || '')
      setQuestions((data.questions || []).map((q, i) => ({ ...q, _selected: true, _key: `${Date.now()}-${i}` })))
      addToast(`Extracted ${data.questions?.length || 0} questions from ${file.name}`, 'success')
    } catch (err) {
      addToast(err.message, 'error')
    } finally {
      setExtracting(false)
    }
  }

  const handleImportToExam = async () => {
    const selected = questions.filter(q => q._selected)
    if (selected.length === 0) {
      addToast('Select at least 1 question to import', 'error')
      return
    }
    setImporting(true)
    try {
      const headers = { 'Content-Type': 'application/json' }
      const authTok = localStorage.getItem('collabos-auth-token')
      if (authTok) headers.Authorization = `Bearer ${authTok}`
      const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/exam/import-questions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ sessionToken, questions: selected }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Import failed')
      addToast(`Imported ${data.imported} questions into Exam!`, 'success')
      onClose()
    } catch (err) {
      addToast(err.message, 'error')
    } finally {
      setImporting(false)
    }
  }

  const handleSaveToNotes = () => {
    if (!summary && !rawText) return
    mainSocket?.emit('notes:save', {
      scope: 'shared',
      title: filename ? filename.replace(/\.[^.]+$/, '') : 'Extracted Document Notes',
      content: summary || rawText,
    })
    addToast('Saved extracted content to Shared Notes', 'success')
  }

  if (!isOpen) return null

  const selectedCount = questions.filter(q => q._selected).length

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(4px)' }} onClick={onClose}>
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-lg shadow-2xl overflow-hidden" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }} onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 shrink-0" style={{ borderBottom: '1px solid var(--color-border)', background: 'var(--color-surface)' }}>
          <div className="flex items-center gap-2">
            <Sparkles size={15} style={{ color: 'var(--color-accent)' }} />
            <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--color-text)' }}>Upload Document & Auto-Extract Exam</span>
          </div>
          <button onClick={onClose} className="p-1 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }}>
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Drop / Upload Zone */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              const f = e.dataTransfer.files?.[0]
              if (f) handleFileUpload(f)
            }}
            onClick={() => fileInputRef.current?.click()}
            className="p-5 rounded-lg text-center cursor-pointer transition-colors hover:bg-white/[0.02] space-y-2"
            style={{ border: '1px dashed var(--color-accent-border)', background: 'var(--color-surface)' }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.txt,.md,.csv,.json"
              className="hidden"
              onChange={(e) => handleFileUpload(e.target.files?.[0])}
            />
            {extracting ? (
              <div className="flex items-center justify-center gap-2 text-sm" style={{ color: 'var(--color-accent)' }}>
                <Loader2 size={16} className="animate-spin" /> Extracting text & building questions...
              </div>
            ) : (
              <>
                <Upload size={22} className="mx-auto" style={{ color: 'var(--color-accent)' }} />
                <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-text)' }}>
                  Drop or click to upload PDF, DOCX, TXT, Markdown, CSV, or JSON
                </div>
                <p style={{ fontSize: '11px', color: 'var(--color-text-3)' }}>
                  Extracts MCQs, coding problems with sample Input/Output test cases, or auto-generates quiz questions from lecture notes.
                </p>
              </>
            )}
          </div>

          {/* Or Paste Text */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="eyebrow" style={{ fontSize: '10px' }}>Or Paste Question Paper / Notes Text</span>
              <button
                onClick={() => runTextExtraction(rawText, filename || 'pasted-notes.txt')}
                disabled={!rawText.trim() || extracting}
                className="px-2.5 py-1 rounded text-[11px] cursor-pointer border-none disabled:opacity-40"
                style={{ background: 'var(--color-accent-muted)', color: 'var(--color-accent)', fontWeight: 600 }}
              >
                Extract Questions
              </button>
            </div>
            <textarea
              rows={4}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={`Paste MCQs (Q1. ... A) ... B) ... Answer: B), coding problems (Input: ... Output: ...), or lecture notes...`}
              className="w-full p-2.5 rounded-md outline-none font-mono resize-y"
              style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '11px' }}
            />
          </div>

          {/* Extracted Questions Preview */}
          {questions.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="eyebrow" style={{ fontSize: '10px' }}>Extracted Questions ({selectedCount}/{questions.length} selected)</span>
                  {extractMode && (
                    <span className="pill pill--accent" style={{ fontSize: '9px' }}>
                      {extractMode === 'generated_from_notes' ? 'Synthesized from Notes' : `Parsed (${extractMode})`}
                    </span>
                  )}
                </div>
                <button onClick={handleSaveToNotes} className="text-[11px] flex items-center gap-1 cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-teal)' }}>
                  <FileText size={11} /> Also Save to Shared Notes
                </button>
              </div>

              <div className="space-y-2">
                {questions.map((q, idx) => (
                  <div key={q._key} className="p-3 rounded-md space-y-2" style={{ background: 'var(--color-surface)', border: `1px solid ${q._selected ? 'var(--color-accent-border)' : 'var(--color-border)'}`, opacity: q._selected ? 1 : 0.55 }}>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setQuestions(prev => prev.map((item, i) => i === idx ? { ...item, _selected: !item._selected } : item))}
                        className="w-4 h-4 rounded flex items-center justify-center cursor-pointer border-none"
                        style={{ background: q._selected ? 'var(--color-accent)' : 'var(--color-bg)', color: 'var(--color-text-8)' }}
                      >
                        {q._selected && <Check size={11} />}
                      </button>
                      <span className="pill" style={{ fontSize: '9px' }}>
                        {q.type === 'coding' ? <Code size={10} /> : <ListChecks size={10} />}
                        {q.type.toUpperCase()}
                      </span>
                      <input
                        type="text"
                        value={q.title}
                        onChange={(e) => setQuestions(prev => prev.map((item, i) => i === idx ? { ...item, title: e.target.value } : item))}
                        className="flex-1 bg-transparent outline-none font-medium text-xs"
                        style={{ color: 'var(--color-text)' }}
                      />
                      <input
                        type="number"
                        min={1}
                        value={q.points}
                        onChange={(e) => setQuestions(prev => prev.map((item, i) => i === idx ? { ...item, points: Number(e.target.value) || 10 } : item))}
                        className="w-14 px-1.5 py-0.5 rounded text-[11px] text-center outline-none"
                        style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                      />
                      <span className="text-[10px]" style={{ color: 'var(--color-text-3)' }}>pts</span>
                      <button
                        type="button"
                        onClick={() => setQuestions(prev => prev.filter((_, i) => i !== idx))}
                        className="p-1 rounded cursor-pointer bg-transparent border-none"
                        style={{ color: 'var(--color-error)' }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>

                    <textarea
                      rows={2}
                      value={q.prompt}
                      onChange={(e) => setQuestions(prev => prev.map((item, i) => i === idx ? { ...item, prompt: e.target.value } : item))}
                      className="w-full p-2 rounded outline-none text-xs resize-y"
                      style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text-4)' }}
                    />

                    {q.type === 'mcq' && q.options?.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {q.options.map((opt, oIdx) => (
                          <div key={oIdx} className="flex items-center gap-1.5 text-[11px] px-2 py-1 rounded" style={{ background: 'var(--color-bg)', border: `1px solid ${Number(q.correctOption) === oIdx ? 'var(--color-teal)' : 'var(--color-border)'}` }}>
                            <input
                              type="radio"
                              name={`q-${q._key}`}
                              checked={Number(q.correctOption) === oIdx}
                              onChange={() => setQuestions(prev => prev.map((item, i) => i === idx ? { ...item, correctOption: oIdx } : item))}
                            />
                            <span className="truncate">{opt}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {q.type === 'coding' && (
                      <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--color-text-3)' }}>
                        <span>Language: <strong>{q.language}</strong></span>
                        <span>·</span>
                        <span>{q.testCases?.length || 0} test case(s) extracted</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 flex items-center justify-between gap-2 shrink-0" style={{ borderTop: '1px solid var(--color-border)', background: 'var(--color-surface)' }}>
          <button onClick={onClose} className="px-3 py-1.5 rounded cursor-pointer bg-transparent border-none text-xs" style={{ color: 'var(--color-text-3)' }}>
            Cancel
          </button>
          <div className="flex items-center gap-2">
            {(summary || rawText) && (
              <button onClick={handleSaveToNotes} className="px-3 py-1.5 rounded cursor-pointer text-xs" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
                Save to Notes
              </button>
            )}
            {isHost && (
              <button
                onClick={handleImportToExam}
                disabled={selectedCount === 0 || importing}
                className="px-4 py-1.5 rounded flex items-center gap-1.5 cursor-pointer border-none font-semibold text-xs disabled:opacity-40"
                style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)' }}
              >
                {importing ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                Import {selectedCount} to Exam
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

import { useState, useEffect, useRef } from 'react'
import { useRoom } from '../context/RoomContext'
import { useToast } from './Toast'
import {
  ClipboardList, X, Plus, Trash2, Upload, Send, CheckCircle2,
  Code2, Eye, Award, Loader2, Calendar
} from 'lucide-react'
import { authHeaders, BACKEND_URL } from '../utils/helpers'

export default function AssignmentsPanel({ isOpen, onClose }) {
  const {
    mainSocket, isHost, userRole, roomId, userName, files, activeFileId,
    getFileContent, createFile, openTab, isReadOnly
  } = useRoom()
  const { addToast } = useToast()
  const briefInputRef = useRef(null)

  const [assignments, setAssignments] = useState([])
  const [submissions, setSubmissions] = useState([])
  const [tab, setTab] = useState('list') // 'list' | 'create' | 'submissions'
  const [selectedId, setSelectedId] = useState(null)

  // Create form
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [language, setLanguage] = useState('javascript')
  const [starterCode, setStarterCode] = useState('')
  const [maxPoints, setMaxPoints] = useState(100)
  const [dueAt, setDueAt] = useState('')
  const [allowLate, setAllowLate] = useState(false)
  const [attachmentName, setAttachmentName] = useState('')
  const [attachmentText, setAttachmentText] = useState('')
  const [includeAttachmentInKb, setIncludeAttachmentInKb] = useState(false)
  const [uploadingBrief, setUploadingBrief] = useState(false)

  // Student submit state
  const [submitNotes, setSubmitNotes] = useState('')
  const [submitAllFiles, setSubmitAllFiles] = useState(true)

  // Host grading state
  const [inspectSub, setInspectSub] = useState(null)
  const [gradeScore, setGradeScore] = useState('')
  const [gradeFeedback, setGradeFeedback] = useState('')
  const [gradeReqReason, setGradeReqReason] = useState('')

  useEffect(() => {
    if (!mainSocket) return
    const onList = (data) => {
      setAssignments(data?.assignments || [])
      setSubmissions(data?.submissions || [])
      if (data?.assignments?.length > 0) {
        setSelectedId(prev => prev && data.assignments.some(a => a.id === prev) ? prev : data.assignments[0].id)
      }
    }
    const onSubmitted = () => {
      addToast('Assignment submitted successfully!', 'success')
      setSubmitNotes('')
    }

    mainSocket.on('assignments:list', onList)
    mainSocket.on('assignments:submitted', onSubmitted)
    return () => {
      mainSocket.off('assignments:list', onList)
      mainSocket.off('assignments:submitted', onSubmitted)
    }
  }, [mainSocket, addToast])

  useEffect(() => {
    if (!isOpen || !mainSocket) return
    const fetchList = () => mainSocket.emit('assignments:list')
    fetchList()
    mainSocket.on('room-joined', fetchList)
    mainSocket.on('connect', fetchList)
    return () => {
      mainSocket.off('room-joined', fetchList)
      mainSocket.off('connect', fetchList)
    }
  }, [isOpen, mainSocket])

  const handleUploadBrief = async (file) => {
    if (!file) return
    setUploadingBrief(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/extract-document`, {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders(),
        body: fd,
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to parse document')
      if (!title.trim()) setTitle(file.name.replace(/\.[^.]+$/, ''))
      setDescription(prev => prev ? `${prev}\n\n${data.rawText}` : data.rawText)
      setAttachmentName(file.name)
      setAttachmentText(data.rawText)
      addToast(`Extracted assignment brief from ${file.name}`, 'success')
    } catch (err) {
      addToast(err.message, 'error')
    } finally {
      setUploadingBrief(false)
      if (briefInputRef.current) briefInputRef.current.value = ''
    }
  }

  const handleCreate = (e) => {
    e.preventDefault()
    if (!title.trim()) {
      addToast('Assignment title is required', 'error')
      return
    }
    mainSocket?.emit('assignments:upsert', {
      title: title.trim(),
      description: description.trim(),
      language,
      starterCode,
      maxPoints: Number(maxPoints) || 100,
      dueAt,
      allowLate,
      includeAttachmentInKb,
      attachmentName,
      attachmentText,
    })
    setTitle('')
    setDescription('')
    setStarterCode('')
    setAllowLate(false)
    setIncludeAttachmentInKb(false)
    setAttachmentName('')
    setAttachmentText('')
    setTab('list')
    addToast('Assignment published to room', 'success')
  }

  const handleLoadStarter = (assignment) => {
    const ext = assignment.language === 'python' ? 'py' : assignment.language === 'typescript' ? 'ts' : assignment.language === 'cpp' ? 'cpp' : assignment.language === 'c' ? 'c' : 'js'
    const fname = `assignment_${assignment.id.slice(0, 5)}.${ext}`
    const existing = files.find(f => f.name === fname)
    if (existing) {
      openTab(existing.id)
      addToast(`Opened ${fname}`, 'info')
    } else if (isReadOnly) {
      addToast('Write access required to create starter file in this room', 'info')
    } else {
      createFile(fname, null, assignment.starterCode || `// ${assignment.title}\n`)
      addToast(`Created ${fname}`, 'success')
    }
  }

  const handleSubmit = (assignment) => {
    if (!mainSocket) return
    const fileItems = files.filter(f => f.type === 'file')
    const targetFiles = submitAllFiles ? fileItems : fileItems.filter(f => f.id === activeFileId)
    if (targetFiles.length === 0) {
      addToast('No files in workspace to submit', 'error')
      return
    }
    const payloadFiles = targetFiles.map(f => ({
      name: f.name,
      language: f.language || 'plaintext',
      content: getFileContent(f.id)?.toString() || '',
    }))
    mainSocket.emit('assignments:submit', {
      assignmentId: assignment.id,
      files: payloadFiles,
      notes: submitNotes,
    })
  }

  const handleGrade = (sub) => {
    mainSocket?.emit('assignments:grade', {
      submissionId: sub.id,
      score: Number(gradeScore),
      feedback: gradeFeedback,
      reason: gradeReqReason.trim() || undefined,
    })
    setInspectSub(null)
    setGradeReqReason('')
    addToast(`Graded ${sub.username}`, 'success')
  }

  const handleRequestGradeChange = (sub) => {
    if (!gradeReqReason.trim()) {
      addToast('Please provide a reason for the Admin grade change request', 'error')
      return
    }
    mainSocket?.emit('grade:request', {
      targetType: 'assignment',
      submissionId: sub.id,
      requestedScore: Number(gradeScore),
      reason: gradeReqReason.trim(),
    })
    setInspectSub(null)
    setGradeReqReason('')
    addToast('Grade change request submitted to Admin', 'success')
  }

  if (!isOpen) return null

  const selected = assignments.find(a => a.id === selectedId) || assignments[0] || null
  const mySub = selected ? submissions.find(s => s.assignment_id === selected.id && s.username === userName) : null
  const selectedSubs = selected ? submissions.filter(s => s.assignment_id === selected.id) : []

  return (
    <div className="absolute inset-y-0 right-0 z-40 md:relative md:inset-auto h-full w-full md:w-80 lg:w-[390px] flex flex-col shrink-0" style={{ background: 'var(--color-bg)', borderLeft: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }}>
      <div className="flex items-center justify-between px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2">
          <ClipboardList size={14} style={{ color: 'var(--color-accent)' }} />
          <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text)' }}>Assignments</span>
          <span className="pill" style={{ fontSize: '9px', padding: '1px 5px' }}>{assignments.length}</span>
        </div>
        <button onClick={onClose} className="p-1 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }} aria-label="Close assignments">
          <X size={14} />
        </button>
      </div>

      {isHost && (
        <div className="flex gap-1 px-2.5 py-2 shrink-0" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
          <button onClick={() => setTab('list')} className="flex-1 py-1 rounded text-[11px] font-medium cursor-pointer" style={{ background: tab === 'list' ? 'var(--color-accent-muted)' : 'transparent', border: `1px solid ${tab === 'list' ? 'var(--color-accent-border)' : 'transparent'}`, color: tab === 'list' ? 'var(--color-accent)' : 'var(--color-text-3)' }}>
            Tasks ({assignments.length})
          </button>
          <button onClick={() => setTab('create')} className="flex-1 py-1 rounded text-[11px] font-medium cursor-pointer" style={{ background: tab === 'create' ? 'var(--color-accent-muted)' : 'transparent', border: `1px solid ${tab === 'create' ? 'var(--color-accent-border)' : 'transparent'}`, color: tab === 'create' ? 'var(--color-accent)' : 'var(--color-text-3)' }}>
            + Create
          </button>
          <button onClick={() => setTab('submissions')} className="flex-1 py-1 rounded text-[11px] font-medium cursor-pointer" style={{ background: tab === 'submissions' ? 'var(--color-accent-muted)' : 'transparent', border: `1px solid ${tab === 'submissions' ? 'var(--color-accent-border)' : 'transparent'}`, color: tab === 'submissions' ? 'var(--color-accent)' : 'var(--color-text-3)' }}>
            Submissions ({submissions.length})
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {tab === 'list' && (
          <>
            {assignments.length === 0 ? (
              <div className="text-center py-10 rounded-lg p-4 space-y-2.5" style={{ border: '1px dashed var(--color-border)' }}>
                <ClipboardList size={28} className="mx-auto opacity-30" />
                <p style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>
                  {isHost ? 'No assignments published yet. Create one or upload a PDF/DOCX brief.' : 'No assignments posted in this room yet.'}
                </p>
                {isHost && (
                  <button onClick={() => setTab('create')} className="px-3 py-1.5 rounded cursor-pointer border-none text-xs font-semibold" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)' }}>
                    <Plus size={12} className="inline mr-1" /> New Assignment
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="flex gap-1.5 flex-wrap">
                  {assignments.map((a, idx) => (
                    <button
                      key={a.id}
                      onClick={() => setSelectedId(a.id)}
                      className="px-2.5 py-1 rounded text-[11px] cursor-pointer"
                      style={{
                        background: selected?.id === a.id ? 'var(--color-accent-muted)' : 'var(--color-surface)',
                        border: `1px solid ${selected?.id === a.id ? 'var(--color-accent-border)' : 'var(--color-border)'}`,
                        color: selected?.id === a.id ? 'var(--color-accent)' : 'var(--color-text-4)',
                      }}
                    >
                      A{idx + 1}: {a.title.slice(0, 18)}
                    </button>
                  ))}
                </div>

                {selected && (
                  <div className="rounded-lg p-3 space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text)' }}>{selected.title}</h3>
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          <span className="pill" style={{ fontSize: '9px' }}>{selected.language}</span>
                          <span className="pill pill--accent" style={{ fontSize: '9px' }}>{selected.max_points} pts</span>
                          {selected.due_at && (
                            <span className="flex items-center gap-1 text-[10px]" style={{ color: 'var(--color-text-3)' }}>
                              <Calendar size={10} /> Due: {selected.due_at}
                            </span>
                          )}
                        </div>
                      </div>
                      {isHost && (
                        <button onClick={() => mainSocket?.emit('assignments:delete', { assignmentId: selected.id })} className="p-1 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-error)' }}>
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>

                    {selected.attachment_name && (
                      <div className="text-[11px] px-2 py-1 rounded" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-accent)' }}>
                        📎 Attached Brief: {selected.attachment_name}
                      </div>
                    )}

                    <div className="p-2.5 rounded max-h-52 overflow-y-auto text-xs whitespace-pre-wrap" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text-4)', lineHeight: 1.55 }}>
                      {selected.description || 'No description provided.'}
                    </div>

                    <button onClick={() => handleLoadStarter(selected)} className="w-full py-1.5 rounded flex items-center justify-center gap-1.5 cursor-pointer" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '11px' }}>
                      <Code2 size={12} /> Open Starter File in Editor
                    </button>

                    {!isHost && (
                      <div className="space-y-2 pt-2" style={{ borderTop: '1px solid var(--color-border)' }}>
                        {mySub?.status === 'graded' ? (
                          <div className="p-2 rounded text-[11px] font-medium" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: '#f0c35a' }}>
                            This assignment has been graded. Resubmission is locked unless reopened by the host.
                          </div>
                        ) : (
                          <>
                            <label className="flex items-center gap-2 text-[11px] cursor-pointer" style={{ color: 'var(--color-text-3)' }}>
                              <input type="checkbox" checked={submitAllFiles} onChange={e => setSubmitAllFiles(e.target.checked)} />
                              Submit all workspace files ({files.filter(f => f.type === 'file').length})
                            </label>
                            <input
                              type="text"
                              value={submitNotes}
                              onChange={e => setSubmitNotes(e.target.value)}
                              placeholder="Optional notes for instructor..."
                              className="w-full px-2.5 py-1.5 rounded outline-none text-xs"
                              style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                            />
                            <button onClick={() => handleSubmit(selected)} className="w-full py-2 rounded flex items-center justify-center gap-1.5 cursor-pointer border-none font-semibold" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)', fontSize: '12px' }}>
                              <Send size={12} /> {mySub ? 'Resubmit Assignment' : 'Submit Assignment'}
                            </button>
                          </>
                        )}
                      </div>
                    )}

                    {mySub && (
                      <div className="p-2.5 rounded space-y-1 text-xs" style={{ background: mySub.status === 'graded' ? 'var(--color-teal-muted)' : 'var(--color-bg)', border: `1px solid ${mySub.status === 'graded' ? 'var(--color-teal-border)' : 'var(--color-border)'}` }}>
                        <div className="flex items-center justify-between font-medium">
                          <span className="flex items-center gap-1">
                            <CheckCircle2 size={12} style={{ color: 'var(--color-teal)' }} />
                            Status: {mySub.status === 'graded' ? 'Graded' : 'Submitted'}
                          </span>
                          {mySub.score != null && (
                            <span style={{ color: 'var(--color-teal)' }}>{mySub.score}/{mySub.max_points} pts</span>
                          )}
                        </div>
                        {mySub.feedback && (
                          <div style={{ color: 'var(--color-text-4)', fontSize: '11px' }}>Feedback: {mySub.feedback}</div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}

        {tab === 'create' && isHost && (
          <form onSubmit={handleCreate} className="rounded-lg p-3 space-y-2.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex items-center justify-between">
              <span className="eyebrow" style={{ fontSize: '10px' }}>Create Assignment</span>
              <input ref={briefInputRef} type="file" accept=".pdf,.docx,.txt,.md" className="hidden" onChange={e => handleUploadBrief(e.target.files?.[0])} />
              <button type="button" onClick={() => briefInputRef.current?.click()} disabled={uploadingBrief} className="text-[11px] flex items-center gap-1 px-2 py-1 rounded cursor-pointer" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)', color: 'var(--color-accent)' }}>
                {uploadingBrief ? <Loader2 size={11} className="animate-spin" /> : <Upload size={11} />}
                Upload Brief (PDF/DOCX)
              </button>
            </div>
            <input type="text" value={title} onChange={e => setTitle(e.target.value)} placeholder="Assignment Title" className="w-full px-2.5 py-1.5 rounded outline-none text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
            <textarea rows={4} value={description} onChange={e => setDescription(e.target.value)} placeholder="Instructions, deliverables, rubric..." className="w-full px-2.5 py-1.5 rounded outline-none text-xs resize-y" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
            <div className="grid grid-cols-3 gap-2">
              <select value={language} onChange={e => setLanguage(e.target.value)} className="px-2 py-1.5 rounded outline-none text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
                <option value="javascript">JavaScript</option>
                <option value="python">Python</option>
                <option value="typescript">TypeScript</option>
                <option value="cpp">C++</option>
                <option value="c">C</option>
              </select>
              <input type="number" min={1} value={maxPoints} onChange={e => setMaxPoints(e.target.value)} placeholder="Pts" className="px-2 py-1.5 rounded outline-none text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
              <input type="text" value={dueAt} onChange={e => setDueAt(e.target.value)} placeholder="Due date (ISO e.g. 2026-12-31)" className="px-2 py-1.5 rounded outline-none text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--color-text-4)' }}>
              <input type="checkbox" checked={allowLate} onChange={e => setAllowLate(e.target.checked)} />
              Allow late submissions after due date
            </label>
            <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--color-text-4)' }}>
              <input type="checkbox" checked={includeAttachmentInKb} onChange={e => setIncludeAttachmentInKb(e.target.checked)} />
              Include attachment in Class Memory
            </label>
            <textarea rows={3} value={starterCode} onChange={e => setStarterCode(e.target.value)} placeholder="Starter code (optional)..." className="w-full px-2.5 py-1.5 rounded outline-none font-mono text-[11px] resize-y" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
            <button type="submit" className="w-full py-2 rounded cursor-pointer border-none font-semibold text-xs" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)' }}>
              Publish Assignment
            </button>
          </form>
        )}

        {tab === 'submissions' && isHost && (
          <div className="space-y-3">
            {selectedSubs.length === 0 ? (
              <p className="text-xs text-center py-6" style={{ color: 'var(--color-text-3)' }}>
                {selected ? `No submissions yet for "${selected.title}".` : 'Select an assignment first.'}
              </p>
            ) : (
              selectedSubs.map(sub => (
                <div key={sub.id} className="p-2.5 rounded space-y-1.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span>{sub.username}</span>
                    <div className="flex items-center gap-2">
                      {sub.status === 'graded' ? (
                        <span className="pill pill--success">{sub.score}/{sub.max_points} pts</span>
                      ) : (
                        <span className="pill pill--accent">Needs Grading</span>
                      )}
                      <button
                        onClick={() => { setInspectSub(sub); setGradeScore(String(sub.score ?? sub.max_points)); setGradeFeedback(sub.feedback || '') }}
                        className="p-1 rounded cursor-pointer bg-transparent border-none"
                        style={{ color: 'var(--color-accent)' }}
                        title="Review & Grade"
                      >
                        <Eye size={13} />
                      </button>
                    </div>
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--color-text-3)' }}>
                    {sub.files?.length || 0} file(s) · {new Date(sub.submitted_at).toLocaleString()}
                  </div>
                </div>
              ))
            )}

            {inspectSub && (
              <div className="p-3 rounded-lg space-y-2.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-accent-border)' }}>
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span>Review: {inspectSub.username}</span>
                  <button onClick={() => setInspectSub(null)} className="cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }}><X size={13} /></button>
                </div>
                {inspectSub.notes && (
                  <div className="text-[11px] p-2 rounded" style={{ background: 'var(--color-bg)', color: 'var(--color-text-4)' }}>
                    Note: {inspectSub.notes}
                  </div>
                )}
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {inspectSub.files?.map((f, i) => (
                    <div key={i} className="rounded p-2" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                      <div className="text-[10px] font-mono mb-1" style={{ color: 'var(--color-accent)' }}>{f.name}</div>
                      <pre className="text-[11px] font-mono whitespace-pre-wrap" style={{ color: 'var(--color-text-4)' }}>{f.content}</pre>
                    </div>
                  ))}
                </div>
                {inspectSub.status === 'graded' && userRole !== 'admin' ? (
                  <div className="space-y-2 pt-1" style={{ borderTop: '1px solid var(--color-border)' }}>
                    <div className="text-[11px] font-medium" style={{ color: '#fbbf24' }}>
                      Grade Locked ({inspectSub.score}/{inspectSub.max_points}) — Teachers cannot modify graded marks directly.
                    </div>
                    <div className="flex gap-2">
                      <input type="number" step="0.01" min={0} max={inspectSub.max_points} value={gradeScore} onChange={e => setGradeScore(e.target.value)} placeholder="New Score" className="w-24 px-2 py-1 rounded text-xs outline-none" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
                      <input type="text" value={gradeReqReason} onChange={e => setGradeReqReason(e.target.value)} placeholder="Reason for Admin..." className="flex-1 px-2 py-1 rounded text-xs outline-none" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
                    </div>
                    <button onClick={() => handleRequestGradeChange(inspectSub)} className="w-full py-1.5 rounded flex items-center justify-center gap-1 cursor-pointer font-semibold text-xs" style={{ background: 'var(--color-accent-muted)', color: 'var(--color-accent)', border: '1px solid var(--color-accent-border)' }}>
                      <Award size={12} /> Request Admin Grade Change
                    </button>
                    <button
                      onClick={() => {
                        mainSocket?.emit('assignments:reopen', { submissionId: inspectSub.id })
                        setInspectSub(null)
                        addToast('Assignment reopened for student resubmit', 'success')
                      }}
                      className="w-full py-1.5 rounded cursor-pointer text-xs font-medium"
                      style={{ background: 'var(--color-surface-raised)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                    >
                      Reopen for Student Resubmit
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex gap-2">
                      <input type="number" step="0.01" min={0} max={inspectSub.max_points} value={gradeScore} onChange={e => setGradeScore(e.target.value)} placeholder="Score" className="w-20 px-2 py-1 rounded text-xs outline-none" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
                      <input type="text" value={gradeFeedback} onChange={e => setGradeFeedback(e.target.value)} placeholder="Feedback..." className="flex-1 px-2 py-1 rounded text-xs outline-none" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
                    </div>
                    {inspectSub.status === 'graded' && userRole === 'admin' && (
                      <input type="text" value={gradeReqReason} onChange={e => setGradeReqReason(e.target.value)} placeholder="Audit reason for override..." className="w-full px-2 py-1 rounded text-xs outline-none" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
                    )}
                    <button onClick={() => handleGrade(inspectSub)} className="w-full py-1.5 rounded flex items-center justify-center gap-1 cursor-pointer border-none font-semibold text-xs" style={{ background: 'var(--color-teal)', color: '#0a0a0a' }}>
                      <Award size={12} /> {inspectSub.status === 'graded' ? 'Admin Override Grade' : 'Save Grade & Feedback'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

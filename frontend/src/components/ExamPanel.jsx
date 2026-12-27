import { useState, useEffect, useCallback, useRef } from 'react'
import { useRoom } from '../context/RoomContext'
import { useToast } from './Toast'
import {
  GraduationCap, X, Play, Pause, Square, RotateCcw, Plus, Trash2,
  CheckCircle2, XCircle, Clock, ShieldAlert, Award, Code, ListChecks,
  Sparkles, Send, EyeOff, Upload, Download, Eye, Lock
} from 'lucide-react'
import DocumentImportModal from './DocumentImportModal'
import { BACKEND_URL } from '../utils/helpers'

const SAMPLE_TEMPLATES = [
  {
    type: 'coding',
    title: 'Sum of Two Numbers',
    language: 'javascript',
    points: 20,
    prompt: 'Read two space-separated integers from standard input and print their sum.',
    starterCode: `const fs = require('fs');\nconst parts = fs.readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);\nconsole.log(parts[0] + parts[1]);\n`,
    testCases: [
      { id: 'tc1', input: '2 3\n', expectedOutput: '5', isHidden: false },
      { id: 'tc2', input: '-10 25\n', expectedOutput: '15', isHidden: false },
      { id: 'tc3', input: '1000 2345\n', expectedOutput: '3345', isHidden: true },
    ],
  },
  {
    type: 'coding',
    title: 'Palindrome Check (Python)',
    language: 'python',
    points: 25,
    prompt: 'Read a single line string from stdin. Print "YES" if it is a palindrome (case-insensitive, ignoring spaces), otherwise print "NO".',
    starterCode: `import sys\ns = sys.stdin.read().strip().replace(" ", "").lower()\nprint("YES" if s == s[::-1] else "NO")\n`,
    testCases: [
      { id: 'tc1', input: 'racecar\n', expectedOutput: 'YES', isHidden: false },
      { id: 'tc2', input: 'hello\n', expectedOutput: 'NO', isHidden: false },
      { id: 'tc3', input: 'Nurses Run\n', expectedOutput: 'YES', isHidden: true },
    ],
  },
  {
    type: 'mcq',
    title: 'CRDT Convergence Property',
    points: 10,
    prompt: 'Which mathematical property ensures two replicas receiving the same set of CRDT updates in different orders reach the exact same state?',
    options: [
      'Two-phase locking',
      'Commutativity and Idempotence',
      'Round-robin scheduling',
      'Strict serializability via central lock',
    ],
    correctOption: 1,
  },
]

function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export default function ExamPanel({ isOpen, onClose }) {
  const {
    mainSocket, isHost, userRole, roomMode, roomId
  } = useRoom()
  const { addToast } = useToast()

  const [examState, setExamState] = useState(null)
  const [dashboard, setDashboard] = useState({ submissions: [], proctorEvents: [], participants: [] })
  const [activeTab, setActiveTab] = useState('questions')
  const [remainingMs, setRemainingMs] = useState(0)
  const [selectedQuestionId, setSelectedQuestionId] = useState(null)
  const [mcqSelections, setMcqSelections] = useState({})
  const [privateDrafts, setPrivateDrafts] = useState({})
  const [sampleResults, setSampleResults] = useState({})
  const draftTimerRef = useRef(null)
  const [runningSample, setRunningSample] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [importModalOpen, setImportModalOpen] = useState(false)
  const [inspectSub, setInspectSub] = useState(null)
  const [manualScore, setManualScore] = useState('')
  const [changeReason, setChangeReason] = useState('')

  const [cfgTitle, setCfgTitle] = useState('Coding Assessment')
  const [cfgDuration, setCfgDuration] = useState(30)
  const [cfgStrict, setCfgStrict] = useState(true)

  const [qType, setQType] = useState('coding')
  const [qTitle, setQTitle] = useState('')
  const [qPrompt, setQPrompt] = useState('')
  const [qLanguage, setQLanguage] = useState('javascript')
  const [qPoints, setQPoints] = useState(20)
  const [qStarter, setQStarter] = useState('')
  const [qTests, setQTests] = useState([{ id: 't1', input: '', expectedOutput: '', isHidden: false }])
  const [qOptions, setQOptions] = useState(['', '', '', ''])
  const [qCorrectOpt, setQCorrectOpt] = useState(0)

  const lastBlurRef = useRef(0)

  useEffect(() => {
    if (!mainSocket) return
    mainSocket.emit('exam:get')

    const onState = (data) => {
      setExamState(data)
      if (data?.exam) {
        setRemainingMs(data.exam.remainingMs || 0)
        setCfgTitle(data.exam.title || 'Coding Assessment')
        setCfgDuration(data.exam.durationMinutes || 30)
        setCfgStrict(data.exam.strictProctoring ?? true)
      }
      if (data?.questions?.length > 0) {
        setSelectedQuestionId(prev => prev && data.questions.some(q => q.id === prev) ? prev : data.questions[0].id)
      }
      if (Array.isArray(data?.myDrafts)) {
        setPrivateDrafts(prev => {
          const next = { ...prev }
          for (const d of data.myDrafts) {
            if (next[d.question_id] === undefined) next[d.question_id] = d.code || ''
          }
          return next
        })
      }
    }
    const onDashboard = (dash) => setDashboard(dash || { submissions: [], proctorEvents: [], participants: [] })
    const onSampleResult = (res) => {
      setRunningSample(false)
      setSampleResults(prev => ({ ...prev, [res.questionId]: res }))
    }
    const onSubmitted = ({ passedTests, totalTests, score, maxScore, resultsPending }) => {
      setSubmitting(false)
      if (resultsPending) {
        addToast('Answer submitted! Scores will appear once results are released.', 'success')
      } else {
        addToast(`Submitted! Score: ${score}/${maxScore} (${passedTests}/${totalTests} tests passed)`, score === maxScore ? 'success' : 'info')
      }
    }
    const onProctorAlert = ({ username, eventType }) => {
      if (isHost) {
        addToast(`Activity signal: ${username} triggered ${eventType.replace('_', ' ')}`, 'info')
      }
    }
    const onEnded = () => addToast('Exam has ended', 'info')
    const onGradeReqCreated = () => addToast('Grade change request submitted to Admin', 'success')

    mainSocket.on('exam:state', onState)
    mainSocket.on('exam:dashboard', onDashboard)
    mainSocket.on('exam:sample-result', onSampleResult)
    mainSocket.on('exam:submitted', onSubmitted)
    mainSocket.on('exam:proctor-alert', onProctorAlert)
    mainSocket.on('exam:ended', onEnded)
    mainSocket.on('grade:request-created', onGradeReqCreated)

    return () => {
      mainSocket.off('exam:state', onState)
      mainSocket.off('exam:dashboard', onDashboard)
      mainSocket.off('exam:sample-result', onSampleResult)
      mainSocket.off('exam:submitted', onSubmitted)
      mainSocket.off('exam:proctor-alert', onProctorAlert)
      mainSocket.off('exam:ended', onEnded)
      mainSocket.off('grade:request-created', onGradeReqCreated)
    }
  }, [mainSocket, isHost, addToast])

  useEffect(() => {
    if (!isHost && (activeTab === 'builder' || activeTab === 'proctor')) {
      setActiveTab('questions')
    }
  }, [isHost, activeTab])

  useEffect(() => {
    if (!isOpen || !mainSocket) return
    const fetchExam = () => mainSocket.emit('exam:get')
    fetchExam()
    mainSocket.on('room-joined', fetchExam)
    mainSocket.on('connect', fetchExam)
    return () => {
      mainSocket.off('room-joined', fetchExam)
      mainSocket.off('connect', fetchExam)
    }
  }, [isOpen, mainSocket])

  useEffect(() => {
    if (examState?.exam?.status !== 'active') return
    const timer = setInterval(() => {
      setRemainingMs(ms => Math.max(0, ms - 1000))
    }, 1000)
    return () => clearInterval(timer)
  }, [examState?.exam?.status])

  useEffect(() => {
    if (roomMode !== 'exam' || isHost) return
    if (examState?.exam?.status !== 'active' || !examState?.exam?.strictProctoring) return
    if (!mainSocket) return

    const onVisibility = () => {
      if (document.hidden) {
        mainSocket.emit('exam:proctor-event', { eventType: 'tab_switch', details: 'Switched away from exam tab' })
        addToast('Activity signal logged: tab switch', 'info')
      }
    }
    const onBlur = () => {
      const now = Date.now()
      if (now - lastBlurRef.current < 3000) return
      lastBlurRef.current = now
      mainSocket.emit('exam:proctor-event', { eventType: 'window_blur', details: 'Window lost focus' })
    }

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('blur', onBlur)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('blur', onBlur)
    }
  }, [roomMode, isHost, examState?.exam?.status, examState?.exam?.strictProctoring, mainSocket, addToast])

  const handleDraftChange = useCallback((q, nextCode) => {
    setPrivateDrafts(prev => ({ ...prev, [q.id]: nextCode }))
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current)
    draftTimerRef.current = setTimeout(() => {
      mainSocket?.emit('exam:save-draft', {
        questionId: q.id,
        code: nextCode,
        language: q.language || 'javascript',
      })
    }, 400)
  }, [mainSocket])

  const loadStarterIntoPrivateDraft = useCallback((q) => {
    setPrivateDrafts(prev => {
      if (prev[q.id] !== undefined && prev[q.id].trim() !== '') return prev
      const starter = q.starterCode || ''
      mainSocket?.emit('exam:save-draft', {
        questionId: q.id,
        code: starter,
        language: q.language || 'javascript',
      })
      return { ...prev, [q.id]: starter }
    })
    addToast('Loaded starter code into your private exam draft', 'success')
  }, [mainSocket, addToast])

  const getPrivateCode = useCallback((q) => {
    if (!q) return ''
    if (privateDrafts[q.id] !== undefined) return privateDrafts[q.id]
    return q.starterCode || ''
  }, [privateDrafts])

  const handleRunSample = (q) => {
    if (!mainSocket) return
    const code = getPrivateCode(q)
    setRunningSample(true)
    mainSocket.emit('exam:run-sample', { questionId: q.id, code, language: q.language })
  }

  const handleSubmitQuestion = (q) => {
    if (!mainSocket) return
    if (q.type === 'mcq') {
      const sel = mcqSelections[q.id]
      if (sel === undefined) {
        addToast('Select an option first', 'error')
        return
      }
      setSubmitting(true)
      mainSocket.emit('exam:submit', { questionId: q.id, selectedOption: sel })
    } else {
      const code = getPrivateCode(q)
      if (!code.trim()) {
        addToast('Your private answer draft is empty. Write your solution before submitting.', 'error')
        return
      }
      setSubmitting(true)
      mainSocket.emit('exam:save-draft', { questionId: q.id, code, language: q.language })
      mainSocket.emit('exam:submit', { questionId: q.id, code, language: q.language })
    }
  }

  const handleSaveConfig = () => {
    mainSocket?.emit('exam:configure', {
      title: cfgTitle,
      durationMinutes: Number(cfgDuration),
      strictProctoring: cfgStrict,
    })
    addToast('Exam settings saved', 'success')
  }

  const handleSeedSamples = () => {
    if (!mainSocket) return
    SAMPLE_TEMPLATES.forEach((tpl, i) => {
      mainSocket.emit('exam:upsert-question', { ...tpl, orderIndex: (examState?.questions?.length || 0) + i })
    })
    addToast('Added 3 starter exam questions', 'success')
  }

  const handleCreateQuestion = (e) => {
    e.preventDefault()
    if (!qTitle.trim() || !qPrompt.trim()) {
      addToast('Title and prompt are required', 'error')
      return
    }
    mainSocket?.emit('exam:upsert-question', {
      type: qType,
      title: qTitle.trim(),
      prompt: qPrompt.trim(),
      language: qLanguage,
      points: Number(qPoints) || 10,
      starterCode: qType === 'coding' ? qStarter : '',
      testCases: qType === 'coding' ? qTests.filter(t => t.expectedOutput !== '' || t.input !== '') : [],
      options: qType === 'mcq' ? qOptions.filter(o => o.trim() !== '') : [],
      correctOption: qType === 'mcq' ? Number(qCorrectOpt) : 0,
    })
    setQTitle('')
    setQPrompt('')
    setQStarter('')
    setQTests([{ id: `t-${Date.now()}`, input: '', expectedOutput: '', isHidden: false }])
    setActiveTab('questions')
    addToast('Question added to exam', 'success')
  }

  const handleExportCsv = async () => {
    try {
      const res = await fetch(`${BACKEND_URL}/api/rooms/${encodeURIComponent(roomId)}/exam/export-csv`, {
        credentials: 'include',
      })
      if (!res.ok) throw new Error('Failed to export gradebook CSV')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `exam-grades-${roomId}.csv`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
    } catch (err) {
      addToast(err.message, 'error')
    }
  }

  if (!isOpen) return null

  const exam = examState?.exam || { title: 'Coding Assessment', status: 'draft', durationMinutes: 30, resultsReleased: false }
  const questions = examState?.questions || []
  const mySubmissions = examState?.mySubmissions || []
  const selectedQ = questions.find(q => q.id === selectedQuestionId) || questions[0] || null
  const mySubForSelected = selectedQ ? mySubmissions.find(s => s.question_id === selectedQ.id) : null
  const totalPossible = questions.reduce((acc, q) => acc + (q.points || 0), 0)
  const myTotalScore = mySubmissions.reduce((acc, s) => acc + (s.score || 0), 0)

  const userScores = new Map()
  dashboard.submissions.forEach(s => {
    const cur = userScores.get(s.username) || { username: s.username, score: 0, maxScore: totalPossible, subs: [] }
    cur.score += s.score || 0
    cur.subs.push(s)
    userScores.set(s.username, cur)
  })

  return (
    <>
      <div className="absolute inset-y-0 right-0 z-40 md:relative md:inset-auto h-full w-full md:w-80 lg:w-[390px] flex flex-col shrink-0" style={{ background: 'var(--color-bg)', borderLeft: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }}>
        <div className="flex items-center justify-between px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
          <div className="flex items-center gap-2 min-w-0">
            <GraduationCap size={14} style={{ color: 'var(--color-accent)' }} />
            <span className="truncate" style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text)' }}>{exam.title}</span>
            <span className={`pill ${exam.status === 'active' ? 'pill--success' : exam.status === 'ended' ? 'pill--danger' : 'pill--accent'}`} style={{ fontSize: '9px', padding: '1px 6px', textTransform: 'uppercase' }}>
              {exam.status}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1 font-mono text-xs px-2 py-0.5 rounded" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: remainingMs < 60000 && exam.status === 'active' ? 'var(--color-error)' : 'var(--color-text)' }}>
              <Clock size={11} />
              {formatDuration(remainingMs)}
            </span>
            <button onClick={onClose} className="p-1 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }} aria-label="Close exam">
              <X size={14} />
            </button>
          </div>
        </div>

        {isHost && (
          <div className="px-3 py-2 space-y-2 shrink-0" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
            <div className="flex flex-wrap items-center gap-1.5">
              {exam.status !== 'active' && (
                <button onClick={() => mainSocket?.emit('exam:lifecycle', { action: 'start' })} className="px-2.5 py-1 rounded flex items-center gap-1 cursor-pointer border-none" style={{ background: 'var(--color-teal)', color: '#0a0a0a', fontSize: '11px', fontWeight: 600 }}>
                  <Play size={11} /> {exam.status === 'paused' ? 'Resume' : 'Start Exam'}
                </button>
              )}
              {exam.status === 'active' && (
                <button onClick={() => mainSocket?.emit('exam:lifecycle', { action: 'pause' })} className="px-2.5 py-1 rounded flex items-center gap-1 cursor-pointer" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '11px' }}>
                  <Pause size={11} /> Pause
                </button>
              )}
              {exam.status !== 'ended' && (
                <button onClick={() => mainSocket?.emit('exam:lifecycle', { action: 'end' })} className="px-2.5 py-1 rounded flex items-center gap-1 cursor-pointer" style={{ background: 'var(--color-error-muted)', border: '1px solid var(--color-error-border)', color: 'var(--color-error)', fontSize: '11px' }}>
                  <Square size={10} /> End
                </button>
              )}
              {exam.status === 'ended' && !exam.resultsReleased && (
                <button onClick={() => mainSocket?.emit('exam:lifecycle', { action: 'release-results' })} className="px-2.5 py-1 rounded flex items-center gap-1 cursor-pointer border-none" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)', fontSize: '11px', fontWeight: 600 }}>
                  <Award size={11} /> Release Results
                </button>
              )}
              <button onClick={() => setImportModalOpen(true)} className="px-2 py-1 rounded flex items-center gap-1 cursor-pointer ml-auto" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)', color: 'var(--color-accent)', fontSize: '11px', fontWeight: 500 }} title="Upload PDF/DOCX/TXT/CSV/JSON to auto-create questions">
                <Upload size={11} /> Upload / Extract
              </button>
              <button onClick={() => mainSocket?.emit('exam:lifecycle', { action: 'reset' })} className="p-1 rounded flex items-center cursor-pointer" style={{ background: 'transparent', border: '1px solid var(--color-border)', color: 'var(--color-text-3)' }} title="Reset exam status">
                <RotateCcw size={11} />
              </button>
            </div>

            <div className="flex gap-1">
              {[
                { id: 'questions', label: `Questions (${questions.length})` },
                { id: 'builder', label: '+ Builder' },
                { id: 'proctor', label: `Grades & Signals (${dashboard.proctorEvents.length})` },
              ].map(tab => (
                <button
                  key={tab.id}
                  onClick={() => { setActiveTab(tab.id); if (tab.id === 'proctor') mainSocket?.emit('exam:dashboard') }}
                  className="flex-1 py-1 rounded text-[11px] font-medium cursor-pointer"
                  style={{
                    background: activeTab === tab.id ? 'var(--color-accent-muted)' : 'transparent',
                    border: `1px solid ${activeTab === tab.id ? 'var(--color-accent-border)' : 'var(--color-border)'}`,
                    color: activeTab === tab.id ? 'var(--color-accent)' : 'var(--color-text-3)',
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {!isHost && (
          <div className="px-3 py-1.5 flex items-center justify-between shrink-0" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)', fontSize: '11px' }}>
            <span style={{ color: 'var(--color-text-3)' }}>
              Score: <strong style={{ color: 'var(--color-text)' }}>{myTotalScore}/{totalPossible}</strong>
            </span>
            {exam.strictProctoring && (
              <span className="flex items-center gap-1" style={{ color: (examState?.myProctorCount || 0) > 0 ? 'var(--color-error)' : 'var(--color-teal)' }}>
                <ShieldAlert size={11} />
                Activity Signals · {examState?.myProctorCount || 0} logged
              </span>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {activeTab === 'questions' && (
            <>
              {questions.length === 0 ? (
                <div className="text-center py-8 space-y-3 rounded-lg p-4" style={{ border: '1px dashed var(--color-border)' }}>
                  <GraduationCap size={28} className="mx-auto opacity-30" />
                  <p style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>
                    {isHost ? 'Upload a PDF/DOCX/TXT question paper or notes to auto-create questions, or load starter templates.' : 'Waiting for instructor to publish exam questions.'}
                  </p>
                  {isHost && (
                    <div className="flex flex-wrap justify-center gap-2">
                      <button onClick={() => setImportModalOpen(true)} className="px-3 py-1.5 rounded flex items-center gap-1.5 cursor-pointer border-none" style={{ background: 'var(--color-teal)', color: '#0a0a0a', fontSize: '11px', fontWeight: 600 }}>
                        <Upload size={12} /> Upload PDF / Notes
                      </button>
                      <button onClick={handleSeedSamples} className="px-3 py-1.5 rounded flex items-center gap-1.5 cursor-pointer border-none" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)', fontSize: '11px', fontWeight: 600 }}>
                        <Sparkles size={12} /> Load Sample Exam
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex gap-1.5 flex-wrap">
                    {questions.map((q, idx) => {
                      const sub = mySubmissions.find(s => s.question_id === q.id)
                      const active = selectedQ?.id === q.id
                      return (
                        <button
                          key={q.id}
                          onClick={() => setSelectedQuestionId(q.id)}
                          className="px-2.5 py-1 rounded flex items-center gap-1.5 cursor-pointer"
                          style={{
                            background: active ? 'var(--color-accent-muted)' : 'var(--color-surface)',
                            border: `1px solid ${active ? 'var(--color-accent-border)' : 'var(--color-border)'}`,
                            color: active ? 'var(--color-accent)' : 'var(--color-text-4)',
                            fontSize: '11px',
                          }}
                        >
                          {q.type === 'coding' ? <Code size={11} /> : <ListChecks size={11} />}
                          Q{idx + 1}
                          {sub && !sub.resultsPending && sub.score != null && (
                            <span style={{ color: sub.score === sub.max_score ? 'var(--color-teal)' : '#f0c35a' }}>
                              ({sub.score}/{sub.max_score})
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>

                  {selectedQ && (
                    <div className="rounded-lg p-3 space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text)' }}>{selectedQ.title}</h3>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="pill" style={{ fontSize: '9px' }}>{selectedQ.type.toUpperCase()}</span>
                            {selectedQ.type === 'coding' && <span className="pill" style={{ fontSize: '9px' }}>{selectedQ.language}</span>}
                            <span className="pill pill--accent" style={{ fontSize: '9px' }}>{selectedQ.points} pts</span>
                          </div>
                        </div>
                        {isHost && (
                          <button onClick={() => mainSocket?.emit('exam:delete-question', { questionId: selectedQ.id })} className="p-1 rounded cursor-pointer bg-transparent border-none hover:bg-white/10" style={{ color: 'var(--color-error)' }} title="Delete question">
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>

                      <p style={{ fontSize: '12px', color: 'var(--color-text-4)', lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
                        {selectedQ.prompt}
                      </p>

                      {selectedQ.type === 'coding' ? (
                        <>
                          {selectedQ.testCases?.length > 0 && (
                            <div className="space-y-1.5">
                              <span className="eyebrow" style={{ fontSize: '10px' }}>Test Cases</span>
                              {selectedQ.testCases.map((tc, i) => (
                                <div key={tc.id || i} className="p-2 rounded text-[11px] font-mono space-y-1" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                                  <div className="flex items-center justify-between" style={{ color: 'var(--color-text-3)' }}>
                                    <span>Case #{i + 1}</span>
                                    {tc.isHidden && <span className="flex items-center gap-1 text-[10px]"><EyeOff size={10} /> Hidden</span>}
                                  </div>
                                  {!tc.isHidden && (
                                    <>
                                      <div><span style={{ color: 'var(--color-text-3)' }}>In:</span> <span style={{ color: 'var(--color-text)' }}>{JSON.stringify(tc.input)}</span></div>
                                      <div><span style={{ color: 'var(--color-text-3)' }}>Out:</span> <span style={{ color: 'var(--color-teal)' }}>{JSON.stringify(tc.expectedOutput)}</span></div>
                                    </>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}

                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="eyebrow" style={{ fontSize: '10px' }}>Private Solution Draft ({selectedQ.language})</span>
                              <button onClick={() => loadStarterIntoPrivateDraft(selectedQ)} className="px-2 py-0.5 rounded cursor-pointer text-[10px]" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
                                Reset / Load Starter
                              </button>
                            </div>
                            <textarea
                              rows={8}
                              value={privateDrafts[selectedQ.id] !== undefined ? privateDrafts[selectedQ.id] : (selectedQ.starterCode || '')}
                              onChange={(e) => handleDraftChange(selectedQ, e.target.value)}
                              spellCheck={false}
                              placeholder="// Write your private exam solution here..."
                              className="w-full p-2.5 rounded font-mono text-[11px] outline-none resize-y"
                              style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                            />
                          </div>

                          <div className="flex flex-wrap gap-1.5 pt-1">
                            <button onClick={() => handleRunSample(selectedQ)} disabled={runningSample} className="px-2.5 py-1.5 rounded flex items-center gap-1 cursor-pointer" style={{ background: 'var(--color-teal-muted)', border: '1px solid var(--color-teal-border)', color: 'var(--color-teal)', fontSize: '11px' }}>
                              <Play size={11} /> {runningSample ? 'Running...' : 'Run Sample Tests'}
                            </button>
                            <button onClick={() => handleSubmitQuestion(selectedQ)} disabled={submitting} className="px-3 py-1.5 rounded flex items-center gap-1 cursor-pointer border-none ml-auto" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)', fontSize: '11px', fontWeight: 600 }}>
                              <Send size={11} /> {submitting ? 'Grading...' : 'Submit'}
                            </button>
                          </div>

                          {sampleResults[selectedQ.id] && (
                            <div className="p-2.5 rounded space-y-1.5" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                              <div className="flex items-center justify-between text-xs font-medium">
                                <span>Sample Run: {sampleResults[selectedQ.id].passed}/{sampleResults[selectedQ.id].total} passed</span>
                              </div>
                              {sampleResults[selectedQ.id].compileError && (
                                <pre className="text-[11px] font-mono whitespace-pre-wrap" style={{ color: 'var(--color-error)' }}>{sampleResults[selectedQ.id].compileError}</pre>
                              )}
                              {sampleResults[selectedQ.id].results?.map((r, idx) => (
                                <div key={idx} className="flex items-start gap-1.5 text-[11px] font-mono">
                                  {r.passed ? <CheckCircle2 size={12} style={{ color: 'var(--color-teal)', marginTop: 2 }} /> : <XCircle size={12} style={{ color: 'var(--color-error)', marginTop: 2 }} />}
                                  <div className="min-w-0 flex-1">
                                    <span>Case {idx + 1}: {r.passed ? 'Passed' : `Expected ${JSON.stringify(r.expectedOutput)}, got ${JSON.stringify(r.actualOutput)}`}</span>
                                    {r.stderr && <div style={{ color: 'var(--color-error)' }}>{r.stderr}</div>}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="space-y-2">
                          {selectedQ.options?.map((opt, idx) => {
                            const chosen = mcqSelections[selectedQ.id] ?? mySubForSelected?.selected_option
                            const isSelected = Number(chosen) === idx
                            const isCorrect = selectedQ.correctOption !== undefined && Number(selectedQ.correctOption) === idx
                            return (
                              <button
                                key={idx}
                                onClick={() => setMcqSelections(prev => ({ ...prev, [selectedQ.id]: idx }))}
                                className="w-full text-left px-3 py-2 rounded flex items-center gap-2 cursor-pointer"
                                style={{
                                  background: isSelected ? 'var(--color-accent-muted)' : 'var(--color-bg)',
                                  border: `1px solid ${isCorrect ? 'var(--color-teal)' : isSelected ? 'var(--color-accent-border)' : 'var(--color-border)'}`,
                                  color: 'var(--color-text)',
                                  fontSize: '12px',
                                }}
                              >
                                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded" style={{ background: 'var(--color-surface)' }}>{String.fromCharCode(65 + idx)}</span>
                                <span className="flex-1">{opt}</span>
                                {isCorrect && <CheckCircle2 size={13} style={{ color: 'var(--color-teal)' }} />}
                              </button>
                            )
                          })}
                          <button onClick={() => handleSubmitQuestion(selectedQ)} disabled={submitting} className="w-full py-1.5 rounded flex items-center justify-center gap-1.5 cursor-pointer border-none" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)', fontSize: '12px', fontWeight: 600 }}>
                            <Send size={12} /> {submitting ? 'Submitting...' : 'Submit Answer'}
                          </button>
                        </div>
                      )}

                      {mySubForSelected && (
                        <div className="p-2 rounded text-[11px] flex items-center justify-between" style={{ background: 'var(--color-teal-muted)', border: '1px solid var(--color-teal-border)', color: 'var(--color-teal)' }}>
                          {mySubForSelected.resultsPending ? (
                            <>
                              <span>Answer submitted — score pending release</span>
                              <strong>--/{mySubForSelected.max_score} pts</strong>
                            </>
                          ) : (
                            <>
                              <span>Last submission: {mySubForSelected.passed_tests}/{mySubForSelected.total_tests} passed</span>
                              <strong>{mySubForSelected.score}/{mySubForSelected.max_score} pts</strong>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {activeTab === 'builder' && isHost && (
            <div className="space-y-4">
              <div className="rounded-lg p-3 space-y-2.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                <div className="flex items-center justify-between gap-2">
                  <span className="eyebrow" style={{ fontSize: '10px' }}>Exam Configuration</span>
                  <button onClick={handleSeedSamples} className="text-[11px] flex items-center gap-1 cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-accent)' }}>
                    <Sparkles size={11} /> + Templates
                  </button>
                </div>
                <input type="text" value={cfgTitle} onChange={e => setCfgTitle(e.target.value)} placeholder="Exam Title" className="w-full px-2.5 py-1.5 rounded outline-none" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '12px' }} />
                <div className="flex items-center gap-2">
                  <label htmlFor="exam-duration-input" className="text-xs" style={{ color: 'var(--color-text-3)' }}>Duration (mins):</label>
                  <input id="exam-duration-input" type="number" min={1} max={300} value={cfgDuration} onChange={e => setCfgDuration(e.target.value)} className="w-20 px-2 py-1 rounded outline-none" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '12px' }} />
                  <label className="flex items-center gap-1.5 text-xs ml-auto cursor-pointer" style={{ color: 'var(--color-text-3)' }}>
                    <input type="checkbox" checked={cfgStrict} onChange={e => setCfgStrict(e.target.checked)} />
                    Record Activity Signals
                  </label>
                </div>
                <button onClick={handleSaveConfig} className="w-full py-1.5 rounded cursor-pointer border-none" style={{ background: 'var(--color-accent-muted)', color: 'var(--color-accent)', fontSize: '11px', fontWeight: 600 }}>
                  Save Exam Settings
                </button>
              </div>

              <form onSubmit={handleCreateQuestion} className="rounded-lg p-3 space-y-2.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                <span className="eyebrow block" style={{ fontSize: '10px' }}>Add New Question</span>
                <div className="grid grid-cols-3 gap-2">
                  <select value={qType} onChange={e => setQType(e.target.value)} className="px-2 py-1.5 rounded outline-none" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '11px' }}>
                    <option value="coding">Coding</option>
                    <option value="mcq">MCQ</option>
                  </select>
                  {qType === 'coding' && (
                    <select value={qLanguage} onChange={e => setQLanguage(e.target.value)} className="px-2 py-1.5 rounded outline-none" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '11px' }}>
                      <option value="javascript">JavaScript</option>
                      <option value="typescript">TypeScript</option>
                      <option value="python">Python</option>
                      <option value="cpp">C++</option>
                      <option value="c">C</option>
                    </select>
                  )}
                  <input type="number" min={1} value={qPoints} onChange={e => setQPoints(e.target.value)} placeholder="Points" className="px-2 py-1.5 rounded outline-none" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '11px' }} />
                </div>
                <input type="text" value={qTitle} onChange={e => setQTitle(e.target.value)} placeholder="Question title" className="w-full px-2.5 py-1.5 rounded outline-none" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '12px' }} />
                <textarea rows={3} value={qPrompt} onChange={e => setQPrompt(e.target.value)} placeholder="Problem statement / question prompt..." className="w-full px-2.5 py-1.5 rounded outline-none resize-y" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '12px' }} />

                {qType === 'coding' ? (
                  <>
                    <textarea rows={3} value={qStarter} onChange={e => setQStarter(e.target.value)} placeholder="Starter code (optional)..." className="w-full px-2.5 py-1.5 rounded outline-none font-mono resize-y" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '11px' }} />
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="eyebrow" style={{ fontSize: '10px' }}>Test Cases (stdin → stdout)</span>
                        <button type="button" onClick={() => setQTests(prev => [...prev, { id: `t-${Date.now()}`, input: '', expectedOutput: '', isHidden: false }])} className="text-[11px] flex items-center gap-0.5 cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-accent)' }}>
                          <Plus size={11} /> Add Case
                        </button>
                      </div>
                      {qTests.map((tc, idx) => (
                        <div key={tc.id} className="p-2 rounded space-y-1" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                          <div className="flex items-center gap-1.5">
                            <input type="text" placeholder="Stdin" value={tc.input} onChange={e => setQTests(prev => prev.map((t, i) => i === idx ? { ...t, input: e.target.value } : t))} className="flex-1 px-2 py-1 rounded outline-none font-mono text-[11px]" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
                            <input type="text" placeholder="Expected stdout" value={tc.expectedOutput} onChange={e => setQTests(prev => prev.map((t, i) => i === idx ? { ...t, expectedOutput: e.target.value } : t))} className="flex-1 px-2 py-1 rounded outline-none font-mono text-[11px]" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
                          </div>
                          <label className="flex items-center gap-1 text-[10px] cursor-pointer" style={{ color: 'var(--color-text-3)' }}>
                            <input type="checkbox" checked={tc.isHidden} onChange={e => setQTests(prev => prev.map((t, i) => i === idx ? { ...t, isHidden: e.target.checked } : t))} />
                            Hidden test case
                          </label>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="space-y-1.5">
                    <span className="eyebrow" style={{ fontSize: '10px' }}>Options (select correct answer)</span>
                    {qOptions.map((opt, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input type="radio" name="correctOpt" checked={Number(qCorrectOpt) === idx} onChange={() => setQCorrectOpt(idx)} />
                        <input type="text" value={opt} onChange={e => setQOptions(prev => prev.map((o, i) => i === idx ? e.target.value : o))} placeholder={`Option ${String.fromCharCode(65 + idx)}`} className="flex-1 px-2 py-1 rounded outline-none text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
                      </div>
                    ))}
                  </div>
                )}

                <button type="submit" className="w-full py-2 rounded cursor-pointer border-none font-semibold" style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)', fontSize: '12px' }}>
                  Add Question
                </button>
              </form>
            </div>
          )}

          {activeTab === 'proctor' && isHost && (
            <div className="space-y-3">
              <div className="rounded-lg p-3 space-y-2" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                <div className="flex items-center justify-between">
                  <span className="eyebrow" style={{ fontSize: '10px' }}>Candidate Scores & Submissions</span>
                  {dashboard.submissions.length > 0 && (
                    <button onClick={handleExportCsv} className="flex items-center gap-1 text-[11px] cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-accent)' }}>
                      <Download size={11} /> Export CSV
                    </button>
                  )}
                </div>
                {userScores.size === 0 ? (
                  <p style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>No submissions yet.</p>
                ) : (
                  <div className="space-y-2">
                    {Array.from(userScores.values()).map(entry => (
                      <div key={entry.username} className="p-2.5 rounded space-y-1.5" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                        <div className="flex items-center justify-between text-xs font-medium">
                          <span>{entry.username}</span>
                          <span className="pill pill--success">{entry.score}/{entry.maxScore} pts</span>
                        </div>
                        {entry.subs.map(s => (
                          <div key={s.id} className="text-[11px] flex items-center justify-between gap-2" style={{ color: 'var(--color-text-3)' }}>
                            <span className="truncate">{s.question_title}</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span>{s.passed_tests}/{s.total_tests} ({s.score} pts)</span>
                              <button
                                onClick={() => { setInspectSub(s); setManualScore(String(s.score ?? 0)) }}
                                className="p-0.5 rounded cursor-pointer bg-transparent border-none hover:text-white"
                                style={{ color: 'var(--color-accent)' }}
                                title="Inspect code / adjust grade"
                              >
                                <Eye size={11} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {inspectSub && (
                <div className="rounded-lg p-3 space-y-2.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-accent-border)' }}>
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span>Inspect: {inspectSub.username} — {inspectSub.question_title}</span>
                    <button onClick={() => { setInspectSub(null); setChangeReason('') }} className="cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }}>
                      <X size={12} />
                    </button>
                  </div>
                  <pre className="p-2 rounded text-[11px] font-mono overflow-auto max-h-40 whitespace-pre-wrap" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text-4)' }}>
                    {inspectSub.question_type === 'mcq' ? `Selected Option: ${String.fromCharCode(65 + (inspectSub.selected_option ?? 0))}` : (inspectSub.answer_code || '// empty')}
                  </pre>

                  {userRole === 'admin' ? (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <label htmlFor="exam-admin-override-input" className="text-[11px]" style={{ color: 'var(--color-text-3)' }}>Admin Override (max {inspectSub.max_score}):</label>
                        <input
                          id="exam-admin-override-input"
                          type="number"
                          step="0.01"
                          min={0}
                          max={inspectSub.max_score}
                          value={manualScore}
                          onChange={e => setManualScore(e.target.value)}
                          className="w-16 px-2 py-1 rounded text-xs outline-none"
                          style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={changeReason}
                          onChange={e => setChangeReason(e.target.value)}
                          placeholder="Audit reason for override..."
                          className="flex-1 px-2 py-1 rounded text-xs outline-none"
                          style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                        />
                        <button
                          onClick={() => {
                            mainSocket?.emit('exam:manual-grade', {
                              submissionId: inspectSub.id,
                              score: Number(manualScore),
                              reason: changeReason.trim() || 'Admin override in exam panel',
                            })
                            setInspectSub(null)
                            setChangeReason('')
                            addToast('Admin score override saved', 'success')
                          }}
                          className="px-2.5 py-1 rounded text-xs cursor-pointer border-none font-semibold shrink-0"
                          style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)' }}
                        >
                          Admin Override Score
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2 pt-1" style={{ borderTop: '1px solid var(--color-border)' }}>
                      <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: '#fbbf24' }}>
                        <Lock size={11} />
                        <span>Marks Locked (Admin Only) — Current: {inspectSub.score}/{inspectSub.max_score}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          max={inspectSub.max_score}
                          value={manualScore}
                          onChange={e => setManualScore(e.target.value)}
                          placeholder="New score"
                          className="w-20 px-2 py-1 rounded text-xs outline-none"
                          style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                        />
                        <input
                          type="text"
                          value={changeReason}
                          onChange={e => setChangeReason(e.target.value)}
                          placeholder="Reason for Admin approval..."
                          className="flex-1 px-2 py-1 rounded text-xs outline-none"
                          style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                        />
                      </div>
                      <button
                        onClick={() => {
                          if (!changeReason.trim()) {
                            addToast('Please enter a justification reason for Admin', 'error')
                            return
                          }
                          mainSocket?.emit('grade:request', {
                            targetType: 'exam',
                            submissionId: inspectSub.id,
                            requestedScore: Number(manualScore),
                            reason: changeReason.trim(),
                          })
                          setInspectSub(null)
                          setChangeReason('')
                        }}
                        className="w-full py-1.5 rounded text-xs cursor-pointer border-none font-semibold flex items-center justify-center gap-1.5"
                        style={{ background: 'var(--color-accent-muted)', color: 'var(--color-accent)', border: '1px solid var(--color-accent-border)' }}
                      >
                        <Send size={11} /> Request Admin Change
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="rounded-lg p-3 space-y-2" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                <span className="eyebrow block" style={{ fontSize: '10px' }}>Activity Signals Log</span>
                {dashboard.proctorEvents.length === 0 ? (
                  <p style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>No activity signals recorded.</p>
                ) : (
                  <div className="space-y-1.5 max-h-60 overflow-y-auto">
                    {dashboard.proctorEvents.map(ev => (
                      <div key={ev.id} className="p-2 rounded text-[11px] flex items-center justify-between gap-2" style={{ background: 'var(--color-error-muted)', border: '1px solid var(--color-error-border)' }}>
                        <div className="min-w-0">
                          <strong style={{ color: 'var(--color-text)' }}>{ev.username}</strong>{' '}
                          <span style={{ color: 'var(--color-error)' }}>{ev.event_type.replace('_', ' ')}</span>
                          {ev.details && <div className="truncate text-[10px]" style={{ color: 'var(--color-text-3)' }}>{ev.details}</div>}
                        </div>
                        <span className="text-[10px] shrink-0" style={{ color: 'var(--color-text-3)' }}>
                          {new Date(ev.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <DocumentImportModal isOpen={importModalOpen} onClose={() => setImportModalOpen(false)} />
    </>
  )
}

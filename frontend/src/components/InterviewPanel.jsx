import { useState, useEffect, useRef, useCallback } from 'react'
import { useRoom } from '../context/RoomContext'
import { useToast } from './Toast'
import { saveAs } from 'file-saver'
import {
  Video, VideoOff, Mic, MicOff, PhoneOff, PhoneCall, MonitorUp,
  Clock, Play, Pause, RotateCcw, X, Star, Download, Send, CheckCircle2,
  XCircle, AlertTriangle, Code2
} from 'lucide-react'

const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
}

const INTERVIEW_PROMPTS = [
  {
    id: 'p-two-sum',
    title: 'Two Sum (Streaming Stdin)',
    difficulty: 'Easy',
    language: 'javascript',
    prompt: 'Given target on line 1 and space-separated integers on line 2, print the 0-based indices of the two numbers that sum to target (space-separated).',
    starterCode: `const fs = require('fs');\nconst lines = fs.readFileSync(0, 'utf8').trim().split('\\n');\nconst target = Number(lines[0]);\nconst nums = lines[1].trim().split(/\\s+/).map(Number);\n\nfunction twoSum(nums, target) {\n  // TODO: implement O(n) solution\n}\n\nconst ans = twoSum(nums, target);\nif (ans) console.log(ans[0], ans[1]);\n`,
    testCases: [
      { id: 't1', input: '9\n2 7 11 15\n', expectedOutput: '0 1', isHidden: false },
      { id: 't2', input: '6\n3 2 4\n', expectedOutput: '1 2', isHidden: false },
      { id: 't3', input: '6\n3 3\n', expectedOutput: '0 1', isHidden: true },
    ],
  },
  {
    id: 'p-valid-parens',
    title: 'Balanced Brackets (Python)',
    difficulty: 'Medium',
    language: 'python',
    prompt: 'Read a string containing brackets ()[]{} from stdin. Print "true" if valid, else "false".',
    starterCode: `import sys\ns = sys.stdin.read().strip()\n\ndef is_valid(s):\n    # TODO: use a stack\n    pass\n\nprint("true" if is_valid(s) else "false")\n`,
    testCases: [
      { id: 't1', input: '()[]{}\n', expectedOutput: 'true', isHidden: false },
      { id: 't2', input: '([)]\n', expectedOutput: 'false', isHidden: false },
      { id: 't3', input: '{[()]}\n', expectedOutput: 'true', isHidden: true },
    ],
  },
]

function formatSeconds(sec) {
  const s = Math.max(0, Math.floor(sec))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

export default function InterviewPanel({ isOpen, onClose }) {
  const {
    mainSocket, isHost, userName, roomId, files, activeFileId, getFileContent
  } = useRoom()
  const { addToast } = useToast()

  const [tab, setTab] = useState('call') // 'call' | 'prompt' | 'rubric'
  const [interviewState, setInterviewState] = useState(null)
  const [timerRemaining, setTimerRemaining] = useState(2700)
  const [pasteAlerts, setPasteAlerts] = useState([])
  const [testResult, setTestResult] = useState(null)
  const [runningTests, setRunningTests] = useState(false)

  // Rubric state (host only)
  const [evalForm, setEvalForm] = useState({
    candidateName: '',
    problemSolving: 0,
    codeQuality: 0,
    communication: 0,
    edgeCases: 0,
    recommendation: 'pending',
    notes: '',
  })

  // Custom prompt state (host)
  const [customTitle, setCustomTitle] = useState('')
  const [customPrompt, setCustomPrompt] = useState('')
  const [customLang, setCustomLang] = useState('javascript')

  // WebRTC Call state
  const [inCall, setInCall] = useState(false)
  const [audioOn, setAudioOn] = useState(true)
  const [videoOn, setVideoOn] = useState(true)
  const [screenOn, setScreenOn] = useState(false)
  const [remotePeers, setRemotePeers] = useState([]) // [{ socketId, username, stream, audio, video, screen }]

  const localStreamRef = useRef(null)
  const screenStreamRef = useRef(null)
  const localVideoRef = useRef(null)
  const peersRef = useRef(new Map()) // socketId -> RTCPeerConnection

  // Fetch interview state
  useEffect(() => {
    if (!mainSocket) return
    mainSocket.emit('interview:get')

    const onState = (data) => {
      setInterviewState(data)
      if (data?.timerRemaining != null) setTimerRemaining(data.timerRemaining)
      if (data?.evaluation) setEvalForm(data.evaluation)
    }
    const onPromptUpdated = ({ activePrompt }) => {
      setInterviewState(prev => ({ ...(prev || {}), activePrompt }))
      addToast(activePrompt ? `Interview prompt: ${activePrompt.title}` : 'Prompt cleared', 'info')
    }
    const onTimerUpdated = ({ timerDuration, timerRemaining: rem, timerRunning }) => {
      setInterviewState(prev => ({ ...(prev || {}), timerDuration, timerRemaining: rem, timerRunning }))
      setTimerRemaining(rem)
    }
    const onTestResults = (res) => {
      setRunningTests(false)
      setTestResult(res)
    }
    const onPasteAlert = (alert) => {
      setPasteAlerts(prev => [alert, ...prev])
      addToast(`Paste attempt by ${alert.username} in ${alert.fileName}`, 'error')
    }

    const fetchInterview = () => mainSocket.emit('interview:get')
    fetchInterview()

    mainSocket.on('interview:state', onState)
    mainSocket.on('interview:prompt-updated', onPromptUpdated)
    mainSocket.on('interview:timer-updated', onTimerUpdated)
    mainSocket.on('interview:test-results', onTestResults)
    mainSocket.on('interview:paste-alert', onPasteAlert)
    mainSocket.on('room-joined', fetchInterview)
    mainSocket.on('connect', fetchInterview)

    return () => {
      mainSocket.off('interview:state', onState)
      mainSocket.off('interview:prompt-updated', onPromptUpdated)
      mainSocket.off('interview:timer-updated', onTimerUpdated)
      mainSocket.off('interview:test-results', onTestResults)
      mainSocket.off('interview:paste-alert', onPasteAlert)
      mainSocket.off('room-joined', fetchInterview)
      mainSocket.off('connect', fetchInterview)
    }
  }, [mainSocket, addToast])

  // Live timer countdown
  useEffect(() => {
    if (!interviewState?.timerRunning) return
    const id = setInterval(() => {
      setTimerRemaining(s => Math.max(0, s - 1))
    }, 1000)
    return () => clearInterval(id)
  }, [interviewState?.timerRunning])

  // Attach local stream to video element when available
  useEffect(() => {
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current
    }
  }, [inCall, videoOn, screenOn, tab])

  const createPeerConnection = useCallback((targetSocketId, username, shouldCreateOffer) => {
    if (!mainSocket) return null
    let pc = peersRef.current.get(targetSocketId)
    if (pc) pc.close()

    pc = new RTCPeerConnection(ICE_CONFIG)
    peersRef.current.set(targetSocketId, pc)

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(track => {
        pc.addTrack(track, localStreamRef.current)
      })
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        mainSocket.emit('webrtc:ice-candidate', { targetSocketId, candidate: e.candidate })
      }
    }

    pc.ontrack = (e) => {
      const [remoteStream] = e.streams
      setRemotePeers(prev => {
        const exists = prev.some(p => p.socketId === targetSocketId)
        if (exists) {
          return prev.map(p => p.socketId === targetSocketId ? { ...p, stream: remoteStream } : p)
        }
        return [...prev, { socketId: targetSocketId, username: username || 'Participant', stream: remoteStream, audio: true, video: true }]
      })
    }

    if (shouldCreateOffer) {
      pc.createOffer()
        .then(offer => pc.setLocalDescription(offer).then(() => offer))
        .then(offer => {
          mainSocket.emit('webrtc:offer', { targetSocketId, offer })
        })
        .catch(() => {})
    }

    return pc
  }, [mainSocket])

  // WebRTC Signaling listeners
  useEffect(() => {
    if (!mainSocket) return

    const onPeers = ({ peers }) => {
      peers.forEach(p => {
        setRemotePeers(prev => prev.some(x => x.socketId === p.socketId) ? prev : [...prev, { ...p, stream: null }])
        createPeerConnection(p.socketId, p.username, true)
      })
    }

    const onUserJoined = (p) => {
      setRemotePeers(prev => prev.some(x => x.socketId === p.socketId) ? prev : [...prev, { ...p, stream: null }])
    }

    const onUserLeft = ({ socketId }) => {
      const pc = peersRef.current.get(socketId)
      if (pc) {
        pc.close()
        peersRef.current.delete(socketId)
      }
      setRemotePeers(prev => prev.filter(p => p.socketId !== socketId))
    }

    const onOffer = async ({ fromSocketId, username, offer }) => {
      const pc = createPeerConnection(fromSocketId, username, false)
      if (!pc) return
      await pc.setRemoteDescription(new RTCSessionDescription(offer))
      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)
      mainSocket.emit('webrtc:answer', { targetSocketId: fromSocketId, answer })
    }

    const onAnswer = async ({ fromSocketId, answer }) => {
      const pc = peersRef.current.get(fromSocketId)
      if (pc) {
        await pc.setRemoteDescription(new RTCSessionDescription(answer))
      }
    }

    const onIce = async ({ fromSocketId, candidate }) => {
      const pc = peersRef.current.get(fromSocketId)
      if (pc && candidate) {
        try { await pc.addIceCandidate(new RTCIceCandidate(candidate)) } catch (err) { console.debug('ICE candidate ignored:', err) }
      }
    }

    const onMediaState = ({ socketId, audio, video, screen }) => {
      setRemotePeers(prev => prev.map(p => p.socketId === socketId ? { ...p, audio, video, screen } : p))
    }

    mainSocket.on('webrtc:peers', onPeers)
    mainSocket.on('webrtc:user-joined', onUserJoined)
    mainSocket.on('webrtc:user-left', onUserLeft)
    mainSocket.on('webrtc:offer', onOffer)
    mainSocket.on('webrtc:answer', onAnswer)
    mainSocket.on('webrtc:ice-candidate', onIce)
    mainSocket.on('webrtc:media-state', onMediaState)

    return () => {
      mainSocket.off('webrtc:peers', onPeers)
      mainSocket.off('webrtc:user-joined', onUserJoined)
      mainSocket.off('webrtc:user-left', onUserLeft)
      mainSocket.off('webrtc:offer', onOffer)
      mainSocket.off('webrtc:answer', onAnswer)
      mainSocket.off('webrtc:ice-candidate', onIce)
      mainSocket.off('webrtc:media-state', onMediaState)
    }
  }, [mainSocket, createPeerConnection])

  const startCall = async (withVideo = true) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      addToast('Camera/microphone API unavailable in this browser context', 'error')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: withVideo })
      localStreamRef.current = stream
      setAudioOn(true)
      setVideoOn(withVideo)
      setInCall(true)
      if (localVideoRef.current) localVideoRef.current.srcObject = stream
      mainSocket?.emit('webrtc:join', { audio: true, video: withVideo, screen: false })
      addToast('Joined live interview call', 'success')
    } catch (err) {
      // Fallback to audio-only if camera unavailable
      if (withVideo) {
        try {
          const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
          localStreamRef.current = audioStream
          setAudioOn(true)
          setVideoOn(false)
          setInCall(true)
          mainSocket?.emit('webrtc:join', { audio: true, video: false, screen: false })
          addToast('Joined with audio only (no camera detected)', 'info')
          return
        } catch (audioErr) { console.debug('Audio fallback failed:', audioErr) }
      }
      addToast(`Media permission denied or unavailable: ${err.message}`, 'error')
    }
  }

  const leaveCall = useCallback(() => {
    peersRef.current.forEach(pc => pc.close())
    peersRef.current.clear()
    localStreamRef.current?.getTracks().forEach(t => t.stop())
    screenStreamRef.current?.getTracks().forEach(t => t.stop())
    localStreamRef.current = null
    screenStreamRef.current = null
    setRemotePeers([])
    setInCall(false)
    setScreenOn(false)
    mainSocket?.emit('webrtc:leave')
  }, [mainSocket])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (inCall) leaveCall()
    }
  }, [inCall, leaveCall])

  const toggleAudio = () => {
    const tracks = localStreamRef.current?.getAudioTracks() || []
    const next = !audioOn
    tracks.forEach(t => { t.enabled = next })
    setAudioOn(next)
    mainSocket?.emit('webrtc:media-state', { audio: next })
  }

  const toggleVideo = () => {
    const tracks = localStreamRef.current?.getVideoTracks() || []
    const next = !videoOn
    tracks.forEach(t => { t.enabled = next })
    setVideoOn(next)
    mainSocket?.emit('webrtc:media-state', { video: next })
  }

  const toggleScreenShare = async () => {
    if (screenOn) {
      screenStreamRef.current?.getTracks().forEach(t => t.stop())
      screenStreamRef.current = null
      setScreenOn(false)
      mainSocket?.emit('webrtc:media-state', { screen: false })
      return
    }
    try {
      const scr = await navigator.mediaDevices.getDisplayMedia({ video: true })
      screenStreamRef.current = scr
      const screenTrack = scr.getVideoTracks()[0]
      peersRef.current.forEach(pc => {
        const sender = pc.getSenders().find(s => s.track?.kind === 'video')
        if (sender) sender.replaceTrack(screenTrack)
        else pc.addTrack(screenTrack, scr)
      })
      if (localVideoRef.current) localVideoRef.current.srcObject = scr
      setScreenOn(true)
      mainSocket?.emit('webrtc:media-state', { screen: true })
      screenTrack.onended = () => {
        setScreenOn(false)
        if (localVideoRef.current && localStreamRef.current) {
          localVideoRef.current.srcObject = localStreamRef.current
        }
        mainSocket?.emit('webrtc:media-state', { screen: false })
      }
    } catch (err) {
      addToast(`Screen share cancelled: ${err.message}`, 'info')
    }
  }

  const handleSaveEvaluation = (updates) => {
    const merged = { ...evalForm, ...updates }
    setEvalForm(merged)
    mainSocket?.emit('interview:update-evaluation', merged)
  }

  const handleExportReport = () => {
    let report = `# Live Interview Report — ${roomId}\n`
    report += `**Interviewer:** ${userName}\n`
    report += `**Candidate:** ${evalForm.candidateName || 'Unspecified'}\n`
    report += `**Recommendation:** ${evalForm.recommendation.toUpperCase()}\n\n`
    report += `## Scorecard\n`
    report += `- Problem Solving: ${evalForm.problemSolving}/5\n`
    report += `- Code Quality: ${evalForm.codeQuality}/5\n`
    report += `- Communication: ${evalForm.communication}/5\n`
    report += `- Edge Cases & Complexity: ${evalForm.edgeCases}/5\n\n`
    report += `## Private Notes\n${evalForm.notes || '_None_'}\n\n`
    if (pasteAlerts.length > 0) {
      report += `## Paste Attempt Alerts (${pasteAlerts.length})\n`
      pasteAlerts.forEach(a => {
        report += `- ${a.username} in \`${a.fileName}\` at ${a.timestamp}\n`
      })
      report += `\n`
    }
    report += `## Final Workspace Code\n`
    files.filter(f => f.type === 'file').forEach(f => {
      report += `### ${f.name}\n\`\`\`${f.language || ''}\n${getFileContent(f.id)?.toString() || ''}\n\`\`\`\n\n`
    })
    saveAs(new Blob([report], { type: 'text/markdown' }), `interview-report-${roomId}.md`)
    addToast('Interview report downloaded', 'success')
  }

  const handleRunPromptTests = () => {
    if (!activeFileId) {
      addToast('Open a code file first', 'error')
      return
    }
    const code = getFileContent(activeFileId)?.toString() || ''
    const lang = files.find(f => f.id === activeFileId)?.language || interviewState?.activePrompt?.language || 'javascript'
    setRunningTests(true)
    mainSocket?.emit('interview:run-prompt-tests', { code, language: lang })
  }

  if (!isOpen) return null

  const activePrompt = interviewState?.activePrompt

  return (
    <div className="absolute inset-y-0 right-0 z-40 md:relative md:inset-auto h-full w-full md:w-80 lg:w-[390px] flex flex-col shrink-0" style={{ background: 'var(--color-bg)', borderLeft: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }}>
      {/* Header + Synced Interview Timer */}
      <div className="flex items-center justify-between px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2">
          <Video size={13} style={{ color: 'var(--color-accent)' }} />
          <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text)' }}>Live Interview</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="flex items-center gap-1 font-mono text-xs px-2 py-0.5 rounded" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: interviewState?.timerRunning ? 'var(--color-teal)' : 'var(--color-text)' }}>
            <Clock size={11} /> {formatSeconds(timerRemaining)}
          </span>
          {isHost && (
            <>
              <button
                onClick={() => mainSocket?.emit('interview:timer', { action: interviewState?.timerRunning ? 'pause' : 'start' })}
                className="p-1 rounded cursor-pointer bg-transparent border-none hover:bg-white/10"
                style={{ color: 'var(--color-text-3)' }}
                title={interviewState?.timerRunning ? 'Pause timer' : 'Start timer'}
              >
                {interviewState?.timerRunning ? <Pause size={12} /> : <Play size={12} />}
              </button>
              <button
                onClick={() => mainSocket?.emit('interview:timer', { action: 'reset' })}
                className="p-1 rounded cursor-pointer bg-transparent border-none hover:bg-white/10"
                style={{ color: 'var(--color-text-3)' }}
                title="Reset timer"
              >
                <RotateCcw size={12} />
              </button>
            </>
          )}
          <button onClick={onClose} className="p-1 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }} aria-label="Close interview panel">
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex gap-1 px-2.5 py-2 shrink-0" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
        <button onClick={() => setTab('call')} className="flex-1 py-1 rounded text-[11px] font-medium cursor-pointer" style={{ background: tab === 'call' ? 'var(--color-accent-muted)' : 'transparent', border: `1px solid ${tab === 'call' ? 'var(--color-accent-border)' : 'transparent'}`, color: tab === 'call' ? 'var(--color-accent)' : 'var(--color-text-3)' }}>
          Call {inCall ? `(${remotePeers.length + 1})` : ''}
        </button>
        <button onClick={() => setTab('prompt')} className="flex-1 py-1 rounded text-[11px] font-medium cursor-pointer" style={{ background: tab === 'prompt' ? 'var(--color-accent-muted)' : 'transparent', border: `1px solid ${tab === 'prompt' ? 'var(--color-accent-border)' : 'transparent'}`, color: tab === 'prompt' ? 'var(--color-accent)' : 'var(--color-text-3)' }}>
          Task & Tests
        </button>
        {isHost && (
          <button onClick={() => setTab('rubric')} className="flex-1 py-1 rounded text-[11px] font-medium cursor-pointer" style={{ background: tab === 'rubric' ? 'var(--color-accent-muted)' : 'transparent', border: `1px solid ${tab === 'rubric' ? 'var(--color-accent-border)' : 'transparent'}`, color: tab === 'rubric' ? 'var(--color-accent)' : 'var(--color-text-3)' }}>
            Rubric {pasteAlerts.length > 0 ? `(${pasteAlerts.length})` : ''}
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* LIVE WEBRTC CALL TAB */}
        {tab === 'call' && (
          <div className="space-y-3">
            {!inCall ? (
              <div className="rounded-lg p-5 text-center space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                <Video size={28} className="mx-auto" style={{ color: 'var(--color-accent)' }} />
                <div>
                  <h3 style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text)' }}>Audio / Video Interview Room</h3>
                  <p className="mt-1" style={{ fontSize: '11px', color: 'var(--color-text-3)' }}>
                    Real peer-to-peer WebRTC voice, video, and screen sharing over Socket.IO signaling.
                  </p>
                </div>
                <div className="flex gap-2 justify-center">
                  <button onClick={() => startCall(true)} className="px-3 py-2 rounded-md flex items-center gap-1.5 cursor-pointer border-none font-semibold" style={{ background: 'var(--color-teal)', color: '#0a0a0a', fontSize: '12px' }}>
                    <PhoneCall size={13} /> Join Video Call
                  </button>
                  <button onClick={() => startCall(false)} className="px-3 py-2 rounded-md flex items-center gap-1.5 cursor-pointer" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '12px' }}>
                    <Mic size={13} /> Audio Only
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-2">
                  {/* Local video */}
                  <div className="relative rounded-lg overflow-hidden aspect-video flex items-center justify-center" style={{ background: '#050505', border: '1px solid var(--color-border)' }}>
                    <video ref={localVideoRef} autoPlay muted playsInline className={`w-full h-full object-cover ${(!videoOn && !screenOn) ? 'hidden' : ''}`} />
                    {!videoOn && !screenOn && (
                      <div className="text-xs" style={{ color: 'var(--color-text-3)' }}>{userName} (Audio Only)</div>
                    )}
                    <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded text-[10px]" style={{ background: 'rgba(0,0,0,0.7)', color: '#fff' }}>
                      {userName} (You) {screenOn ? '· Screen' : ''}
                    </span>
                  </div>

                  {/* Remote peers */}
                  {remotePeers.map(peer => (
                    <RemotePeerTile key={peer.socketId} peer={peer} />
                  ))}
                </div>

                {/* Call Controls */}
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button onClick={toggleAudio} className="p-2.5 rounded-full cursor-pointer" style={{ background: audioOn ? 'var(--color-surface)' : 'var(--color-error-muted)', border: `1px solid ${audioOn ? 'var(--color-border)' : 'var(--color-error-border)'}`, color: audioOn ? 'var(--color-text)' : 'var(--color-error)' }} title={audioOn ? 'Mute Mic' : 'Unmute Mic'}>
                    {audioOn ? <Mic size={15} /> : <MicOff size={15} />}
                  </button>
                  <button onClick={toggleVideo} className="p-2.5 rounded-full cursor-pointer" style={{ background: videoOn ? 'var(--color-surface)' : 'var(--color-error-muted)', border: `1px solid ${videoOn ? 'var(--color-border)' : 'var(--color-error-border)'}`, color: videoOn ? 'var(--color-text)' : 'var(--color-error)' }} title={videoOn ? 'Turn Camera Off' : 'Turn Camera On'}>
                    {videoOn ? <Video size={15} /> : <VideoOff size={15} />}
                  </button>
                  <button onClick={toggleScreenShare} className="p-2.5 rounded-full cursor-pointer" style={{ background: screenOn ? 'var(--color-accent-muted)' : 'var(--color-surface)', border: `1px solid ${screenOn ? 'var(--color-accent-border)' : 'var(--color-border)'}`, color: screenOn ? 'var(--color-accent)' : 'var(--color-text)' }} title="Share Screen">
                    <MonitorUp size={15} />
                  </button>
                  <button onClick={leaveCall} className="p-2.5 rounded-full cursor-pointer border-none" style={{ background: 'var(--color-error)', color: '#fff' }} title="Leave Call">
                    <PhoneOff size={15} />
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* TASK & TESTS TAB */}
        {tab === 'prompt' && (
          <div className="space-y-3">
            {activePrompt ? (
              <div className="rounded-lg p-3 space-y-2.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                <div className="flex items-center justify-between">
                  <h3 style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text)' }}>{activePrompt.title}</h3>
                  <span className="pill pill--accent" style={{ fontSize: '9px' }}>{activePrompt.language}</span>
                </div>
                <p style={{ fontSize: '12px', color: 'var(--color-text-4)', lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>{activePrompt.prompt}</p>
                {activePrompt.testCases?.length > 0 && (
                  <button onClick={handleRunPromptTests} disabled={runningTests} className="w-full py-1.5 rounded flex items-center justify-center gap-1.5 cursor-pointer border-none" style={{ background: 'var(--color-teal)', color: '#0a0a0a', fontSize: '12px', fontWeight: 600 }}>
                    <Play size={12} /> {runningTests ? 'Running Tests...' : 'Run Interview Test Cases'}
                  </button>
                )}
              </div>
            ) : (
              <div className="text-center py-6 text-xs rounded-lg" style={{ border: '1px dashed var(--color-border)', color: 'var(--color-text-3)' }}>
                No active coding task pushed yet.
              </div>
            )}

            {testResult && (
              <div className="rounded-lg p-3 space-y-1.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                <div className="text-xs font-medium flex justify-between">
                  <span>Test Results ({testResult.ranBy})</span>
                  <span style={{ color: testResult.passed === testResult.total ? 'var(--color-teal)' : '#f0c35a' }}>
                    {testResult.passed}/{testResult.total} passed
                  </span>
                </div>
                {testResult.results?.map((r, i) => (
                  <div key={i} className="flex items-start gap-1.5 text-[11px] font-mono">
                    {r.passed ? <CheckCircle2 size={12} style={{ color: 'var(--color-teal)', marginTop: 2 }} /> : <XCircle size={12} style={{ color: 'var(--color-error)', marginTop: 2 }} />}
                    <span>Case {i + 1}: {r.passed ? 'Passed' : `Expected ${JSON.stringify(r.expectedOutput)}, got ${JSON.stringify(r.actualOutput)}`}</span>
                  </div>
                ))}
              </div>
            )}

            {isHost && (
              <div className="space-y-2 pt-2" style={{ borderTop: '1px solid var(--color-border)' }}>
                <span className="eyebrow block" style={{ fontSize: '10px' }}>Push Ready-Made Task to Workspace</span>
                {INTERVIEW_PROMPTS.map(p => (
                  <div key={p.id} className="p-2.5 rounded flex items-center justify-between gap-2" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium">{p.title}</div>
                      <div className="text-[10px]" style={{ color: 'var(--color-text-3)' }}>{p.difficulty} · {p.language}</div>
                    </div>
                    <button
                      onClick={() => mainSocket?.emit('interview:push-prompt', { prompt: p, loadIntoEditor: true })}
                      className="px-2.5 py-1 rounded text-[11px] cursor-pointer border-none shrink-0"
                      style={{ background: 'var(--color-accent-muted)', color: 'var(--color-accent)', fontWeight: 600 }}
                    >
                      Push
                    </button>
                  </div>
                ))}

                <div className="p-2.5 rounded space-y-2" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                  <span className="eyebrow block" style={{ fontSize: '10px' }}>Push Custom Prompt</span>
                  <input type="text" value={customTitle} onChange={e => setCustomTitle(e.target.value)} placeholder="Prompt title" className="w-full px-2 py-1 rounded outline-none text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
                  <textarea rows={2} value={customPrompt} onChange={e => setCustomPrompt(e.target.value)} placeholder="Describe problem..." className="w-full px-2 py-1 rounded outline-none text-xs resize-y" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
                  <div className="flex gap-2">
                    <select value={customLang} onChange={e => setCustomLang(e.target.value)} className="px-2 py-1 rounded outline-none text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}>
                      <option value="javascript">JavaScript</option>
                      <option value="python">Python</option>
                      <option value="typescript">TypeScript</option>
                      <option value="cpp">C++</option>
                    </select>
                    <button
                      onClick={() => {
                        if (!customTitle.trim()) return
                        mainSocket?.emit('interview:push-prompt', {
                          prompt: { id: `custom-${Date.now()}`, title: customTitle, prompt: customPrompt, language: customLang, starterCode: `// ${customTitle}\n`, testCases: [] },
                          loadIntoEditor: true,
                        })
                        setCustomTitle('')
                        setCustomPrompt('')
                      }}
                      className="flex-1 py-1 rounded flex items-center justify-center gap-1 text-xs cursor-pointer border-none font-semibold"
                      style={{ background: 'var(--color-accent)', color: 'var(--color-text-8)' }}
                    >
                      <Send size={11} /> Push Custom
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* HOST RUBRIC & REPORT TAB */}
        {tab === 'rubric' && isHost && (
          <div className="space-y-3">
            <div className="p-3 rounded-lg space-y-2.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              <div className="flex items-center justify-between">
                <span className="eyebrow" style={{ fontSize: '10px' }}>Host-Only Scorecard</span>
                <button onClick={handleExportReport} className="flex items-center gap-1 text-[11px] cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-accent)' }}>
                  <Download size={11} /> Export Report
                </button>
              </div>
              <input
                type="text"
                value={evalForm.candidateName}
                onChange={e => setEvalForm(p => ({ ...p, candidateName: e.target.value }))}
                onBlur={() => handleSaveEvaluation({})}
                placeholder="Candidate name..."
                className="w-full px-2.5 py-1.5 rounded outline-none text-xs"
                style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
              />

              {[
                { key: 'problemSolving', label: 'Problem Solving' },
                { key: 'codeQuality', label: 'Code Quality' },
                { key: 'communication', label: 'Communication' },
                { key: 'edgeCases', label: 'Edge Cases & Big-O' },
              ].map(metric => (
                <div key={metric.key} className="flex items-center justify-between text-xs">
                  <span style={{ color: 'var(--color-text-4)' }}>{metric.label}</span>
                  <div className="flex gap-1">
                    {[1, 2, 3, 4, 5].map(star => (
                      <button
                        key={star}
                        onClick={() => handleSaveEvaluation({ [metric.key]: star })}
                        className="p-0.5 cursor-pointer bg-transparent border-none"
                      >
                        <Star size={13} fill={star <= evalForm[metric.key] ? '#f0c35a' : 'none'} color={star <= evalForm[metric.key] ? '#f0c35a' : '#646a73'} />
                      </button>
                    ))}
                  </div>
                </div>
              ))}

              <div className="space-y-1">
                <label htmlFor="interview-recommendation" className="eyebrow" style={{ fontSize: '10px' }}>Hiring Recommendation</label>
                <select
                  id="interview-recommendation"
                  value={evalForm.recommendation}
                  onChange={e => handleSaveEvaluation({ recommendation: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded outline-none text-xs"
                  style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                >
                  <option value="pending">Pending Decision</option>
                  <option value="strong_yes">Strong Yes</option>
                  <option value="yes">Yes</option>
                  <option value="leaning_no">Leaning No</option>
                  <option value="no">No</option>
                </select>
              </div>

              <textarea
                rows={4}
                value={evalForm.notes}
                onChange={e => setEvalForm(p => ({ ...p, notes: e.target.value }))}
                onBlur={() => handleSaveEvaluation({})}
                placeholder="Confidential interviewer notes..."
                className="w-full p-2 rounded outline-none text-xs resize-y"
                style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
              />
            </div>

            {pasteAlerts.length > 0 && (
              <div className="p-2.5 rounded-lg space-y-1.5" style={{ background: 'var(--color-error-muted)', border: '1px solid var(--color-error-border)' }}>
                <div className="flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--color-error)' }}>
                  <AlertTriangle size={12} /> Paste Attempt Log ({pasteAlerts.length})
                </div>
                {pasteAlerts.map((a, i) => (
                  <div key={i} className="text-[11px]" style={{ color: 'var(--color-text-4)' }}>
                    {a.username} tried pasting in <code>{a.fileName}</code>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function RemotePeerTile({ peer }) {
  const videoRef = useRef(null)
  useEffect(() => {
    if (videoRef.current && peer.stream) {
      videoRef.current.srcObject = peer.stream
    }
  }, [peer.stream])

  return (
    <div className="relative rounded-lg overflow-hidden aspect-video flex items-center justify-center" style={{ background: '#050505', border: '1px solid var(--color-border)' }}>
      <video ref={videoRef} autoPlay playsInline className={`w-full h-full object-cover ${!peer.stream ? 'hidden' : ''}`} />
      {!peer.stream && (
        <div className="text-xs" style={{ color: 'var(--color-text-3)' }}>Connecting to {peer.username}...</div>
      )}
      <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded text-[10px]" style={{ background: 'rgba(0,0,0,0.7)', color: '#fff' }}>
        {peer.username} {!peer.audio ? '(Muted)' : ''}
      </span>
    </div>
  )
}

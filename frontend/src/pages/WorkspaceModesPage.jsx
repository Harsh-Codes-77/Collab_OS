import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Users, Radio, Video, GraduationCap, Sparkles, Lock, ShieldCheck,
  CheckCircle2, XCircle, ArrowRight, FileText, Code2
} from 'lucide-react'
import PublicShell from '../components/PublicShell'
import { usePageAnimations } from '../utils/usePageAnimations'

const MODES = [
  {
    id: 'pairing',
    name: 'Pairing Lab',
    badge: 'Open Collaboration',
    icon: Code2,
    summary: 'Fast shared workspace where peers or study partners edit files, run code, and debug side-by-side in real time.',
    guests: 'Allowed (unless host toggles Require Login)',
    whoCreates: 'Any visitor, Student, or Teacher',
    editingModel: 'Equal Yjs CRDT write access for every joined participant; host can still toggle individual read-only locks.',
    tools: ['Multi-file Yjs editor & Cursors', 'Sandboxed code runner', 'Chat, Notes Hub & Whiteboard', 'AI Help (Ask the class & Coding help)'],
    blocked: [],
    ctaLabel: 'Launch a Pairing Room',
    ctaTarget: '/#username-input',
  },
  {
    id: 'teaching',
    name: 'Teaching Broadcast',
    badge: 'Classroom Lecture',
    icon: Radio,
    summary: 'Structured lecture environment where the instructor codes live while students follow read-only with spotlight viewport sync.',
    guests: 'Blocked (signed-in Student or Teacher account required)',
    whoCreates: 'Approved Teachers & Administrators',
    editingModel: 'Students join read-only by default; host can selectively grant/revoke write access per student.',
    tools: ['Host Viewport Spotlight', 'Teacher-shared notes & PDF/DOCX import', 'Assignments & due-date submissions', 'Class Memory RAG indexing host materials'],
    blocked: ['Student edits (unless granted by host)', 'Exam answer keys'],
    ctaLabel: 'Open Teacher Portal',
    ctaTarget: '/login?portal=teacher',
  },
  {
    id: 'friends',
    name: 'Friends Squad',
    badge: 'Peer Practice',
    icon: Users,
    summary: 'Persistent coding groups backed by cryptographic invite codes and shared problem boards for DSA & contest prep.',
    guests: 'Invite-code Squad requires signed-in Student/User account',
    whoCreates: 'Students, Teachers, or Admins via Friends Squad',
    editingModel: 'Equal collaboration with shared problem tracker (`Todo`, `In Progress`, `Solved`) and assignee state.',
    tools: ['Cryptographic SQD-XXXX invite codes', 'Shared Squad Problem Queue', 'AI Help (Hints Only or full Tutor)', 'Auto-checkpoints & Forking'],
    blocked: [],
    ctaLabel: 'Open Friends Squad',
    ctaTarget: '/login?portal=friends',
  },
  {
    id: 'interview',
    name: 'Live Interview',
    badge: 'Technical Assessment',
    icon: Video,
    summary: 'Peer-to-peer WebRTC audio/video interview room with prompt injection, hidden validation tests, and private host scorecards.',
    guests: 'Blocked (signed-in account required)',
    whoCreates: 'Teachers & Interviewers',
    editingModel: 'Collaborative code editor with synchronized 45-minute timer, paste activity signals, and automated prompt test runner.',
    tools: ['WebRTC Video / Audio & Screen Share', 'Private 4-criterion Rubric Scorecard', 'Hidden test case evaluation (redacted for candidate)', 'Activity & paste signals'],
    blocked: ['AI Help & Class Memory (hard-blocked server-side)', 'Public guest access'],
    ctaLabel: 'Create Interview Session',
    ctaTarget: '/login?portal=teacher',
  },
  {
    id: 'exam',
    name: 'Timed Exam',
    badge: 'Isolated Assessment',
    icon: GraduationCap,
    summary: 'High-integrity coding and MCQ exam room with per-student private workspaces, hidden test cases, and CSV grade exports.',
    guests: 'Blocked (signed-in Student account required)',
    whoCreates: 'Teachers & Administrators',
    editingModel: 'Strict per-student isolation: each student writes in their own private server-backed workspace (students never see peers\' code).',
    tools: ['Countdown timer with Pause/Resume & live adjustment', 'Auto-graded MCQ + Coding test harnesses', 'MCQ & hidden test score withholding until release', 'Tab/focus & paste activity timeline'],
    blocked: ['AI Help & Class Memory (hard-blocked server-side)', 'MCQ scores before results release', 'Resubmitting past attempt limit'],
    ctaLabel: 'Manage Exams in Teacher Portal',
    ctaTarget: '/login?portal=teacher',
  },
]

export default function WorkspaceModesPage() {
  const navigate = useNavigate()
  const containerRef = useRef(null)
  const [selectedId, setSelectedId] = useState('teaching')
  const active = MODES.find((m) => m.id === selectedId) || MODES[0]
  const Icon = active.icon

  usePageAnimations(containerRef, 'modes', selectedId)

  return (
    <PublicShell>
      <main ref={containerRef} className="pt-24 sm:pt-28 pb-16 px-4 sm:px-6 md:px-8 max-w-6xl mx-auto space-y-12">
        <header data-gsap="hero" className="space-y-4 max-w-3xl">
          <h1 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 'clamp(2rem, 4vw, 3.25rem)', lineHeight: 1.1, letterSpacing: '-0.03em', color: 'var(--color-text-6)' }}>
            Five purpose-built <span style={{ fontFamily: 'var(--font-serif)', fontStyle: 'italic', fontWeight: 400, color: 'var(--color-accent)' }}>workspace modes</span>.
          </h1>
          <p className="text-sm sm:text-base leading-relaxed" style={{ color: 'var(--color-text-3)', maxWidth: '62ch' }}>
            Permissions, Yjs document isolation, AI availability, and grading rules are enforced directly on the Node/SQLite backend based on the active mode.
          </p>
        </header>

        {/* Interactive Mode Tabs + Detail Split */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 space-y-2" role="tablist" aria-label="Workspace modes">
            {MODES.map((m) => {
              const MIcon = m.icon
              const isSelected = m.id === active.id
              return (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  data-gsap="card"
                  onClick={() => setSelectedId(m.id)}
                  className="w-full text-left p-3.5 rounded-lg flex items-center gap-3 cursor-pointer transition-colors"
                  style={{
                    background: isSelected ? 'var(--color-surface-raised)' : 'var(--color-surface)',
                    border: `1px solid ${isSelected ? 'var(--color-accent-border)' : 'var(--color-border)'}`,
                  }}
                >
                  <div className="w-9 h-9 rounded-md flex items-center justify-center shrink-0" style={{ background: isSelected ? 'var(--color-accent-muted)' : 'var(--color-bg)', border: `1px solid ${isSelected ? 'var(--color-accent-border)' : 'var(--color-border)'}` }}>
                    <MIcon size={16} style={{ color: isSelected ? 'var(--color-accent)' : 'var(--color-text-3)' }} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold truncate" style={{ color: isSelected ? 'var(--color-text)' : 'var(--color-text-4)' }}>{m.name}</div>
                    <div className="text-xs truncate" style={{ color: 'var(--color-text-3)' }}>{m.badge}</div>
                  </div>
                </button>
              )
            })}
          </div>

          <div data-gsap="swap" className="lg:col-span-8 rounded-xl p-6 sm:p-8 space-y-6" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex flex-wrap items-start justify-between gap-4 pb-5" style={{ borderBottom: '1px solid var(--color-border)' }}>
              <div className="space-y-2">
                <div className="flex items-center gap-2.5">
                  <Icon size={20} style={{ color: 'var(--color-accent)' }} />
                  <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '1.5rem', color: 'var(--color-text-6)' }}>
                    {active.name}
                  </h2>
                </div>
                <p className="text-sm leading-relaxed" style={{ color: 'var(--color-text-3)', maxWidth: '60ch' }}>
                  {active.summary}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate(active.ctaTarget.startsWith('/#') ? '/' : active.ctaTarget)}
                className="px-4 py-2 rounded-md text-xs font-semibold flex items-center gap-2 cursor-pointer border-none shrink-0"
                style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}
              >
                {active.ctaLabel} <ArrowRight size={13} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded-lg space-y-1.5" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--color-text-4)' }}>
                  <Lock size={12} style={{ color: 'var(--color-accent)' }} /> Access Policy
                </div>
                <p style={{ color: 'var(--color-text-3)', lineHeight: 1.55 }}>{active.guests}</p>
              </div>
              <div className="p-4 rounded-lg space-y-1.5" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--color-text-4)' }}>
                  <ShieldCheck size={12} style={{ color: 'var(--color-teal)' }} /> Who Can Create
                </div>
                <p style={{ color: 'var(--color-text-3)', lineHeight: 1.55 }}>{active.whoCreates}</p>
              </div>
            </div>

            <div className="p-4 rounded-lg space-y-1.5 text-xs" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
              <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--color-text-4)' }}>
                <FileText size={12} style={{ color: 'var(--color-accent)' }} /> Document & Sync Behavior
              </div>
              <p style={{ color: 'var(--color-text-3)', lineHeight: 1.6 }}>{active.editingModel}</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-1">
              <div className="space-y-2.5">
                <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--color-teal)' }}>
                  Enabled Capabilities
                </div>
                <ul className="space-y-2 list-none p-0 m-0">
                  {active.tools.map((t) => (
                    <li key={t} className="flex items-start gap-2 text-xs" style={{ color: 'var(--color-text-4)' }}>
                      <CheckCircle2 size={14} className="shrink-0 mt-0.5" style={{ color: 'var(--color-teal)' }} />
                      <span>{t}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-2.5">
                <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--color-text-3)' }}>
                  Server-Enforced Restrictions
                </div>
                {active.blocked.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--color-text-3)' }}>
                    Full collaborative access unless the host toggles read-only or Require Login.
                  </p>
                ) : (
                  <ul className="space-y-2 list-none p-0 m-0">
                    {active.blocked.map((b) => (
                      <li key={b} className="flex items-start gap-2 text-xs" style={{ color: 'var(--color-text-3)' }}>
                        <XCircle size={14} className="shrink-0 mt-0.5" style={{ color: 'var(--color-error)' }} />
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Server RBAC Summary Matrix */}
        <section data-gsap="reveal" className="rounded-xl overflow-hidden" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <div className="px-6 py-4 flex items-center justify-between" style={{ borderBottom: '1px solid var(--color-border)' }}>
            <h2 className="text-sm font-semibold flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
              <Sparkles size={14} style={{ color: 'var(--color-accent)' }} /> Mode Capability Comparison
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--color-border)', color: 'var(--color-text-3)' }}>
                  <th className="py-3 px-4 font-semibold">Mode</th>
                  <th className="py-3 px-4 font-semibold">Guests Allowed</th>
                  <th className="py-3 px-4 font-semibold">Default Write</th>
                  <th className="py-3 px-4 font-semibold">AI & Class RAG</th>
                  <th className="py-3 px-4 font-semibold">Document Isolation</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ['Pairing', 'Yes (host toggleable)', 'Everyone', 'Allowed (host toggleable)', 'Shared Yjs workspace'],
                  ['Friends Squad', 'With login for Squads', 'Everyone', 'Allowed (host toggleable)', 'Shared workspace + board'],
                  ['Teaching', 'No (account required)', 'Host + granted users', 'Allowed (host toggleable)', 'Broadcast read-only default'],
                  ['Interview', 'No (account required)', 'Host + Candidate', 'Hard-blocked', 'Shared + hidden prompt tests'],
                  ['Exam', 'No (account required)', 'Student private doc', 'Hard-blocked', 'Private Yjs doc per student'],
                ].map((row) => (
                  <tr key={row[0]} style={{ borderBottom: '1px solid var(--color-border-subtle)', color: 'var(--color-text-4)' }}>
                    <td className="py-3 px-4 font-semibold" style={{ color: 'var(--color-text)' }}>{row[0]}</td>
                    <td className="py-3 px-4">{row[1]}</td>
                    <td className="py-3 px-4">{row[2]}</td>
                    <td className="py-3 px-4">{row[3]}</td>
                    <td className="py-3 px-4">{row[4]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </PublicShell>
  )
}

import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Sparkles, BookOpen, Code2, ShieldAlert, CheckCircle2, XCircle,
  Database, ArrowRight, FileText, MessageSquare
} from 'lucide-react'
import PublicShell from '../components/PublicShell'
import { usePageAnimations } from '../utils/usePageAnimations'

const SAMPLE_MODES = {
  class: {
    question: 'Why did teacher say useEffect cleanup runs?',
    answer: 'According to [1], useEffect cleanup runs right before the effect re-runs and when the component unmounts to prevent stale subscriptions or timers.',
    source: {
      index: 1,
      title: 'React Hooks Deep Dive',
      type: 'note',
      snippet: 'useEffect cleanup runs before re-running the effect hook so intervals or listeners are cleared cleanly...',
    },
    fallbackAnswer: 'This was not covered in class.',
  },
  coding: {
    question: 'Why is my factorial function hanging on negative numbers?',
    answer: 'Look at your base case check: n <= 1 handles 0 and 1, or if you wrote n === 1 specifically, negative inputs keep subtracting 1 infinitely.',
    hintsOnlyNote: 'With Hints Only active, the tutor guides with concepts and diagnostic clues without writing complete solutions.',
  },
}

export default function AiOverviewPage() {
  const navigate = useNavigate()
  const containerRef = useRef(null)
  const [previewTab, setPreviewTab] = useState('class')

  usePageAnimations(containerRef, 'ai', previewTab)

  return (
    <PublicShell>
      <main ref={containerRef} className="pt-24 sm:pt-28 pb-16 px-4 sm:px-6 md:px-8 max-w-6xl mx-auto space-y-12">
        <header data-gsap="hero" className="space-y-4 max-w-3xl">
          <h1 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 'clamp(2rem, 4vw, 3.25rem)', lineHeight: 1.1, letterSpacing: '-0.03em', color: 'var(--color-text-6)' }}>
            Grounded <span style={{ fontFamily: 'var(--font-serif)', fontStyle: 'italic', fontWeight: 400, color: 'var(--color-accent)' }}>Class Memory</span> & Coding Help.
          </h1>
          <p className="text-sm sm:text-base leading-relaxed" style={{ color: 'var(--color-text-3)', maxWidth: '64ch' }}>
            One assistant split into two strict modes: an evidence-backed RAG tutor anchored strictly to teacher-shared material, and a server-side Yjs code tutor with optional hints-only guardrails.
          </p>
        </header>

        {/* Interactive Dual-Mode Simulation */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 space-y-4">
            <button
              type="button"
              data-gsap="card"
              onClick={() => setPreviewTab('class')}
              className="w-full text-left p-5 rounded-xl space-y-2 cursor-pointer transition-colors"
              style={{
                background: previewTab === 'class' ? 'var(--color-surface-raised)' : 'var(--color-surface)',
                border: `1px solid ${previewTab === 'class' ? 'var(--color-accent-border)' : 'var(--color-border)'}`,
              }}
            >
              <div className="flex items-center gap-2 font-semibold text-sm" style={{ color: previewTab === 'class' ? 'var(--color-accent)' : 'var(--color-text)' }}>
                <BookOpen size={16} /> Mode 1: Ask the class (RAG)
              </div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-3)' }}>
                Hybrid SQLite FTS5 keyword search + vector cosine similarity ranked with Reciprocal Rank Fusion (RRF). Replies strictly from verified room sources with citations <code className="font-mono">[1]</code>, or says &ldquo;This was not covered in class.&rdquo; without calling the LLM.
              </p>
            </button>

            <button
              type="button"
              data-gsap="card"
              onClick={() => setPreviewTab('coding')}
              className="w-full text-left p-5 rounded-xl space-y-2 cursor-pointer transition-colors"
              style={{
                background: previewTab === 'coding' ? 'var(--color-surface-raised)' : 'var(--color-surface)',
                border: `1px solid ${previewTab === 'coding' ? 'var(--color-accent-border)' : 'var(--color-border)'}`,
              }}
            >
              <div className="flex items-center gap-2 font-semibold text-sm" style={{ color: previewTab === 'coding' ? 'var(--color-accent)' : 'var(--color-text)' }}>
                <Code2 size={16} /> Mode 2: Coding help
              </div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-3)' }}>
                Reads the student&apos;s current editor file directly from the server-side Yjs document (never raw browser payloads), streams SSE chunks, and honors teacher <strong>Hints Only</strong> policies.
              </p>
            </button>

            <div data-gsap="card" className="p-4 rounded-xl text-xs space-y-2" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              <div className="flex items-center gap-1.5 font-semibold" style={{ color: '#f0c35a' }}>
                <ShieldAlert size={14} /> Disabled in Exams &amp; Interviews
              </div>
              <p style={{ color: 'var(--color-text-3)', lineHeight: 1.55 }}>
                AI endpoints reject requests server-side whenever the room mode is <code className="font-mono">exam</code> or <code className="font-mono">interview</code>, and guests are always blocked.
              </p>
            </div>
          </div>

          <div data-gsap="card" className="lg:col-span-7 rounded-xl overflow-hidden" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="px-4 py-3 flex items-center justify-between" style={{ borderBottom: '1px solid var(--color-border)' }}>
              <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--color-text)' }}>
                <Sparkles size={14} style={{ color: 'var(--color-accent)' }} />
                {previewTab === 'class' ? 'Ask the class · Grounded Output' : 'Coding help · Hints-Only Preview'}
              </div>
              <span className="pill" style={{ fontSize: '10px' }}>OpenRouter · Anthropic · OpenAI-compat</span>
            </div>

            <div data-gsap="swap" className="p-5 space-y-4 text-xs">
              <div className="p-3 rounded-lg" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
                <div className="font-semibold mb-1" style={{ color: 'var(--color-accent)', fontSize: '10px' }}>STUDENT QUESTION</div>
                <div style={{ color: 'var(--color-text)' }}>{SAMPLE_MODES[previewTab].question}</div>
              </div>

              <div className="p-3.5 rounded-lg space-y-3" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                <div className="font-semibold" style={{ color: 'var(--color-teal)', fontSize: '10px' }}>
                  {previewTab === 'class' ? 'CLASS MEMORY' : 'AI TUTOR'}
                </div>
                <p style={{ color: 'var(--color-text-4)', lineHeight: 1.6, margin: 0 }}>
                  {SAMPLE_MODES[previewTab].answer}
                </p>

                {previewTab === 'class' ? (
                  <div className="pt-2 space-y-1.5" style={{ borderTop: '1px solid var(--color-border)' }}>
                    <div className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--color-text-3)' }}>Sources</div>
                    <div className="p-2.5 rounded" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                      <div className="flex items-center justify-between font-medium" style={{ color: 'var(--color-text)' }}>
                        <span>[1] {SAMPLE_MODES.class.source.title}</span>
                        <span className="uppercase text-[9px]" style={{ color: 'var(--color-teal)' }}>{SAMPLE_MODES.class.source.type}</span>
                      </div>
                      <div className="mt-1 text-[11px]" style={{ color: 'var(--color-text-3)' }}>{SAMPLE_MODES.class.source.snippet}</div>
                    </div>
                  </div>
                ) : (
                  <div className="p-2.5 rounded text-[11px]" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)', color: 'var(--color-accent)' }}>
                    {SAMPLE_MODES.coding.hintsOnlyNote}
                  </div>
                )}
              </div>

              {previewTab === 'class' && (
                <div className="p-3 rounded-lg flex items-center justify-between gap-2 text-[11px]" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                  <span style={{ color: 'var(--color-text-3)' }}>No matching chunk above threshold?</span>
                  <code className="font-mono" style={{ color: '#f0c35a' }}>&ldquo;{SAMPLE_MODES.class.fallbackAnswer}&rdquo;</code>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Allow-list vs Forbidden Ingestion Rules */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div data-gsap="card" className="p-6 rounded-xl space-y-4" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--color-teal)' }}>
              <CheckCircle2 size={16} /> Indexed into Class Memory
            </div>
            <ul className="space-y-3 list-none p-0 m-0 text-xs" style={{ color: 'var(--color-text-4)' }}>
              <li className="flex items-start gap-2.5"><FileText size={14} className="shrink-0 mt-0.5" style={{ color: 'var(--color-teal)' }} /> <span><strong>Teacher-shared notes</strong> — automatically re-indexed when edited and deleted if removed.</span></li>
              <li className="flex items-start gap-2.5"><Database size={14} className="shrink-0 mt-0.5" style={{ color: 'var(--color-teal)' }} /> <span><strong>Shared reference notes</strong> — uploaded PDF, DOCX, Markdown, and text materials approved by the host (never exam extractor papers).</span></li>
              <li className="flex items-start gap-2.5"><MessageSquare size={14} className="shrink-0 mt-0.5" style={{ color: 'var(--color-teal)' }} /> <span><strong>Host explanations in chat</strong> — instructor clarifications sent in room chat.</span></li>
              <li className="flex items-start gap-2.5"><Code2 size={14} className="shrink-0 mt-0.5" style={{ color: 'var(--color-teal)' }} /> <span><strong>Assignment descriptions</strong> — task specifications (without submissions).</span></li>
            </ul>
          </div>

          <div data-gsap="card" className="p-6 rounded-xl space-y-4" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--color-error)' }}>
              <XCircle size={16} /> Strictly Blocked by Allow-List
            </div>
            <ul className="space-y-3 list-none p-0 m-0 text-xs" style={{ color: 'var(--color-text-3)' }}>
              <li className="flex items-start gap-2.5"><XCircle size={14} className="shrink-0 mt-0.5" style={{ color: 'var(--color-error)' }} /> <span>Exam questions, MCQ answer keys, and hidden grading test cases.</span></li>
              <li className="flex items-start gap-2.5"><XCircle size={14} className="shrink-0 mt-0.5" style={{ color: 'var(--color-error)' }} /> <span>Student submissions, peer code, and student/guest chat messages.</span></li>
              <li className="flex items-start gap-2.5"><XCircle size={14} className="shrink-0 mt-0.5" style={{ color: 'var(--color-error)' }} /> <span>Personal student notes and private host interview rubrics/notes.</span></li>
              <li className="flex items-start gap-2.5"><XCircle size={14} className="shrink-0 mt-0.5" style={{ color: 'var(--color-error)' }} /> <span>Cross-room data — retrieval filters SQLite <code className="font-mono">room_id</code> first.</span></li>
            </ul>
          </div>
        </section>

        <div data-gsap="reveal" className="flex flex-wrap items-center justify-between gap-4 p-6 rounded-xl" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <div className="space-y-1">
            <div className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>Ready to try AI Help in a live session?</div>
            <div className="text-xs" style={{ color: 'var(--color-text-3)' }}>Sign in as a student or teacher and open the AI Help tab inside any Pairing, Teaching, or Friends Squad room.</div>
          </div>
          <button
            type="button"
            onClick={() => navigate('/login?portal=student')}
            className="px-4 py-2 rounded-md text-xs font-semibold flex items-center gap-2 cursor-pointer border-none"
            style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}
          >
            Open Student Portal <ArrowRight size={13} />
          </button>
        </div>
      </main>
    </PublicShell>
  )
}

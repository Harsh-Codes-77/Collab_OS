import { useRef, useState, useEffect } from 'react'
import { ShieldCheck, Database, Clock, Trash2, Lock } from 'lucide-react'
import PublicShell from '../components/PublicShell'
import { BACKEND_URL } from '../utils/helpers'
import { usePageAnimations } from '../utils/usePageAnimations'

export default function PrivacyPage() {
  const containerRef = useRef(null)
  usePageAnimations(containerRef, 'privacy')
  const [info, setInfo] = useState({
    enabled: false,
    provider: null,
    providerName: 'the configured AI provider',
    model: null,
    freeFallbackEnabled: false,
    noticeVersion: '2026-12-v2',
    retentionDays: 90,
    dataSent: [
      'Your question text submitted in the AI Help panel',
      'Your currently open editor file (only when "Include my code" is ticked in Coding help mode)',
    ],
    neverSent: [
      'Your email address, password, or account credentials',
      'Student exam answers, MCQ answer keys, or hidden grading tests',
    ],
  })

  useEffect(() => {
    let cancelled = false
    fetch(`${BACKEND_URL}/api/ai/privacy-info`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data && data.providerName) {
          setInfo(data)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <PublicShell>
      <div ref={containerRef} className="max-w-4xl mx-auto px-5 md:px-8 pt-24 pb-20 space-y-10">
        <header data-gsap="hero" className="space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-medium" style={{ background: 'var(--color-accent-muted)', color: 'var(--color-accent)', border: '1px solid var(--color-accent-border)' }}>
            <ShieldCheck size={13} /> Privacy &amp; AI Data Notice · Version {info.noticeVersion || '2026-12'}
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight" style={{ fontFamily: 'var(--font-display)', color: 'var(--color-text-6)' }}>
            How CollabOS handles your questions and Class Memory data
          </h1>
          <p className="text-sm sm:text-base leading-relaxed" style={{ color: 'var(--color-text-4)' }}>
            Before using AI Help inside a classroom session, every signed-in user accepts the active provider and notice version. Consent is required again whenever the provider or notice version changes. AI features are blocked in Exam and Interview rooms, and hosts can disable AI for any room at any time.
          </p>
        </header>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div data-gsap="card" className="p-6 rounded-xl space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--color-teal)' }}>
              <Database size={16} /> External AI Provider
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-4)' }}>
              Active provider configured on this server:{' '}
              <strong style={{ color: 'var(--color-text-6)' }}>{info.providerName}</strong>
              {info.model ? (
                <> · Model: <code className="font-mono">{info.model}</code></>
              ) : null}
            </p>
            {info.freeFallbackEnabled && (
              <p className="text-xs leading-relaxed p-2.5 rounded" style={{ background: 'rgba(240, 195, 90, 0.1)', border: '1px solid rgba(240, 195, 90, 0.3)', color: '#f0c35a' }}>
                Your questions and class notes may be processed by one of several third-party free models.
              </p>
            )}
            <ul className="space-y-2 list-disc pl-4 m-0 text-xs" style={{ color: 'var(--color-text-4)' }}>
              {(info.dataSent || []).map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </div>

          <div data-gsap="card" className="p-6 rounded-xl space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--color-accent)' }}>
              <Lock size={16} /> Data Never Sent to AI Providers
            </div>
            <ul className="space-y-2 list-disc pl-4 m-0 text-xs" style={{ color: 'var(--color-text-4)' }}>
              {(info.neverSent || []).map((item, i) => (
                <li key={i}>{item}</li>
              ))}
              <li>Private personal scratchpads or files from other classrooms.</li>
            </ul>
          </div>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div data-gsap="card" className="p-6 rounded-xl space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--color-text-6)' }}>
              <Clock size={16} /> Retention Schedule
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-4)' }}>
              Individual AI question logs (<code className="font-mono">ai_question_logs</code>) and per-request usage detail rows (<code className="font-mono">ai_usage</code>) are automatically deleted after{' '}
              <strong style={{ color: 'var(--color-text-6)' }}>{info.retentionDays || 90} days</strong>, while anonymized daily per-room request and token totals remain in <code className="font-mono">ai_usage_daily</code>.
              Teacher Class Memory chunks stay stored in SQLite until deleted by the host or admin.
            </p>
          </div>

          <div data-gsap="card" className="p-6 rounded-xl space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--color-text-6)' }}>
              <Trash2 size={16} /> Download or Delete Your Data
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-4)' }}>
              Students can use <strong>Download my data</strong> (complete JSON export including profile, sessions, AI questions, grades, chat messages, checkpoints, personal notes, and submission answers), <strong>Delete my AI history</strong>, and <strong>Delete my account</strong> directly in the <strong>Student Dashboard</strong>. Deleting an account removes personal notes, drafts, checkpoints, AI logs, usage rows, and group memberships; shared chat/grade references are anonymized, and grades are retained anonymized only for rooms where the teacher enabled <strong>keep records</strong>. Deleted usernames are retired so they cannot be re-registered.
            </p>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-4)' }}>
              Database backups keep deleted data for up to <strong>{info.backupRetentionDays || 14} days</strong> (configured via <code>DB_BACKUP_KEEP</code>) before older snapshots are automatically pruned.
            </p>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-3)' }}>
              Teachers can delete Class Memory items in the <strong>Class knowledge</strong> tab, clear room AI question logs from the <strong>Teacher Dashboard</strong>, and transfer or delete their hosted rooms before deleting their account.
            </p>
          </div>
        </section>
      </div>
    </PublicShell>
  )
}

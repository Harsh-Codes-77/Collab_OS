import { useState, useEffect } from 'react'
import { ShieldCheck, Database, Clock, Trash2, Lock } from 'lucide-react'
import PublicShell from '../components/PublicShell'

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000'

export default function PrivacyPage() {
  const [info, setInfo] = useState({
    enabled: false,
    providerName: 'the configured AI provider',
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
      <div className="max-w-4xl mx-auto px-5 md:px-8 pt-10 pb-20 space-y-10">
        <header className="space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-medium" style={{ background: 'var(--color-accent-muted)', color: 'var(--color-accent)', border: '1px solid var(--color-accent-border)' }}>
            <ShieldCheck size={13} /> Privacy &amp; AI Data Notice
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight" style={{ fontFamily: 'var(--font-display)', color: 'var(--color-text-6)' }}>
            How CollabOS handles your questions and Class Memory data
          </h1>
          <p className="text-sm sm:text-base leading-relaxed" style={{ color: 'var(--color-text-4)' }}>
            Before using AI Help inside a classroom session, every user reviews and accepts this notice. AI features are strictly off in Exam and Interview rooms, and hosts can disable AI for any class at any time.
          </p>
        </header>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="p-6 rounded-xl space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--color-teal)' }}>
              <Database size={16} /> External AI Provider
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-4)' }}>
              Active provider configured on this server:{' '}
              <strong style={{ color: 'var(--color-text-6)' }}>{info.providerName}</strong>
            </p>
            <ul className="space-y-2 list-disc pl-4 m-0 text-xs" style={{ color: 'var(--color-text-4)' }}>
              {(info.dataSent || []).map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </div>

          <div className="p-6 rounded-xl space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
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
          <div className="p-6 rounded-xl space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--color-text-6)' }}>
              <Clock size={16} /> Retention Schedule
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-4)' }}>
              AI question logs and usage counters are automatically purged after{' '}
              <strong style={{ color: 'var(--color-text-6)' }}>{info.retentionDays || 90} days</strong>.
              Teacher Class Memory chunks remain stored inside your room&apos;s SQLite database only until deleted by the host or admin.
            </p>
          </div>

          <div className="p-6 rounded-xl space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--color-text-6)' }}>
              <Trash2 size={16} /> How to Delete Your Data
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-4)' }}>
              Teachers can remove individual Class Memory items inside the <strong>Class knowledge</strong> tab and clear classroom AI question history from the <strong>Teacher Dashboard</strong>. Admins can suspend or delete accounts and trigger cleanup from the Admin Panel.
            </p>
          </div>
        </section>
      </div>
    </PublicShell>
  )
}

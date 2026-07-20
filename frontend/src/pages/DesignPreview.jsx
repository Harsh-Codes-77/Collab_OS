import { useState } from 'react'
import MagneticButton from '../components/MagneticButton'
import { useToast } from '../components/Toast'
import { getUserColorPalette } from '../utils/helpers'

const LANGUAGES = ['JavaScript', 'TypeScript', 'Python', 'HTML', 'CSS', 'JSON', 'Markdown']

/**
 * Dev-only design preview route — /design-preview
 * Shows all design tokens, component variants, and motion demos.
 */
export default function DesignPreview() {
  const { addToast } = useToast()
  const [inputValue, setInputValue] = useState('')
  const userColors = getUserColorPalette()

  return (
    <div className="min-h-screen bg-base text-text-primary p-8 font-ui" style={{ fontFamily: 'var(--font-ui)' }}>
      <div className="max-w-5xl mx-auto space-y-16">

        {/* Header */}
        <header className="space-y-2">
          <h1 className="text-4xl font-bold" style={{ fontFamily: 'var(--font-display)', fontSize: 'var(--text-5xl)' }}>
            CollabOS Design System
          </h1>
          <p className="text-text-muted" style={{ fontSize: 'var(--text-md)' }}>
            Tokens, components, and motion — dev-only preview.
          </p>
        </header>

        <hr className="border-border" />

        {/* ── Color Palette ── */}
        <section className="space-y-6">
          <h2 className="text-2xl font-semibold">Color Palette</h2>
          
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wider">Base & Surface</h3>
            <div className="flex gap-3 flex-wrap">
              {[
                { name: 'Base', color: '#0d0d0f' },
                { name: 'Surface', color: '#141417' },
                { name: 'Surface Raised', color: '#1a1a1e' },
                { name: 'Border', color: '#242428' },
                { name: 'Border Subtle', color: '#1c1c20' },
              ].map(({ name, color }) => (
                <div key={name} className="flex flex-col items-center gap-2">
                  <div
                    className="w-20 h-20 rounded-xl border border-border"
                    style={{ backgroundColor: color }}
                  />
                  <span className="text-xs text-text-muted">{name}</span>
                  <span className="text-xs font-mono text-text-faint">{color}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wider">Text</h3>
            <div className="flex gap-3 flex-wrap">
              {[
                { name: 'Primary', color: '#f2f2f0' },
                { name: 'Secondary', color: '#c4c4c0' },
                { name: 'Muted', color: '#8a8a92' },
                { name: 'Faint', color: '#555560' },
              ].map(({ name, color }) => (
                <div key={name} className="flex flex-col items-center gap-2">
                  <div
                    className="w-20 h-20 rounded-xl border border-border flex items-center justify-center"
                    style={{ backgroundColor: '#141417' }}
                  >
                    <span className="text-lg font-bold" style={{ color }}>Aa</span>
                  </div>
                  <span className="text-xs text-text-muted">{name}</span>
                  <span className="text-xs font-mono text-text-faint">{color}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wider">Accent & Semantic</h3>
            <div className="flex gap-3 flex-wrap">
              {[
                { name: 'Accent (Amber)', color: '#e8b339' },
                { name: 'Teal', color: '#4fd1c5' },
                { name: 'Error', color: '#e5484d' },
              ].map(({ name, color }) => (
                <div key={name} className="flex flex-col items-center gap-2">
                  <div
                    className="w-20 h-20 rounded-xl border border-border"
                    style={{ backgroundColor: color }}
                  />
                  <span className="text-xs text-text-muted">{name}</span>
                  <span className="text-xs font-mono text-text-faint">{color}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wider">User Color Palette (8 stable colors)</h3>
            <div className="flex gap-3 flex-wrap">
              {userColors.map((color, i) => (
                <div key={i} className="flex flex-col items-center gap-2">
                  <div
                    className="w-14 h-14 rounded-full border-2 border-border flex items-center justify-center text-sm font-bold"
                    style={{ backgroundColor: color + '22', color, borderColor: color + '44' }}
                  >
                    U{i}
                  </div>
                  <span className="text-xs font-mono text-text-faint">{color}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <hr className="border-border" />

        {/* ── Typography ── */}
        <section className="space-y-6">
          <h2 className="text-2xl font-semibold">Typography</h2>

          <div className="space-y-6">
            <div className="space-y-2">
              <span className="text-xs text-text-faint uppercase tracking-wider">Display — Instrument Serif</span>
              <p style={{ fontFamily: 'var(--font-display)', fontSize: 'var(--text-hero)', lineHeight: 1.1 }}>
                Code Together.
              </p>
            </div>

            <div className="space-y-3">
              <span className="text-xs text-text-faint uppercase tracking-wider">UI — Geist Sans</span>
              {[
                { label: 'text-7xl', size: 'var(--text-7xl)', weight: 700 },
                { label: 'text-5xl', size: 'var(--text-5xl)', weight: 700 },
                { label: 'text-3xl', size: 'var(--text-3xl)', weight: 600 },
                { label: 'text-2xl', size: 'var(--text-2xl)', weight: 600 },
                { label: 'text-xl', size: 'var(--text-xl)', weight: 500 },
                { label: 'text-lg', size: 'var(--text-lg)', weight: 500 },
                { label: 'text-md', size: 'var(--text-md)', weight: 400 },
                { label: 'text-base', size: 'var(--text-base)', weight: 400 },
                { label: 'text-sm', size: 'var(--text-sm)', weight: 400 },
                { label: 'text-xs', size: 'var(--text-xs)', weight: 400 },
              ].map(({ label, size, weight }) => (
                <div key={label} className="flex items-baseline gap-4">
                  <span className="text-xs text-text-faint w-20 shrink-0 font-mono">{label}</span>
                  <span style={{ fontFamily: 'var(--font-ui)', fontSize: size, fontWeight: weight }}>
                    The quick brown fox jumps over the lazy dog
                  </span>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <span className="text-xs text-text-faint uppercase tracking-wider">Mono — JetBrains Mono</span>
              <pre
                className="p-4 rounded-xl border border-border bg-surface"
                style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-base)' }}
              >
{`function fibonacci(n) {
  if (n <= 1) return n
  return fibonacci(n - 1) + fibonacci(n - 2)
}`}
              </pre>
            </div>
          </div>
        </section>

        <hr className="border-border" />

        {/* ── Buttons ── */}
        <section className="space-y-6">
          <h2 className="text-2xl font-semibold">Buttons</h2>

          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wider">Primary (Magnetic)</h3>
            <div className="flex gap-4 flex-wrap">
              <MagneticButton
                className="px-6 py-3 bg-accent text-base font-semibold rounded-xl hover:bg-accent-hover transition-colors cursor-pointer"
                style={{ color: '#0d0d0f' }}
                onClick={() => addToast('Primary action triggered!', 'success')}
              >
                Enter Workspace →
              </MagneticButton>

              <MagneticButton
                className="px-6 py-3 bg-surface border border-border text-text-primary font-medium rounded-xl hover:border-accent-border hover:bg-surface-raised transition-colors cursor-pointer"
                onClick={() => addToast('Secondary action triggered!', 'info')}
              >
                Secondary Action
              </MagneticButton>
            </div>

            <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wider mt-6">Ghost & Danger</h3>
            <div className="flex gap-4 flex-wrap">
              <button className="px-6 py-3 text-text-muted hover:text-text-primary hover:bg-surface-raised rounded-xl transition-all font-medium cursor-pointer">
                Ghost Button
              </button>
              <button className="px-6 py-3 bg-error-muted border border-error-border text-error rounded-xl hover:bg-error/20 transition-all font-medium cursor-pointer">
                Delete Room
              </button>
            </div>
          </div>
        </section>

        <hr className="border-border" />

        {/* ── Inputs ── */}
        <section className="space-y-6">
          <h2 className="text-2xl font-semibold">Inputs</h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-2xl">
            <div className="space-y-2">
              <label className="text-xs font-semibold text-text-muted uppercase tracking-wider">Default</label>
              <input
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder="e.g. Satoshi Nakamoto"
                className="w-full bg-surface border border-border rounded-xl p-4 text-text-primary outline-none focus:border-accent transition-colors placeholder:text-text-faint focus-ring"
                style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-base)' }}
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-text-muted uppercase tracking-wider">With Error</label>
              <input
                type="text"
                defaultValue="invalid-room-$$"
                className="w-full bg-surface border border-error-border rounded-xl p-4 text-text-primary outline-none focus:border-error transition-colors"
                style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-base)' }}
              />
              <p className="text-xs text-error ml-1">Room ID contains invalid characters</p>
            </div>
          </div>
        </section>

        <hr className="border-border" />

        {/* ── Toasts ── */}
        <section className="space-y-6">
          <h2 className="text-2xl font-semibold">Toasts</h2>
          <div className="flex gap-3 flex-wrap">
            {[
              { label: 'Success', type: 'success', msg: 'Room saved successfully' },
              { label: 'Error', type: 'error', msg: 'Connection lost — retrying...' },
              { label: 'Info', type: 'info', msg: 'New version available' },
              { label: 'User Join', type: 'join', msg: 'Alice joined the room' },
              { label: 'User Leave', type: 'leave', msg: 'Bob left the room' },
            ].map(({ label, type, msg }) => (
              <button
                key={type}
                onClick={() => addToast(msg, type)}
                className="px-4 py-2 bg-surface border border-border rounded-lg text-sm text-text-secondary hover:border-accent-border hover:text-text-primary transition-all cursor-pointer"
              >
                {label} Toast
              </button>
            ))}
          </div>
        </section>

        <hr className="border-border" />

        {/* ── Cursor Labels ── */}
        <section className="space-y-6">
          <h2 className="text-2xl font-semibold">Cursor Labels</h2>
          <div className="flex gap-6 flex-wrap items-end p-8 bg-surface rounded-2xl border border-border">
            {['Alice', 'Bob', 'Charlie', 'Diana'].map((name, i) => {
              const color = userColors[i]
              return (
                <div key={name} className="flex flex-col items-center gap-2">
                  {/* Cursor line */}
                  <div className="flex items-start">
                    <div style={{ width: 2, height: 24, backgroundColor: color }} />
                    <div
                      className="px-2 py-0.5 text-xs font-medium rounded-sm whitespace-nowrap"
                      style={{
                        backgroundColor: color,
                        color: '#0d0d0f',
                        fontFamily: 'var(--font-ui)',
                        marginLeft: 1,
                        marginTop: -2,
                      }}
                    >
                      {name}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        <hr className="border-border" />

        {/* ── Skeleton Loading ── */}
        <section className="space-y-6">
          <h2 className="text-2xl font-semibold">Skeleton Loading</h2>
          <div className="max-w-md space-y-3 p-6 bg-surface rounded-2xl border border-border">
            <div className="skeleton h-6 w-3/4 rounded-md" />
            <div className="skeleton h-4 w-full rounded-md" />
            <div className="skeleton h-4 w-5/6 rounded-md" />
            <div className="skeleton h-32 w-full rounded-lg mt-4" />
          </div>
        </section>

        <hr className="border-border" />

        {/* ── Language Tags ── */}
        <section className="space-y-6">
          <h2 className="text-2xl font-semibold">Language Tags</h2>
          <div className="flex gap-2 flex-wrap">
            {LANGUAGES.map((lang, i) => (
              <span
                key={lang}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition-all cursor-pointer ${
                  i === 0
                    ? 'bg-accent-muted border-accent-border text-accent'
                    : 'bg-surface border-border text-text-muted hover:text-text-secondary hover:border-border'
                }`}
              >
                {lang}
              </span>
            ))}
          </div>
        </section>

        <div className="h-16" />
      </div>
    </div>
  )
}

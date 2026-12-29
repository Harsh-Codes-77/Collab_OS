import { useRef } from 'react'
import { Shield, Terminal, Cpu, Lock, Keyboard, Server } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import PublicShell from '../components/PublicShell'
import { usePageAnimations } from '../utils/usePageAnimations'

const LANGUAGES = [
  { name: 'JavaScript', runtime: 'Node 22 Alpine', notes: 'Stdin + timing + automated test harness' },
  { name: 'TypeScript', runtime: 'Node strip-types / tsx', notes: 'Zero-config execution in isolated container' },
  { name: 'Python 3', runtime: 'Python 3.12 Slim', notes: 'Clean stdin/stdout capture & 4KB per-test output cap' },
  { name: 'C & C++', runtime: 'GCC / G++ Sandbox', notes: 'Compile + run inside memory/PID-capped container' },
]

const SHORTCUTS = [
  { keys: 'Ctrl / Cmd + K', desc: 'Open Command Palette (files, panels, formatting, export)' },
  { keys: 'Ctrl / Cmd + Enter', desc: 'Execute active file in isolated sandbox' },
  { keys: 'Line Gutter Menu', desc: 'Attach inline threaded code comments linked to PR export' },
  { keys: 'Sidebar -> Heatmap', desc: 'Toggle author blame annotations without covering editor text' },
]

export default function ArchitecturePage() {
  const navigate = useNavigate()
  const containerRef = useRef(null)

  usePageAnimations(containerRef, 'architecture')

  return (
    <PublicShell>
      <main ref={containerRef} className="pt-24 sm:pt-28 pb-16 px-4 sm:px-6 md:px-8 max-w-6xl mx-auto space-y-12">
        <header data-gsap="hero" className="space-y-4 max-w-3xl">
          <h1 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 'clamp(2rem, 4vw, 3.25rem)', lineHeight: 1.1, letterSpacing: '-0.03em', color: 'var(--color-text-6)' }}>
            Server-verified <span style={{ fontFamily: 'var(--font-serif)', fontStyle: 'italic', fontWeight: 400, color: 'var(--color-accent)' }}>security</span> &amp; sandbox stack.
          </h1>
          <p className="text-sm sm:text-base leading-relaxed" style={{ color: 'var(--color-text-3)', maxWidth: '64ch' }}>
            Every room rule, grade lock, code run, and Yjs synchronization packet is validated on the Node/Express/Socket.IO backend — never trusted from browser state alone.
          </p>
        </header>

        <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[
            {
              icon: Terminal,
              title: 'Zero Host Shell Execution',
              desc: 'Code runs inside disposable non-root Docker containers with --network none, read-only root, tmpfs scratch space, memory/CPU/PID caps, or via a separated authenticated RUNNER_URL host.',
            },
            {
              icon: Lock,
              title: 'httpOnly Auth + CSRF',
              desc: 'Signed JWT sessions stored in httpOnly cookies paired with X-CSRF-Token checks, server-side token revocation on logout/suspend, and split rate limits returning structured JSON 429s.',
            },
            {
              icon: Shield,
              title: 'Yjs Frame & ACL Guards',
              desc: 'Every Socket.IO and /yjs|* packet validates identity, password authorization, and read-only status via canAccessRoom; malformed binary frames trigger a 5-strike disconnect without crashing the server.',
            },
          ].map((card) => {
            const CIcon = card.icon
            return (
              <div key={card.title} data-gsap="card" className="p-5 rounded-xl space-y-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                <div className="w-8 h-8 rounded-md flex items-center justify-center" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}>
                  <CIcon size={15} style={{ color: 'var(--color-accent)' }} />
                </div>
                <h2 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>{card.title}</h2>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-3)' }}>{card.desc}</p>
              </div>
            )
          })}
        </section>

        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div data-gsap="card" className="p-6 rounded-xl space-y-4" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
              <Cpu size={15} style={{ color: 'var(--color-accent)' }} /> Supported Execution Runtimes
            </div>
            <div className="space-y-2.5">
              {LANGUAGES.map((lang) => (
                <div key={lang.name} className="p-3 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                  <div>
                    <div className="text-xs font-semibold" style={{ color: 'var(--color-text)' }}>{lang.name}</div>
                    <div className="text-[11px]" style={{ color: 'var(--color-text-3)' }}>{lang.notes}</div>
                  </div>
                  <span className="pill font-mono shrink-0" style={{ fontSize: '10px' }}>{lang.runtime}</span>
                </div>
              ))}
            </div>
          </div>

          <div data-gsap="card" className="p-6 rounded-xl space-y-4" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
              <Keyboard size={15} style={{ color: 'var(--color-teal)' }} /> Editor &amp; Keyboard Shortcuts
            </div>
            <div className="space-y-2.5">
              {SHORTCUTS.map((sc) => (
                <div key={sc.keys} className="p-3 rounded-lg flex items-center justify-between gap-3" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                  <span className="text-xs" style={{ color: 'var(--color-text-4)' }}>{sc.desc}</span>
                  <kbd className="px-2 py-1 rounded font-mono text-[10px] shrink-0" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-accent)' }}>
                    {sc.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section data-gsap="reveal" className="p-6 rounded-xl space-y-4" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
              <Server size={15} style={{ color: 'var(--color-accent)' }} /> Local Bundle &amp; Self-Hosting Highlights
            </div>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer border-none"
              style={{ background: 'var(--color-accent)', color: '#0a0a0a' }}
            >
              Launch a Workspace
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs" style={{ color: 'var(--color-text-3)', lineHeight: 1.6 }}>
            <div className="p-3.5 rounded-lg" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
              <strong style={{ color: 'var(--color-text-4)' }}>Zero External Editor CDN:</strong> Monaco editor workers and themes bundle locally via <code className="font-mono">@monaco-editor/loader</code> so restricted college labs never stall on &ldquo;Loading...&rdquo;.
            </div>
            <div className="p-3.5 rounded-lg" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
              <strong style={{ color: 'var(--color-text-4)' }}>SQLite + FTS5 + Grace Shutdown:</strong> Single-binary persistence with 50-version checkpoint pruning, soft deletes preserving exam records, and <code className="font-mono">SIGTERM</code> snapshot flushing.
            </div>
          </div>
        </section>
      </main>
    </PublicShell>
  )
}

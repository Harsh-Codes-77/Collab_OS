import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Lenis from 'lenis'
import { ArrowRight, Code2, Users, MessageSquare, Play, History, FolderTree, Zap, Shield } from 'lucide-react'
import MagneticButton from '../components/MagneticButton'

gsap.registerPlugin(ScrollTrigger)

const FEATURES = [
  { icon: FolderTree, title: 'Multi-File Workspace', desc: 'Create files and folders, edit multiple files in tabs — all synced in real-time across every connected session.' },
  { icon: Users, title: 'Live Cursors & Presence', desc: 'See who\'s editing what with color-coded cursors and name tags that smoothly interpolate across the document.' },
  { icon: MessageSquare, title: 'Built-in Chat & Comments', desc: 'Persistent chat panel and inline threaded comments anchored to specific lines — async collaboration without leaving the editor.' },
  { icon: Play, title: 'Code Execution', desc: 'Run JavaScript, TypeScript, or Python directly in the browser. Output console shows stdout, stderr, and timing.' },
  { icon: History, title: 'Version History', desc: 'Auto-checkpoints every 5 minutes. Create manual save points and restore any previous state with one click.' },
  { icon: Shield, title: 'Room Controls', desc: 'Password-protected rooms, host controls, read-only participants, and automatic 30-day expiry for inactive rooms.' },
]

export default function LandingPage() {
  const navigate = useNavigate()
  const containerRef = useRef(null)
  const badgeRef = useRef(null)
  const formRef = useRef(null)

  const [roomIdFromUrl] = useState(() => new URLSearchParams(window.location.search).get('room') || '')

  // Lenis smooth scroll
  useEffect(() => {
    const lenis = new Lenis({ duration: 1.2, easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)), smoothWheel: true })
    function raf(time) { lenis.raf(time); requestAnimationFrame(raf) }
    requestAnimationFrame(raf)
    lenis.on('scroll', ScrollTrigger.update)
    gsap.ticker.add((time) => lenis.raf(time * 1000))
    return () => { lenis.destroy(); gsap.ticker.remove(lenis.raf) }
  }, [])

  // GSAP animations — varied per element
  useEffect(() => {
    const ctx = gsap.context(() => {
      gsap.fromTo(badgeRef.current, { y: -30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.8, delay: 0.1, ease: 'power3.out' })
      gsap.fromTo('.hero-line-1', { x: -60, opacity: 0 }, { x: 0, opacity: 1, duration: 1.1, delay: 0.2, ease: 'expo.out' })
      gsap.fromTo('.hero-line-2', { x: 60, opacity: 0 }, { x: 0, opacity: 1, duration: 1.1, delay: 0.35, ease: 'expo.out' })
      gsap.fromTo('.hero-subtitle', { y: 25, opacity: 0 }, { y: 0, opacity: 1, duration: 0.9, delay: 0.55, ease: 'power2.out' })
      gsap.fromTo(formRef.current, { y: 50, opacity: 0, scale: 0.97 }, { y: 0, opacity: 1, scale: 1, duration: 1, delay: 0.7, ease: 'power3.out' })
      gsap.fromTo('.deco-line', { scaleX: 0 }, { scaleX: 1, duration: 1.5, delay: 0.4, ease: 'expo.out', stagger: 0.15 })

      // Feature cards — scroll-triggered, staggered from alternating sides
      gsap.utils.toArray('.feature-card').forEach((card, i) => {
        gsap.fromTo(card, { y: 40, opacity: 0, x: i % 2 === 0 ? -20 : 20 }, { y: 0, opacity: 1, x: 0, duration: 0.8, ease: 'power3.out', scrollTrigger: { trigger: card, start: 'top 85%', toggleActions: 'play none none none' } })
      })

      // Section headings
      gsap.utils.toArray('.section-heading').forEach(h => {
        gsap.fromTo(h, { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.7, ease: 'power2.out', scrollTrigger: { trigger: h, start: 'top 90%' } })
      })
    }, containerRef)
    return () => ctx.revert()
  }, [])

  const handleJoin = (e) => {
    e.preventDefault()
    const fd = new FormData(e.target)
    const username = fd.get('username')?.trim()
    const roomInput = fd.get('room')?.trim()
    const room = roomInput || Math.random().toString(36).substring(2, 9)
    if (!username) return
    localStorage.setItem('collabos-username', username)
    navigate(`/room/${encodeURIComponent(room)}?username=${encodeURIComponent(username)}`)
  }

  return (
    <div ref={containerRef} className="min-h-screen bg-base text-text-primary overflow-hidden relative">
      {/* Ambient glow */}
      <div className="fixed top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none" style={{ width: 900, height: 500, background: 'radial-gradient(ellipse, rgba(232,179,57,0.06) 0%, transparent 70%)', filter: 'blur(80px)' }} />

      <div className="relative z-10">
        {/* Nav */}
        <nav className="flex items-center justify-between px-6 md:px-12 py-6">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg border" style={{ background: 'var(--color-accent-muted)', borderColor: 'var(--color-accent-border)' }}>
              <Code2 size={18} style={{ color: 'var(--color-accent)' }} />
            </div>
            <span className="text-lg font-semibold" style={{ fontFamily: 'var(--font-ui)' }}>CollabOS</span>
          </div>
        </nav>

        {/* Hero + Form */}
        <section className="px-6 md:px-12 lg:px-20 pt-12 pb-24 md:pb-32">
          <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-20 items-center">
            <div className="lg:col-span-7 space-y-8">
              <div ref={badgeRef} className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border opacity-0" style={{ background: 'var(--color-surface)', borderColor: 'var(--color-border)', fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                <span className="w-2 h-2 rounded-full bg-teal animate-pulse" />
                Real-time collaborative editing
              </div>
              <div>
                <h1 style={{ fontFamily: 'var(--font-display)', lineHeight: 1.05, letterSpacing: '-0.02em' }}>
                  <span className="hero-line-1 block opacity-0" style={{ fontSize: 'clamp(2.5rem, 5.5vw + 0.5rem, 5rem)' }}>Code Together.</span>
                  <span className="hero-line-2 block opacity-0 mt-1" style={{ fontSize: 'clamp(2.5rem, 5.5vw + 0.5rem, 5rem)', color: 'var(--color-accent)' }}>Ship Faster.</span>
                </h1>
              </div>
              <p className="hero-subtitle opacity-0 max-w-lg" style={{ fontSize: 'var(--text-lg)', color: 'var(--color-text-muted)', lineHeight: 1.7, fontFamily: 'var(--font-ui)' }}>
                A real-time collaborative editor with live cursors, inline comments, and instant code execution. No sign-up required.
              </p>
              <div className="flex gap-2 pt-2">
                <div className="deco-line h-px w-16 origin-left" style={{ background: 'var(--color-accent)', opacity: 0.5 }} />
                <div className="deco-line h-px w-10 origin-left" style={{ background: 'var(--color-border)' }} />
                <div className="deco-line h-px w-6 origin-left" style={{ background: 'var(--color-border)' }} />
              </div>
            </div>
            <div className="lg:col-span-5" ref={formRef} style={{ opacity: 0 }}>
              <form onSubmit={handleJoin} className="rounded-2xl border overflow-hidden" style={{ background: 'var(--color-surface)', borderColor: 'var(--color-border)', boxShadow: 'var(--shadow-xl)' }}>
                <div className="h-1" style={{ background: 'linear-gradient(90deg, var(--color-accent), var(--color-teal))' }} />
                <div className="p-8 space-y-6">
                  <div className="space-y-1">
                    <h2 className="text-xl font-semibold" style={{ fontFamily: 'var(--font-ui)' }}>Join a workspace</h2>
                    <p style={{ color: 'var(--color-text-muted)', fontSize: 'var(--text-sm)' }}>Enter your name to start collaborating</p>
                  </div>
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <label htmlFor="username-input" className="block text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--color-text-muted)' }}>Your Name</label>
                      <input id="username-input" type="text" name="username" defaultValue={localStorage.getItem('collabos-username') || ''} required autoComplete="off" placeholder="e.g. Ada Lovelace" className="w-full rounded-xl p-4 outline-none transition-colors focus-ring" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text-primary)', fontFamily: 'var(--font-ui)', fontSize: 'var(--text-base)' }} onFocus={e => e.target.style.borderColor = 'var(--color-accent-border)'} onBlur={e => e.target.style.borderColor = 'var(--color-border)'} />
                    </div>
                    <div className="space-y-2">
                      <label htmlFor="room-input" className="block text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--color-text-muted)' }}>Room ID <span className="ml-2 font-normal normal-case tracking-normal" style={{ color: 'var(--color-text-faint)' }}>optional</span></label>
                      <input id="room-input" type="text" name="room" defaultValue={roomIdFromUrl} autoComplete="off" placeholder="Leave empty for a new room" className="w-full rounded-xl p-4 outline-none transition-colors focus-ring" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text-primary)', fontFamily: 'var(--font-ui)', fontSize: 'var(--text-base)' }} onFocus={e => e.target.style.borderColor = 'var(--color-accent-border)'} onBlur={e => e.target.style.borderColor = 'var(--color-border)'} />
                    </div>
                  </div>
                  <MagneticButton type="submit" strength={0.2} className="w-full py-4 rounded-xl font-semibold flex items-center justify-center gap-2 cursor-pointer group" style={{ background: 'var(--color-accent)', color: 'var(--color-base)', fontSize: 'var(--text-md)', fontFamily: 'var(--font-ui)' }} onMouseEnter={e => e.currentTarget.style.background = 'var(--color-accent-hover)'} onMouseLeave={e => e.currentTarget.style.background = 'var(--color-accent)'}>
                    Enter Workspace <ArrowRight size={18} className="group-hover:translate-x-1 transition-transform" />
                  </MagneticButton>
                </div>
              </form>
            </div>
          </div>
        </section>

        {/* Features */}
        <section className="px-6 md:px-12 lg:px-20 pb-24 md:pb-32">
          <div className="max-w-5xl mx-auto">
            <div className="section-heading mb-12 md:mb-16">
              <div className="flex items-center gap-3 mb-4">
                <div className="h-px flex-1 max-w-16" style={{ background: 'var(--color-accent)', opacity: 0.5 }} />
                <span className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--color-accent)' }}>Features</span>
              </div>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 'clamp(1.75rem, 3vw + 0.5rem, 2.75rem)', lineHeight: 1.15 }}>
                Everything you need to <br />
                <span style={{ color: 'var(--color-accent)' }}>collaborate on code.</span>
              </h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {FEATURES.map((f, i) => (
                <div key={i} className="feature-card p-6 rounded-xl transition-colors group" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border-subtle)' }} onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--color-accent-border)'} onMouseLeave={e => e.currentTarget.style.borderColor = 'var(--color-border-subtle)'}>
                  <div className="p-2.5 rounded-lg inline-block mb-4" style={{ background: 'var(--color-accent-muted)', border: '1px solid var(--color-accent-border)' }}>
                    <f.icon size={20} style={{ color: 'var(--color-accent)' }} />
                  </div>
                  <h3 className="font-semibold mb-2" style={{ fontSize: 'var(--text-md)', fontFamily: 'var(--font-ui)' }}>{f.title}</h3>
                  <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)', lineHeight: 1.6 }}>{f.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="px-6 md:px-12 lg:px-20 pb-24">
          <div className="max-w-3xl mx-auto text-center space-y-6">
            <div className="section-heading">
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 'clamp(1.5rem, 3vw + 0.5rem, 2.5rem)', lineHeight: 1.2 }}>Ready to start coding together?</h2>
              <p className="mt-3" style={{ color: 'var(--color-text-muted)', fontSize: 'var(--text-md)' }}>No sign-up. No install. Just create a room and share the link.</p>
            </div>
            <MagneticButton onClick={() => document.getElementById('username-input')?.focus()} className="px-8 py-4 rounded-xl font-semibold cursor-pointer inline-flex items-center gap-2 group" style={{ background: 'var(--color-accent)', color: 'var(--color-base)', fontSize: 'var(--text-md)' }}>
              <Zap size={18} /> Get Started <ArrowRight size={18} className="group-hover:translate-x-1 transition-transform" />
            </MagneticButton>
          </div>
        </section>

        {/* Footer */}
        <footer className="px-6 md:px-12 py-8" style={{ borderTop: '1px solid var(--color-border)' }}>
          <div className="max-w-6xl mx-auto flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Code2 size={16} style={{ color: 'var(--color-accent)' }} />
              <span className="font-semibold" style={{ fontSize: 'var(--text-sm)' }}>CollabOS</span>
            </div>
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-faint)' }}>Real-time collaborative code editor</span>
          </div>
        </footer>
      </div>
    </div>
  )
}

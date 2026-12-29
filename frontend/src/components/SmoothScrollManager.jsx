import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import Lenis from 'lenis'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'

gsap.registerPlugin(ScrollTrigger)

/**
 * Provides global Lenis smooth scrolling synced to GSAP's ticker across all
 * document-scrolling pages, while leaving full-viewport IDE/embed workspaces
 * (/room/*, /embed/*) and Monaco editors free to handle native scrolling.
 */
export default function SmoothScrollManager() {
  const { pathname, hash } = useLocation()
  const isIdeWorkspace = pathname.startsWith('/room/') || pathname.startsWith('/embed/')

  useEffect(() => {
    const root = document.documentElement
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    if (isIdeWorkspace || reduced) {
      root.classList.remove('lenis', 'lenis-smooth')
      return undefined
    }

    const lenis = new Lenis({
      duration: 1.05,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      wheelMultiplier: 1,
      touchMultiplier: 1.2,
      prevent: (node) =>
        Boolean(
          node?.closest?.(
            '.monaco-editor, .xterm, [data-lenis-prevent], textarea, select, [contenteditable="true"]'
          )
        ),
    })

    lenis.on('scroll', ScrollTrigger.update)
    const tick = (time) => lenis.raf(time * 1000)
    gsap.ticker.add(tick)
    gsap.ticker.lagSmoothing(0)

    if (hash) {
      const target = document.getElementById(hash.slice(1))
      if (target) {
        requestAnimationFrame(() => lenis.scrollTo(target, { offset: -72, duration: 0.9 }))
      }
    } else {
      lenis.scrollTo(0, { immediate: true })
    }

    const refreshId = requestAnimationFrame(() => ScrollTrigger.refresh())

    return () => {
      cancelAnimationFrame(refreshId)
      gsap.ticker.remove(tick)
      lenis.destroy()
    }
  }, [pathname, hash, isIdeWorkspace])

  return null
}

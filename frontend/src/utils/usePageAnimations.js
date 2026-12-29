import { useEffect } from 'react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'

gsap.registerPlugin(ScrollTrigger)

/**
 * Shared GSAP page entrance, scroll-reveal, and interactive panel swap animations.
 * Respects `prefers-reduced-motion` and cleans up cleanly on unmount or key change.
 */
export function usePageAnimations(containerRef, loadKey = '', swapKey = '') {
  useEffect(() => {
    const root = containerRef?.current
    if (!root) return undefined

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced) return undefined

    const ctx = gsap.context(() => {
      const navEls = gsap.utils.toArray('[data-gsap="nav"]', root)
      if (navEls.length > 0) {
        gsap.fromTo(
          navEls,
          { y: -8, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.32, ease: 'power2.out', clearProps: 'transform,opacity' }
        )
      }

      const heroEls = gsap.utils.toArray('[data-gsap="hero"]', root)
      if (heroEls.length > 0) {
        gsap.fromTo(
          heroEls,
          { y: 18, opacity: 0 },
          {
            y: 0,
            opacity: 1,
            duration: 0.42,
            stagger: 0.06,
            ease: 'power3.out',
            clearProps: 'transform,opacity',
          }
        )
      }

      const cardEls = gsap.utils.toArray('[data-gsap="card"]', root)
      let aboveFoldIndex = 0
      cardEls.forEach((card) => {
        const rect = card.getBoundingClientRect()
        const inView = rect.top < window.innerHeight * 0.96
        if (inView) {
          gsap.fromTo(
            card,
            { y: 18, opacity: 0 },
            {
              y: 0,
              opacity: 1,
              duration: 0.38,
              delay: Math.min(aboveFoldIndex * 0.05, 0.3),
              ease: 'power2.out',
              clearProps: 'transform,opacity',
            }
          )
          aboveFoldIndex += 1
        } else {
          gsap.fromTo(
            card,
            { y: 22, opacity: 0 },
            {
              y: 0,
              opacity: 1,
              duration: 0.42,
              ease: 'power2.out',
              clearProps: 'transform,opacity',
              scrollTrigger: {
                trigger: card,
                start: 'top 92%',
                toggleActions: 'play none none none',
              },
            }
          )
        }
      })

      const revealEls = gsap.utils.toArray('[data-gsap="reveal"]', root)
      revealEls.forEach((el) => {
        const rect = el.getBoundingClientRect()
        const inView = rect.top < window.innerHeight * 0.96
        if (inView) {
          gsap.fromTo(
            el,
            { y: 16, opacity: 0 },
            { y: 0, opacity: 1, duration: 0.4, ease: 'power2.out', clearProps: 'transform,opacity' }
          )
        } else {
          gsap.fromTo(
            el,
            { y: 24, opacity: 0 },
            {
              y: 0,
              opacity: 1,
              duration: 0.45,
              ease: 'power2.out',
              clearProps: 'transform,opacity',
              scrollTrigger: {
                trigger: el,
                start: 'top 92%',
                toggleActions: 'play none none none',
              },
            }
          )
        }
      })

      ScrollTrigger.refresh()
    }, root)

    return () => ctx.revert()
  }, [containerRef, loadKey])

  useEffect(() => {
    const root = containerRef?.current
    if (!root || swapKey === '') return undefined

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced) return undefined

    const ctx = gsap.context(() => {
      const swapEls = gsap.utils.toArray('[data-gsap="swap"]', root)
      if (swapEls.length > 0) {
        gsap.fromTo(
          swapEls,
          { y: 8, opacity: 0.45 },
          { y: 0, opacity: 1, duration: 0.25, ease: 'power2.out', clearProps: 'transform,opacity' }
        )
      }
    }, root)

    return () => ctx.revert()
  }, [containerRef, swapKey])
}

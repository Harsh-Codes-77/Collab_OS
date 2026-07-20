import { useRef, useCallback } from 'react'
import gsap from 'gsap'

/**
 * MagneticButton — button that subtly follows cursor within its bounds.
 * Uses GSAP for smooth spring-back animation.
 *
 * Props:
 *  - children: button content
 *  - className: additional styling
 *  - strength: magnetic pull strength (default 0.3)
 *  - all other props forwarded to <button>
 */
export default function MagneticButton({
  children,
  className = '',
  strength = 0.3,
  as: Component = 'button',
  onMouseMove,
  onMouseLeave,
  ...props
}) {
  const ref = useRef(null)

  const handleMouseMove = useCallback((e) => {
    const el = ref.current
    if (!el) return

    const rect = el.getBoundingClientRect()
    const x = e.clientX - rect.left - rect.width / 2
    const y = e.clientY - rect.top - rect.height / 2

    gsap.to(el, {
      x: x * strength,
      y: y * strength,
      duration: 0.3,
      ease: 'power2.out',
    })

    if (onMouseMove) {
      onMouseMove(e)
    }
  }, [strength, onMouseMove])

  const handleMouseLeave = useCallback((e) => {
    const el = ref.current
    if (!el) return

    gsap.to(el, {
      x: 0,
      y: 0,
      duration: 0.5,
      ease: 'elastic.out(1, 0.4)',
    })

    if (onMouseLeave) {
      onMouseLeave(e)
    }
  }, [onMouseLeave])

  return (
    <Component
      ref={ref}
      className={className || 'inline-block'}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      {...props}
    >
      {children}
    </Component>
  )
}

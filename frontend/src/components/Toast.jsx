import { createContext, useContext, useState, useCallback, useRef, useEffect } from 'react'
import gsap from 'gsap'
import { X, CheckCircle, AlertTriangle, Info, UserPlus, UserMinus } from 'lucide-react'

const ToastContext = createContext(null)

const TOAST_ICONS = {
  success: CheckCircle,
  error: AlertTriangle,
  info: Info,
  join: UserPlus,
  leave: UserMinus,
}

const TOAST_COLORS = {
  success: { bg: 'rgba(79, 209, 197, 0.12)', border: 'rgba(79, 209, 197, 0.25)', icon: '#4fd1c5' },
  error: { bg: 'rgba(229, 72, 77, 0.12)', border: 'rgba(229, 72, 77, 0.25)', icon: '#e5484d' },
  info: { bg: 'rgba(232, 179, 57, 0.12)', border: 'rgba(232, 179, 57, 0.25)', icon: '#e8b339' },
  join: { bg: 'rgba(79, 209, 197, 0.12)', border: 'rgba(79, 209, 197, 0.25)', icon: '#4fd1c5' },
  leave: { bg: 'rgba(138, 138, 146, 0.12)', border: 'rgba(138, 138, 146, 0.25)', icon: '#8a8a92' },
}

let toastIdCounter = 0

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])

  const addToast = useCallback((message, type = 'info', duration = 4000) => {
    const id = ++toastIdCounter
    setToasts(prev => [...prev, { id, message, type, duration }])
    return id
  }, [])

  const removeToast = useCallback((id) => {
    setToasts(prev => prev.filter(t => t.id !== id))
  }, [])

  return (
    <ToastContext.Provider value={{ addToast, removeToast }}>
      {children}
      <ToastContainer toasts={toasts} onRemove={removeToast} />
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used within ToastProvider')
  return ctx
}

function ToastContainer({ toasts, onRemove }) {
  return (
    <div
      style={{
        position: 'fixed',
        bottom: '1.5rem',
        right: '1.5rem',
        zIndex: 60,
        display: 'flex',
        flexDirection: 'column-reverse',
        gap: '0.5rem',
        pointerEvents: 'none',
        maxWidth: '380px',
        width: '100%',
      }}
    >
      {toasts.map(toast => (
        <ToastItem key={toast.id} toast={toast} onRemove={onRemove} />
      ))}
    </div>
  )
}

function ToastItem({ toast, onRemove }) {
  const ref = useRef(null)
  const { id, message, type, duration } = toast
  const colors = TOAST_COLORS[type] || TOAST_COLORS.info
  const Icon = TOAST_ICONS[type] || Info

  useEffect(() => {
    const el = ref.current
    if (!el) return

    // Spring-eased slide in from right
    gsap.fromTo(el,
      { x: 120, opacity: 0, scale: 0.9 },
      { x: 0, opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(1.4)' }
    )

    const timer = setTimeout(() => {
      gsap.to(el, {
        x: 120,
        opacity: 0,
        duration: 0.35,
        ease: 'power2.in',
        onComplete: () => onRemove(id),
      })
    }, duration)

    return () => clearTimeout(timer)
  }, [id, duration, onRemove])

  const handleDismiss = () => {
    const el = ref.current
    if (!el) return
    gsap.to(el, {
      x: 120,
      opacity: 0,
      duration: 0.25,
      ease: 'power2.in',
      onComplete: () => onRemove(id),
    })
  }

  return (
    <div
      ref={ref}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '0.75rem',
        padding: '0.875rem 1rem',
        background: colors.bg,
        border: `1px solid ${colors.border}`,
        borderRadius: 'var(--radius-lg)',
        backdropFilter: 'blur(12px)',
        pointerEvents: 'auto',
        fontFamily: 'var(--font-ui)',
        fontSize: 'var(--text-sm)',
        color: 'var(--color-text-primary)',
        boxShadow: 'var(--shadow-lg)',
      }}
    >
      <Icon size={18} color={colors.icon} style={{ flexShrink: 0 }} />
      <span style={{ flex: 1, lineHeight: 1.4 }}>{message}</span>
      <button
        onClick={handleDismiss}
        aria-label="Dismiss notification"
        style={{
          background: 'none',
          border: 'none',
          color: 'var(--color-text-muted)',
          cursor: 'pointer',
          padding: '2px',
          display: 'flex',
          flexShrink: 0,
        }}
      >
        <X size={14} />
      </button>
    </div>
  )
}

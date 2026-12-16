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
  success: { bg: 'rgba(34, 197, 94, 0.12)', border: 'rgba(34, 197, 94, 0.25)', icon: '#22c55e' },
  error: { bg: 'rgba(229, 72, 77, 0.12)', border: 'rgba(229, 72, 77, 0.25)', icon: '#e5484d' },
  info: { bg: 'rgba(130, 170, 255, 0.12)', border: 'rgba(130, 170, 255, 0.25)', icon: '#82aaff' },
  join: { bg: 'rgba(34, 197, 94, 0.12)', border: 'rgba(34, 197, 94, 0.25)', icon: '#22c55e' },
  leave: { bg: 'rgba(100, 106, 115, 0.12)', border: 'rgba(100, 106, 115, 0.25)', icon: '#646a73' },
}

let toastIdCounter = 0

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])

  const addToast = useCallback((message, type = 'info', duration = 3500, action = null) => {
    const id = ++toastIdCounter
    setToasts(prev => [...prev, { id, message, type, duration, action }])
    return id
  }, [])

  const removeToast = useCallback((id) => {
    setToasts(prev => prev.filter(t => t.id !== id))
  }, [])

  // Support global 'toast' CustomEvent from non-React helpers / Monaco handlers
  useEffect(() => {
    const handler = (e) => {
      const { message, type = 'info', duration = 3500 } = e.detail || {}
      if (message) addToast(message, type, duration)
    }
    window.addEventListener('toast', handler)
    return () => window.removeEventListener('toast', handler)
  }, [addToast])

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
        bottom: '1rem',
        right: '1rem',
        zIndex: 60,
        display: 'flex',
        flexDirection: 'column-reverse',
        gap: '6px',
        pointerEvents: 'none',
        maxWidth: '340px',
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
  const { id, message, type, duration, action } = toast
  const colors = TOAST_COLORS[type] || TOAST_COLORS.info
  const Icon = TOAST_ICONS[type] || Info

  useEffect(() => {
    const el = ref.current
    if (!el) return

    gsap.fromTo(el,
      { x: 80, opacity: 0, scale: 0.95 },
      { x: 0, opacity: 1, scale: 1, duration: 0.3, ease: 'power2.out' }
    )

    const timer = setTimeout(() => {
      gsap.to(el, {
        x: 80,
        opacity: 0,
        duration: 0.2,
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
      x: 80,
      opacity: 0,
      duration: 0.15,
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
        gap: '8px',
        padding: '10px 12px',
        background: '#111111',
        backgroundImage: `linear-gradient(${colors.bg}, ${colors.bg})`,
        border: `1px solid ${colors.border}`,
        borderRadius: 'var(--radius-md)',
        pointerEvents: 'auto',
        fontFamily: 'var(--font-ui)',
        fontSize: '12px',
        color: 'var(--color-text)',
      }}
    >
      <Icon size={15} color={colors.icon} style={{ flexShrink: 0, marginTop: action ? '2px' : '0', alignSelf: action ? 'flex-start' : 'center' }} />
      <div style={{ flex: 1, lineHeight: 1.4, display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <span>{message}</span>
        {action && (
          <button
            onClick={() => { action.onClick(); handleDismiss() }}
            style={{ alignSelf: 'flex-start', background: colors.icon, color: '#fff', border: 'none', borderRadius: '4px', padding: '2px 8px', fontSize: '10px', cursor: 'pointer', fontWeight: 600 }}
          >
            {action.label}
          </button>
        )}
      </div>
      <button
        onClick={handleDismiss}
        aria-label="Dismiss notification"
        style={{
          background: 'none',
          border: 'none',
          color: 'var(--color-text-3)',
          cursor: 'pointer',
          padding: '2px',
          display: 'flex',
          flexShrink: 0,
        }}
      >
        <X size={12} />
      </button>
    </div>
  )
}

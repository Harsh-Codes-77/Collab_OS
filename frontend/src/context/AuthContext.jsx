import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import { getCsrfToken, setRuntimeCsrfToken, BACKEND_URL } from '../utils/helpers'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const raw = localStorage.getItem('collabos-auth-user')
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  })
  const [csrfToken, setCsrfToken] = useState(() => getCsrfToken())
  const [loading, setLoading] = useState(true)

  const persistUser = useCallback((nextUser, nextCsrf = '') => {
    localStorage.removeItem('collabos-auth-token')
    localStorage.removeItem('collabos-username')
    if (nextUser) {
      localStorage.setItem('collabos-auth-user', JSON.stringify(nextUser))
      setUser(nextUser)
    } else {
      localStorage.removeItem('collabos-auth-user')
      setUser(null)
    }
    if (nextCsrf) {
      setRuntimeCsrfToken(nextCsrf)
      setCsrfToken(nextCsrf)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    let retryTimer = null

    const verifySession = async (isRetry = false) => {
      try {
        const res = await fetch(`${BACKEND_URL}/api/auth/me`, {
          credentials: 'include',
          cache: 'no-store',
        })
        if (res.status === 401 || res.status === 403) {
          if (!cancelled) persistUser(null)
          return
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`)
        }
        const data = await res.json()
        if (!cancelled && data.user) {
          persistUser(data.user, data.csrfToken || getCsrfToken())
        }
      } catch {
        // Do not log out on transient network/server errors during page refresh; retry once if user cached
        if (!cancelled && !isRetry && localStorage.getItem('collabos-auth-user')) {
          retryTimer = setTimeout(() => { verifySession(true) }, 1500)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    verifySession(false)
    return () => {
      cancelled = true
      if (retryTimer) clearTimeout(retryTimer)
    }
  }, [persistUser])

  const login = useCallback(async ({ identifier, password, portalRole }) => {
    const res = await fetch(`${BACKEND_URL}/api/auth/login`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password, portalRole }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || (res.status >= 500 ? 'Authentication service unavailable. Please try again.' : 'Login failed'))
    persistUser(data.user, data.csrfToken || getCsrfToken())
    return data.user
  }, [persistUser])

  const register = useCallback(async ({ username, email, password, role }) => {
    const res = await fetch(`${BACKEND_URL}/api/auth/register`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, email, password, role }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || (res.status >= 500 ? 'Registration service unavailable. Please try again.' : 'Registration failed'))
    if (data.pendingApproval) {
      return { user: data.user, pendingApproval: true }
    }
    persistUser(data.user, data.csrfToken || getCsrfToken())
    return { user: data.user, pendingApproval: false }
  }, [persistUser])

  const logout = useCallback(async () => {
    try {
      const csrf = getCsrfToken() || csrfToken
      await fetch(`${BACKEND_URL}/api/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        headers: csrf ? { 'X-CSRF-Token': csrf } : undefined,
      })
    } catch (err) {
      void err
    }
    persistUser(null)
    setRuntimeCsrfToken('')
    setCsrfToken('')
  }, [csrfToken, persistUser])

  const authFetch = useCallback(async (path, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase()
    let csrf = getCsrfToken() || csrfToken
    if (method !== 'GET' && !csrf) {
      try {
        const csrfRes = await fetch(`${BACKEND_URL}/api/auth/csrf`, { credentials: 'include' })
        const csrfData = await csrfRes.json().catch(() => ({}))
        csrf = getCsrfToken() || csrfData.csrfToken || ''
        if (csrf) setCsrfToken(csrf)
      } catch (err) {
        void err
      }
    }
    const headers = {
      ...(opts.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(csrf && method !== 'GET' ? { 'X-CSRF-Token': csrf } : {}),
      ...(opts.headers || {}),
    }
    const res = await fetch(`${BACKEND_URL}${path}`, {
      ...opts,
      credentials: 'include',
      headers,
    })
    const data = await res.json().catch(() => ({}))
    if (res.status === 401) {
      persistUser(null)
    }
    if (!res.ok) throw new Error(data.error || 'Request failed')
    return data
  }, [csrfToken, persistUser])

  return (
    <AuthContext.Provider value={{ user, token: '', loading, login, register, logout, authFetch }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}

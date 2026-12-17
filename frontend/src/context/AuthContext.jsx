import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import { getCsrfToken } from '../utils/helpers'

const AuthContext = createContext(null)
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000'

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
    if (nextUser) {
      localStorage.setItem('collabos-auth-user', JSON.stringify(nextUser))
      localStorage.setItem('collabos-username', nextUser.username)
      setUser(nextUser)
    } else {
      localStorage.removeItem('collabos-auth-user')
      setUser(null)
    }
    if (nextCsrf) setCsrfToken(nextCsrf)
  }, [])

  useEffect(() => {
    let cancelled = false
    fetch(`${BACKEND_URL}/api/auth/me`, {
      credentials: 'include',
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('Not signed in')
        return res.json()
      })
      .then((data) => {
        if (!cancelled && data.user) {
          persistUser(data.user, data.csrfToken || getCsrfToken())
        }
      })
      .catch(() => {
        if (!cancelled) persistUser(null)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [persistUser])

  const login = useCallback(async ({ identifier, password, portalRole }) => {
    const res = await fetch(`${BACKEND_URL}/api/auth/login`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password, portalRole }),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'Login failed')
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
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'Registration failed')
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
    if (!res.ok) throw new Error(data.error || 'Request failed')
    return data
  }, [csrfToken])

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

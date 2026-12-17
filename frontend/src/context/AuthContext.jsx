import { createContext, useContext, useState, useEffect, useCallback } from 'react'

const AuthContext = createContext(null)
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000'

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem('collabos-auth-token') || '')
  const [user, setUser] = useState(() => {
    try {
      const raw = localStorage.getItem('collabos-auth-user')
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  })
  const [loading, setLoading] = useState(!!localStorage.getItem('collabos-auth-token'))

  const persistAuth = useCallback((nextToken, nextUser) => {
    if (nextToken && nextUser) {
      const prevUserRaw = localStorage.getItem('collabos-auth-user')
      try {
        const prevUser = prevUserRaw ? JSON.parse(prevUserRaw) : null
        if (prevUser && prevUser.username !== nextUser.username) {
          localStorage.removeItem('collabos-session-token')
        }
      } catch {}
      localStorage.setItem('collabos-auth-token', nextToken)
      localStorage.setItem('collabos-auth-user', JSON.stringify(nextUser))
      localStorage.setItem('collabos-username', nextUser.username)
      setToken(nextToken)
      setUser(nextUser)
    } else {
      localStorage.removeItem('collabos-auth-token')
      localStorage.removeItem('collabos-auth-user')
      localStorage.removeItem('collabos-session-token')
      setToken('')
      setUser(null)
    }
  }, [])

  useEffect(() => {
    if (!token) {
      setLoading(false)
      return
    }
    let cancelled = false
    fetch(`${BACKEND_URL}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('Session expired')
        return res.json()
      })
      .then((data) => {
        if (!cancelled && data.user) {
          persistAuth(token, data.user)
        }
      })
      .catch(() => {
        if (!cancelled) persistAuth('', null)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [token, persistAuth])

  const login = useCallback(async ({ identifier, password, portalRole }) => {
    const res = await fetch(`${BACKEND_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password, portalRole }),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'Login failed')
    persistAuth(data.token, data.user)
    return data.user
  }, [persistAuth])

  const register = useCallback(async ({ username, email, password, role }) => {
    const res = await fetch(`${BACKEND_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, email, password, role }),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'Registration failed')
    persistAuth(data.token, data.user)
    return data.user
  }, [persistAuth])

  const logout = useCallback(() => {
    persistAuth('', null)
  }, [persistAuth])

  const authFetch = useCallback(async (path, opts = {}) => {
    const headers = {
      ...(opts.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(opts.headers || {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    }
    const res = await fetch(`${BACKEND_URL}${path}`, { ...opts, headers })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || 'Request failed')
    return data
  }, [token])

  return (
    <AuthContext.Provider value={{ user, token, loading, login, register, logout, authFetch }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}

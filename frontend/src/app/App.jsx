import './App.css'
import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { ToastProvider } from '../components/Toast'
import { AuthProvider } from '../context/AuthContext'
import ErrorBoundary from '../components/ErrorBoundary'
import SmoothScrollManager from '../components/SmoothScrollManager'
import LandingPage from '../pages/LandingPage'
import NotFoundPage from '../pages/NotFoundPage'
import { retryChunk } from '../utils/chunkRecovery'

const EditorPage = lazy(() => retryChunk(() => import('../pages/EditorPage')))
const DashboardPage = lazy(() => retryChunk(() => import('../pages/DashboardPage')))
const EmbedPage = lazy(() => retryChunk(() => import('../pages/EmbedPage')))
const AuthPage = lazy(() => retryChunk(() => import('../pages/AuthPage')))
const StudentPanel = lazy(() => retryChunk(() => import('../pages/StudentPanel')))
const TeacherPanel = lazy(() => retryChunk(() => import('../pages/TeacherPanel')))
const FriendsPanel = lazy(() => retryChunk(() => import('../pages/FriendsPanel')))
const AdminPanel = lazy(() => retryChunk(() => import('../pages/AdminPanel')))
const WorkspaceModesPage = lazy(() => retryChunk(() => import('../pages/WorkspaceModesPage')))
const AiOverviewPage = lazy(() => retryChunk(() => import('../pages/AiOverviewPage')))
const ArchitecturePage = lazy(() => retryChunk(() => import('../pages/ArchitecturePage')))
const PrivacyPage = lazy(() => retryChunk(() => import('../pages/PrivacyPage')))
const ResetPasswordPage = lazy(() => retryChunk(() => import('../pages/ResetPasswordPage')))
const VerifyEmailPage = lazy(() => retryChunk(() => import('../pages/VerifyEmailPage')))

function RouteFallback() {
  return (
    <div
      className="min-h-screen flex items-center justify-center"
      style={{ background: 'var(--color-bg)', color: 'var(--color-text-3)', fontFamily: 'var(--font-ui)', fontSize: '13px' }}
    >
      Loading workspace...
    </div>
  )
}

function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <SmoothScrollManager />
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/" element={<LandingPage />} />
                <Route path="/modes" element={<WorkspaceModesPage />} />
                <Route path="/ai-assistant" element={<AiOverviewPage />} />
                <Route path="/security" element={<ArchitecturePage />} />
                <Route path="/privacy" element={<PrivacyPage />} />
                <Route path="/login" element={<AuthPage />} />
                <Route path="/register" element={<AuthPage />} />
                <Route path="/reset-password" element={<ResetPasswordPage />} />
                <Route path="/verify-email" element={<VerifyEmailPage />} />
                <Route path="/student" element={<StudentPanel />} />
                <Route path="/teacher" element={<TeacherPanel />} />
                <Route path="/friends" element={<FriendsPanel />} />
                <Route path="/admin" element={<AdminPanel />} />
                <Route path="/admin/login" element={<AuthPage adminOnly />} />
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route path="/embed/:roomId" element={<EmbedPage />} />
                <Route path="/room/:roomId" element={<EditorPage />} />
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  )
}

export default App

import './App.css'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { ToastProvider } from '../components/Toast'
import { AuthProvider } from '../context/AuthContext'
import LandingPage from '../pages/LandingPage'
import EditorPage from '../pages/EditorPage'
import DashboardPage from '../pages/DashboardPage'
import EmbedPage from '../pages/EmbedPage'
import AuthPage from '../pages/AuthPage'
import StudentPanel from '../pages/StudentPanel'
import TeacherPanel from '../pages/TeacherPanel'
import FriendsPanel from '../pages/FriendsPanel'
import AdminPanel from '../pages/AdminPanel'

function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<AuthPage />} />
            <Route path="/register" element={<AuthPage />} />
            <Route path="/student" element={<StudentPanel />} />
            <Route path="/teacher" element={<TeacherPanel />} />
            <Route path="/friends" element={<FriendsPanel />} />
            <Route path="/admin" element={<AdminPanel />} />
            <Route path="/admin/login" element={<AuthPage adminOnly />} />
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/embed/:roomId" element={<EmbedPage />} />
            <Route path="/room/:roomId" element={<EditorPage />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  )
}

export default App

import './App.css'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { ToastProvider } from '../components/Toast'
import LandingPage from '../pages/LandingPage'
import EditorPage from '../pages/EditorPage'
import DashboardPage from '../pages/DashboardPage'
import EmbedPage from '../pages/EmbedPage'

function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/embed/:roomId" element={<EmbedPage />} />
          <Route path="/room/:roomId" element={<EditorPage />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  )
}

export default App
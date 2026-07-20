import './App.css'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { ToastProvider } from '../components/Toast'
import LandingPage from '../pages/LandingPage'
import EditorPage from '../pages/EditorPage'

function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/room/:roomId" element={<EditorPage />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  )
}

export default App
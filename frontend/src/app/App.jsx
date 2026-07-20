import './App.css'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { ToastProvider } from '../components/Toast'
import GrainOverlay from '../components/GrainOverlay'
import LandingPage from '../pages/LandingPage'
import EditorPage from '../pages/EditorPage'
import DesignPreview from '../pages/DesignPreview'

function App() {
  return (
    <ToastProvider>
      <GrainOverlay />
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/room/:roomId" element={<EditorPage />} />
          <Route path="/design-preview" element={<DesignPreview />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  )
}

export default App
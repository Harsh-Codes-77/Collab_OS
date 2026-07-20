import { useState } from 'react'
import { useRoom } from '../context/RoomContext'
import { useToast } from './Toast'
import JSZip from 'jszip'
import { saveAs } from 'file-saver'
import { QRCodeSVG } from 'qrcode.react'
import { Download, Link, QrCode, X, Archive } from 'lucide-react'

export default function ExportMenu({ isOpen, onClose }) {
  const { files, getFileContent, roomId } = useRoom()
  const { addToast } = useToast()
  const [showQR, setShowQR] = useState(false)

  const handleZipDownload = async () => {
    const zip = new JSZip()
    const fileItems = files.filter(f => f.type === 'file')
    const folders = files.filter(f => f.type === 'folder')

    // Build path map
    const pathMap = new Map()
    const getPath = (item) => {
      if (pathMap.has(item.id)) return pathMap.get(item.id)
      if (!item.parentId) { pathMap.set(item.id, item.name); return item.name }
      const parent = files.find(f => f.id === item.parentId)
      if (!parent) { pathMap.set(item.id, item.name); return item.name }
      const parentPath = getPath(parent)
      const full = `${parentPath}/${item.name}`
      pathMap.set(item.id, full)
      return full
    }

    for (const file of fileItems) {
      const yText = getFileContent(file.id)
      const content = yText ? yText.toString() : ''
      const filePath = getPath(file)
      zip.file(filePath, content)
    }

    const blob = await zip.generateAsync({ type: 'blob' })
    saveAs(blob, `collabos-${roomId}.zip`)
    addToast('Workspace downloaded as ZIP', 'success')
    onClose()
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 flex items-center justify-center" style={{ zIndex: 50, background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(4px)' }} onClick={onClose}>
      <div className="w-full max-w-sm rounded-xl overflow-hidden" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', boxShadow: 'var(--shadow-xl)', fontFamily: 'var(--font-ui)' }} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3" style={{ borderBottom: '1px solid var(--color-border)' }}>
          <span className="font-semibold" style={{ fontSize: 'var(--text-sm)' }}>Export & Share</span>
          <button onClick={onClose} className="p-1 rounded cursor-pointer" style={{ color: 'var(--color-text-faint)' }} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="p-4 space-y-2">
          <button onClick={handleZipDownload} className="w-full flex items-center gap-3 p-3 rounded-lg cursor-pointer transition-colors" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border-subtle)' }}>
            <Archive size={18} style={{ color: 'var(--color-accent)' }} />
            <div className="text-left">
              <div style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-primary)', fontWeight: 500 }}>Download as ZIP</div>
              <div style={{ fontSize: '11px', color: 'var(--color-text-faint)' }}>All files with folder structure</div>
            </div>
          </button>
          <button onClick={() => { const inviteUrl = `${window.location.origin}/?room=${encodeURIComponent(roomId)}`; navigator.clipboard.writeText(inviteUrl); addToast('Link copied', 'success') }} className="w-full flex items-center gap-3 p-3 rounded-lg cursor-pointer transition-colors" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border-subtle)' }}>
            <Link size={18} style={{ color: 'var(--color-teal)' }} />
            <div className="text-left">
              <div style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-primary)', fontWeight: 500 }}>Copy Invite Link</div>
              <div style={{ fontSize: '11px', color: 'var(--color-text-faint)' }}>Share room with others</div>
            </div>
          </button>
          <button onClick={() => setShowQR(!showQR)} className="w-full flex items-center gap-3 p-3 rounded-lg cursor-pointer transition-colors" style={{ background: showQR ? 'var(--color-accent-muted)' : 'var(--color-surface-raised)', border: `1px solid ${showQR ? 'var(--color-accent-border)' : 'var(--color-border-subtle)'}` }}>
            <QrCode size={18} style={{ color: 'var(--color-accent)' }} />
            <div className="text-left">
              <div style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-primary)', fontWeight: 500 }}>QR Code</div>
              <div style={{ fontSize: '11px', color: 'var(--color-text-faint)' }}>Scan to join on another device</div>
            </div>
          </button>
          {showQR && (
            <div className="flex justify-center p-4 rounded-lg" style={{ background: 'white' }}>
              <QRCodeSVG value={`${window.location.origin}/?room=${encodeURIComponent(roomId)}`} size={180} bgColor="white" fgColor="#0d0d0f" />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

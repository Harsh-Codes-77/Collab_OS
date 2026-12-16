import { useState } from 'react'
import { useRoom } from '../context/RoomContext'
import { useToast } from './Toast'
import JSZip from 'jszip'
import { saveAs } from 'file-saver'
import { QRCodeSVG } from 'qrcode.react'
import { Link, QrCode, X, Archive, StopCircle, FileCode, Copy } from 'lucide-react'
import PRExportModal from './PRExportModal'

export default function ExportMenu({ isOpen, onClose }) {
  const { files, getFileContent, roomId, mainSocket, isHost, roomMode } = useRoom()
  const { addToast } = useToast()
  const [showQR, setShowQR] = useState(false)
  const [prModalOpen, setPrModalOpen] = useState(false)

  const inviteUrl = `${window.location.origin}/?room=${encodeURIComponent(roomId)}`

  const handleZipDownload = async () => {
    const zip = new JSZip()
    const fileItems = files.filter(f => f.type === 'file')

    const pathMap = new Map()
    const getPath = (item) => {
      if (pathMap.has(item.id)) return pathMap.get(item.id)
      if (!item.parentId) { pathMap.set(item.id, item.name); return item.name }
      const parent = files.find(f => f.id === item.parentId)
      if (!parent) { pathMap.set(item.id, item.name); return item.name }
      const full = `${getPath(parent)}/${item.name}`
      pathMap.set(item.id, full)
      return full
    }

    for (const file of fileItems) {
      const yText = getFileContent(file.id)
      const content = yText ? yText.toString() : ''
      zip.file(getPath(file), content)
    }

    const blob = await zip.generateAsync({ type: 'blob' })
    saveAs(blob, `collabos-${roomId}.zip`)
    addToast('Workspace downloaded as ZIP', 'success')
    onClose()
  }

  const handleEndSession = () => {
    if (!confirm('End session for everyone? This will download a markdown summary and delete the room.')) return

    let summary = `# CollabOS Session Summary: ${roomId}\n\n`
    summary += `## Code Snapshot\n`
    files.filter(f => f.type === 'file').forEach(f => {
      summary += `### ${f.name}\n\`\`\`${f.language || ''}\n${getFileContent(f.id)?.toString() || ''}\n\`\`\`\n\n`
    })

    const blob = new Blob([summary], { type: 'text/markdown' })
    saveAs(blob, `session-summary-${roomId}.md`)

    if (mainSocket) {
      mainSocket.emit('host:delete-room')
    }
    onClose()
  }

  return (
    <>
      {isOpen && (
        <div className="fixed inset-0 flex items-center justify-center" style={{ zIndex: 50, background: 'rgba(0,0,0,0.5)' }} onClick={onClose}>
          <div className="w-full max-w-sm rounded-lg overflow-hidden" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }} onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-3 py-2.5" style={{ borderBottom: '1px solid var(--color-border)' }}>
              <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-text)' }}>Export & Share</span>
              <button onClick={onClose} className="p-1 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }} aria-label="Close"><X size={14} /></button>
            </div>
            <div className="p-3 space-y-1.5">
              <button onClick={handleZipDownload} className="w-full flex items-center gap-2.5 p-2.5 rounded-md cursor-pointer transition-colors" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
                <Archive size={15} style={{ color: 'var(--color-accent)' }} />
                <div className="text-left">
                  <div style={{ fontSize: '12px', color: 'var(--color-text)', fontWeight: 500 }}>Download as ZIP</div>
                  <div style={{ fontSize: '10px', color: 'var(--color-text-3)' }}>All files with folder structure</div>
                </div>
              </button>
              <button onClick={() => { navigator.clipboard.writeText(inviteUrl); addToast('Invite link copied', 'success') }} className="w-full flex items-center gap-2.5 p-2.5 rounded-md cursor-pointer transition-colors" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
                <Link size={15} style={{ color: 'var(--color-teal)' }} />
                <div className="text-left">
                  <div style={{ fontSize: '12px', color: 'var(--color-text)', fontWeight: 500 }}>Copy Invite Link</div>
                  <div style={{ fontSize: '10px', color: 'var(--color-text-3)' }}>Shareable URL to join this room</div>
                </div>
              </button>
              <button onClick={() => { navigator.clipboard.writeText(roomId); addToast('Room ID copied', 'success') }} className="w-full flex items-center gap-2.5 p-2.5 rounded-md cursor-pointer transition-colors" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
                <Copy size={15} style={{ color: 'var(--color-text-4)' }} />
                <div className="text-left">
                  <div style={{ fontSize: '12px', color: 'var(--color-text)', fontWeight: 500 }}>Copy Room ID</div>
                  <div style={{ fontSize: '10px', color: 'var(--color-text-3)' }}>{roomId}</div>
                </div>
              </button>
              <button onClick={() => setShowQR(!showQR)} className="w-full flex items-center gap-2.5 p-2.5 rounded-md cursor-pointer transition-colors" style={{ background: showQR ? 'var(--color-accent-muted)' : 'var(--color-surface-raised)', border: `1px solid ${showQR ? 'var(--color-accent-border)' : 'rgba(255,255,255,0.08)'}` }}>
                <QrCode size={15} style={{ color: 'var(--color-accent)' }} />
                <div className="text-left">
                  <div style={{ fontSize: '12px', color: 'var(--color-text)', fontWeight: 500 }}>QR Code</div>
                  <div style={{ fontSize: '10px', color: 'var(--color-text-3)' }}>Scan to join on another device</div>
                </div>
              </button>

              <button onClick={() => { setPrModalOpen(true); onClose() }} className="w-full flex items-center gap-2.5 p-2.5 rounded-md cursor-pointer transition-colors" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
                <FileCode size={15} style={{ color: 'var(--color-text)' }} />
                <div className="text-left">
                  <div style={{ fontSize: '12px', color: 'var(--color-text)', fontWeight: 500 }}>Export as PR / GitHub Gist</div>
                  <div style={{ fontSize: '10px', color: 'var(--color-text-3)' }}>Markdown summary, comments & Gist</div>
                </div>
              </button>

              {isHost && (roomMode === 'interview' || roomMode === 'teaching' || roomMode === 'exam') && (
                <button onClick={handleEndSession} className="w-full flex items-center gap-2.5 p-2.5 rounded-md cursor-pointer transition-colors" style={{ background: 'var(--color-error-muted)', border: '1px solid var(--color-error-border)' }}>
                  <StopCircle size={15} style={{ color: 'var(--color-error)' }} />
                  <div className="text-left">
                    <div style={{ fontSize: '12px', color: 'var(--color-error)', fontWeight: 500 }}>End Session & Delete Room</div>
                    <div style={{ fontSize: '10px', color: 'var(--color-text-3)' }}>Export code snapshot and close room</div>
                  </div>
                </button>
              )}

              {showQR && (
                <div className="flex justify-center p-3 rounded-md" style={{ background: 'white' }}>
                  <QRCodeSVG value={inviteUrl} size={160} bgColor="white" fgColor="#0a0a0a" />
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      <PRExportModal isOpen={prModalOpen} onClose={() => setPrModalOpen(false)} />
    </>
  )
}

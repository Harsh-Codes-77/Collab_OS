import { useRoom } from '../context/RoomContext'
import { ROOM_MODES } from '../context/RoomContext'
import { X, Settings } from 'lucide-react'

export default function RoomSettingsModal({ isOpen, onClose }) {
  const { isHost, roomMode, setRoomMode, publicEmbedEnabled, setPublicEmbedEnabled, roomId } = useRoom()

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 md:p-8" style={{ background: 'rgba(0, 0, 0, 0.5)', backdropFilter: 'blur(4px)' }}>
      <div className="w-full max-w-md flex flex-col rounded-lg shadow-2xl" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }}>
        
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
          <div className="flex items-center gap-2">
            <Settings size={14} style={{ color: 'var(--color-accent)' }} />
            <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--color-text)' }}>Room Settings</span>
          </div>
          <button onClick={onClose} className="p-1 rounded transition-colors hover:bg-white/10" style={{ color: 'var(--color-text-3)' }}>
            <X size={14} />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4">
          <div className="space-y-1.5">
            <label className="eyebrow" style={{ fontSize: '11px' }}>Room Mode</label>
            {isHost ? (
              <select 
                value={roomMode} 
                onChange={(e) => setRoomMode(e.target.value)}
                className="w-full rounded-md px-3 py-2 outline-none" 
                style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '13px' }}
              >
                <option value="pairing">Pairing (Equal access)</option>
                <option value="teaching">Teaching (Broadcast & Read-only)</option>
                <option value="interview">Interview (Notes & Restrictions)</option>
              </select>
            ) : (
              <div className="px-3 py-2 rounded-md" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text-3)', fontSize: '13px' }}>
                {ROOM_MODES[roomMode]?.name || 'Pairing'} (Only host can change)
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <p style={{ fontSize: '12px', color: 'var(--color-text-3)', lineHeight: 1.5 }}>
              {roomMode === 'pairing' && 'Flat, equal write access for everyone. Standard collaborative editing.'}
              {roomMode === 'teaching' && 'Host broadcasts viewport by default. Participants are read-only unless granted write access.'}
              {roomMode === 'interview' && 'Host gets private notes panel. Candidate has paste blocking. (Timer and export auto-enabled).'}
            </p>
          </div>

          <div style={{ borderTop: '1px solid var(--color-border)', margin: '16px -16px 0', padding: '16px 16px 0' }} />

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <label className="eyebrow block" style={{ fontSize: '11px', color: 'var(--color-text)' }}>Public Embed</label>
                <p style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>Allow read-only iframe embedding of this room.</p>
              </div>
              {isHost ? (
                <button
                  onClick={() => setPublicEmbedEnabled(!publicEmbedEnabled)}
                  className="w-10 h-5 rounded-full relative cursor-pointer transition-colors"
                  style={{ background: publicEmbedEnabled ? 'var(--color-accent)' : 'var(--color-surface)', border: `1px solid ${publicEmbedEnabled ? 'var(--color-accent-border)' : 'var(--color-border)'}` }}
                >
                  <div className="absolute top-[2px] left-[2px] w-3.5 h-3.5 rounded-full bg-white transition-transform" style={{ transform: `translateX(${publicEmbedEnabled ? '18px' : '0'})` }} />
                </button>
              ) : (
                <div className="text-xs" style={{ color: 'var(--color-text-3)' }}>{publicEmbedEnabled ? 'Enabled' : 'Disabled'}</div>
              )}
            </div>

            {publicEmbedEnabled && (
              <div className="p-3 rounded-md space-y-2" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                <div className="flex justify-between items-center">
                  <span style={{ fontSize: '11px', color: 'var(--color-text-3)' }}>Embed URL</span>
                  <button onClick={() => navigator.clipboard.writeText(`${window.location.origin}/embed/${roomId}`)} className="text-[10px] cursor-pointer hover:underline" style={{ color: 'var(--color-accent)' }}>Copy</button>
                </div>
                <div className="font-mono text-[10px] truncate" style={{ color: 'var(--color-text-4)' }}>
                  {`<iframe src="${window.location.origin}/embed/${roomId}" width="100%" height="600px" style="border:none;"></iframe>`}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

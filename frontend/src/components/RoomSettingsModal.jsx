import { useRoom, ROOM_MODES } from '../context/RoomContext'
import { useToast } from './Toast'
import { X, Settings, Trash2, Copy } from 'lucide-react'

export default function RoomSettingsModal({ isOpen, onClose }) {
  const {
    isHost, roomMode, setRoomMode, publicEmbedEnabled, setPublicEmbedEnabled,
    requireLogin, setRequireLogin, keepRecords, setKeepRecords,
    roomId, fontSize, setFontSize, mainSocket
  } = useRoom()
  const { addToast } = useToast()

  if (!isOpen) return null

  const handleDeleteRoom = () => {
    if (!isHost || !mainSocket) return
    if (!confirm('Permanently delete this room and disconnect all participants?')) return
    mainSocket.emit('host:delete-room')
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 md:p-8" style={{ background: 'rgba(0, 0, 0, 0.5)', backdropFilter: 'blur(4px)' }} onClick={onClose}>
      <div className="w-full max-w-md flex flex-col rounded-lg" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
          <div className="flex items-center gap-2">
            <Settings size={14} style={{ color: 'var(--color-accent)' }} />
            <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--color-text)' }}>Room Settings</span>
          </div>
          <button aria-label="Close room settings" onClick={onClose} className="p-1 rounded transition-colors hover:bg-white/10 cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }}>
            <X size={14} />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="settings-room-mode" className="eyebrow" style={{ fontSize: '11px' }}>Room Mode</label>
            {isHost ? (
              <select
                id="settings-room-mode"
                value={roomMode}
                onChange={(e) => {
                  setRoomMode(e.target.value)
                  addToast(`Room switched to ${ROOM_MODES[e.target.value]?.name || e.target.value} mode`, 'success')
                }}
                className="w-full rounded-md px-3 py-2 outline-none"
                style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: '13px' }}
              >
                <option value="pairing">Pairing (Equal access)</option>
                <option value="teaching">Teaching (Broadcast & Read-only)</option>
                <option value="interview">Interview (Live Call, Rubric & Restrictions)</option>
                <option value="exam">Exam (Timed Assessment, Auto-Grading & Activity Signals)</option>
              </select>
            ) : (
              <div className="px-3 py-2 rounded-md" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text-3)', fontSize: '13px' }}>
                {ROOM_MODES[roomMode]?.name || 'Pairing'} (Only host can change)
              </div>
            )}
            <p style={{ fontSize: '12px', color: 'var(--color-text-3)', lineHeight: 1.5 }}>
              {roomMode === 'pairing' && 'Equal write access for everyone. Standard collaborative coding.'}
              {roomMode === 'teaching' && 'Host broadcasts viewport by default. Participants are read-only unless granted write access.'}
              {roomMode === 'interview' && 'Live video/audio call, interviewer prompt push, private rubric scorecard, and paste activity signals.'}
              {roomMode === 'exam' && 'Timed coding + MCQ assessment with automated test-case grading and tab-switch/paste activity signals.'}
            </p>
          </div>

          <div className="space-y-1.5 pt-2" style={{ borderTop: '1px solid var(--color-border)' }}>
            <div className="flex items-center justify-between">
              <div>
                <label htmlFor="settings-font-size" className="eyebrow block" style={{ fontSize: '11px', color: 'var(--color-text)' }}>Editor Font Size</label>
                <p style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>Saved locally in your browser.</p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="settings-font-size"
                  type="range"
                  min={11}
                  max={24}
                  value={fontSize}
                  onChange={(e) => setFontSize(Number(e.target.value))}
                  className="w-24"
                />
                <span className="font-mono text-xs" style={{ color: 'var(--color-text)', minWidth: 32 }}>{fontSize}px</span>
              </div>
            </div>
          </div>

          <div className="space-y-3 pt-2" style={{ borderTop: '1px solid var(--color-border)' }}>
            <div className="flex items-center justify-between">
              <div>
                <label htmlFor="settings-require-login" className="eyebrow block" style={{ fontSize: '11px', color: 'var(--color-text)' }}>Require Login</label>
                <p style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>Require a signed-in account to join (blocks guests).</p>
              </div>
              {isHost ? (
                <button
                  id="settings-require-login"
                  type="button"
                  aria-label="Require Login"
                  onClick={() => setRequireLogin(!requireLogin)}
                  className="w-10 h-5 rounded-full relative cursor-pointer transition-colors"
                  style={{ background: requireLogin ? 'var(--color-accent)' : 'var(--color-surface)', border: `1px solid ${requireLogin ? 'var(--color-accent-border)' : 'var(--color-border)'}` }}
                >
                  <div className="absolute top-[2px] left-[2px] w-3.5 h-3.5 rounded-full bg-white transition-transform" style={{ transform: `translateX(${requireLogin ? '18px' : '0'})` }} />
                </button>
              ) : (
                <div className="text-xs" style={{ color: 'var(--color-text-3)' }}>{requireLogin ? 'Enabled' : 'Disabled'}</div>
              )}
            </div>

            <div className="flex items-center justify-between">
              <div>
                <label htmlFor="settings-public-embed" className="eyebrow block" style={{ fontSize: '11px', color: 'var(--color-text)' }}>Public Embed</label>
                <p style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>Allow read-only iframe embedding of this room.</p>
              </div>
              {isHost ? (
                <button
                  id="settings-public-embed"
                  type="button"
                  aria-label="Public Embed"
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

            <div className="flex items-center justify-between">
              <div>
                <label htmlFor="settings-keep-records" className="eyebrow block" style={{ fontSize: '11px', color: 'var(--color-text)' }}>Keep Records</label>
                <p style={{ fontSize: '12px', color: 'var(--color-text-3)' }}>Retain anonymized grade records if a student deletes their account.</p>
              </div>
              {isHost ? (
                <button
                  id="settings-keep-records"
                  type="button"
                  aria-label="Keep Records"
                  onClick={() => setKeepRecords(!keepRecords)}
                  className="w-10 h-5 rounded-full relative cursor-pointer transition-colors"
                  style={{ background: keepRecords ? 'var(--color-accent)' : 'var(--color-surface)', border: `1px solid ${keepRecords ? 'var(--color-accent-border)' : 'var(--color-border)'}` }}
                >
                  <div className="absolute top-[2px] left-[2px] w-3.5 h-3.5 rounded-full bg-white transition-transform" style={{ transform: `translateX(${keepRecords ? '18px' : '0'})` }} />
                </button>
              ) : (
                <div className="text-xs" style={{ color: 'var(--color-text-3)' }}>{keepRecords ? 'Enabled' : 'Disabled'}</div>
              )}
            </div>

            {publicEmbedEnabled && (
              <div className="p-3 rounded-md space-y-2" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                <div className="flex justify-between items-center">
                  <span style={{ fontSize: '11px', color: 'var(--color-text-3)' }}>Embed Snippet</span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(`${window.location.origin}/embed/${roomId}`)
                      addToast('Embed URL copied', 'success')
                    }}
                    className="text-[10px] cursor-pointer hover:underline flex items-center gap-1 bg-transparent border-none"
                    style={{ color: 'var(--color-accent)' }}
                  >
                    <Copy size={10} /> Copy URL
                  </button>
                </div>
                <div className="font-mono text-[10px] truncate" style={{ color: 'var(--color-text-4)' }}>
                  {`<iframe src="${window.location.origin}/embed/${roomId}" width="100%" height="600px" style="border:none;"></iframe>`}
                </div>
              </div>
            )}
          </div>

          {isHost && (
            <div className="pt-3" style={{ borderTop: '1px solid var(--color-border)' }}>
              <button
                onClick={handleDeleteRoom}
                className="w-full py-2 rounded-md flex items-center justify-center gap-2 cursor-pointer transition-colors"
                style={{ background: 'var(--color-error-muted)', border: '1px solid var(--color-error-border)', color: 'var(--color-error)', fontSize: '12px', fontWeight: 500 }}
              >
                <Trash2 size={13} /> Delete Room Permanently
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

import { useRoom } from '../context/RoomContext'
import { X, File, Menu } from 'lucide-react'

export default function TabBar({ onToggleSidebar }) {
  const { openTabs, activeFileId, files, openTab, closeTab } = useRoom()

  return (
    <div
      className="flex items-center overflow-x-auto"
      style={{
        background: 'var(--color-bg)',
        borderBottom: '1px solid var(--color-border)',
        minHeight: 34,
        fontFamily: 'var(--font-ui)',
      }}
    >
      <button 
        className="md:hidden p-2 ml-1 cursor-pointer shrink-0" 
        style={{ color: 'var(--color-text-3)', background: 'none', border: 'none' }}
        onClick={onToggleSidebar}
        aria-label="Toggle sidebar"
      >
        <Menu size={15} />
      </button>

      {openTabs.length === 0 && (
        <div style={{ fontSize: '12px', color: 'var(--color-text-3)', padding: '0 12px' }}>No open files</div>
      )}

      {openTabs.map(tabId => {
        const file = files.find(f => f.id === tabId)
        if (!file) return null
        const isActive = tabId === activeFileId

        return (
          <div
            key={tabId}
            className="flex items-center gap-2 px-3 py-1.5 cursor-pointer group relative shrink-0"
            style={{
              background: isActive ? 'var(--color-surface)' : 'transparent',
              color: isActive ? 'var(--color-text)' : 'var(--color-text-3)',
              fontSize: '12px',
              borderRight: '1px solid var(--color-border)',
              maxWidth: 170,
            }}
            onClick={() => openTab(tabId)}
            onMouseEnter={(e) => {
              if (!isActive) e.currentTarget.style.background = 'var(--color-surface)'
            }}
            onMouseLeave={(e) => {
              if (!isActive) e.currentTarget.style.background = 'transparent'
            }}
          >
            {/* Active indicator — flush top line in accent */}
            {isActive && (
              <div className="absolute top-0 left-0 right-0 h-px" style={{ background: 'var(--color-accent)' }} />
            )}

            <File size={12} style={{ color: isActive ? 'var(--color-accent)' : 'var(--color-text-3)', flexShrink: 0 }} />
            <span className="truncate font-medium">{file.name}</span>

            <button
              onClick={(e) => {
                e.stopPropagation()
                closeTab(tabId)
              }}
              className="p-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer ml-auto"
              style={{ color: 'var(--color-text-3)', background: 'none', border: 'none' }}
              aria-label={`Close ${file.name}`}
            >
              <X size={11} />
            </button>
          </div>
        )
      })}
    </div>
  )
}

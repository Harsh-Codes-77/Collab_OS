import { useRoom } from '../context/RoomContext'
import { X, File, Menu } from 'lucide-react'

export default function TabBar({ onToggleSidebar }) {
  const { openTabs, activeFileId, files, openTab, closeTab } = useRoom()

  return (
    <div
      className="flex items-center overflow-x-auto"
      style={{
        background: 'var(--color-base)',
        borderBottom: '1px solid var(--color-border)',
        minHeight: 38,
        fontFamily: 'var(--font-ui)',
      }}
    >
      <button 
        className="md:hidden p-2 ml-1 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] transition-colors cursor-pointer shrink-0" 
        onClick={onToggleSidebar}
        aria-label="Toggle sidebar"
      >
        <Menu size={16} />
      </button>

      {openTabs.length === 0 && (
        <div className="text-xs text-[var(--color-text-faint)] px-3">No open files</div>
      )}

      {openTabs.map(tabId => {
        const file = files.find(f => f.id === tabId)
        if (!file) return null
        const isActive = tabId === activeFileId

        return (
          <div
            key={tabId}
            className="flex items-center gap-2 px-3 py-2 cursor-pointer group relative shrink-0"
            style={{
              background: isActive ? 'var(--color-surface-raised)' : 'transparent',
              color: isActive ? 'var(--color-text-primary)' : 'var(--color-text-muted)',
              fontSize: 'var(--text-sm)',
              borderRight: '1px solid var(--color-border-subtle)',
              maxWidth: 180,
            }}
            onClick={() => openTab(tabId)}
            onMouseEnter={(e) => {
              if (!isActive) e.currentTarget.style.background = 'var(--color-surface)'
            }}
            onMouseLeave={(e) => {
              if (!isActive) e.currentTarget.style.background = 'transparent'
            }}
          >
            {/* Active indicator */}
            {isActive && (
              <div
                className="absolute top-0 left-0 right-0 h-px"
                style={{ background: 'var(--color-accent)' }}
              />
            )}

            <File size={13} style={{ color: isActive ? 'var(--color-accent)' : 'var(--color-text-faint)', flexShrink: 0 }} />
            <span className="truncate text-xs font-medium">{file.name}</span>

            <button
              onClick={(e) => {
                e.stopPropagation()
                closeTab(tabId)
              }}
              className="p-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer ml-auto"
              style={{ color: 'var(--color-text-faint)' }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = 'var(--color-text-primary)'
                e.currentTarget.style.background = 'var(--color-surface)'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = 'var(--color-text-faint)'
                e.currentTarget.style.background = 'transparent'
              }}
              aria-label={`Close ${file.name}`}
            >
              <X size={12} />
            </button>
          </div>
        )
      })}
    </div>
  )
}

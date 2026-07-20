import { useRoom } from '../context/RoomContext'
import { X, File, Menu, FileJson, FileCode, FileType, FileText, Image, FileBox } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import gsap from 'gsap'

// simple file icon helper
const getFileIcon = (filename) => {
  const ext = filename.split('.').pop().toLowerCase()
  switch (ext) {
    case 'json': return FileJson
    case 'js':
    case 'jsx':
    case 'ts':
    case 'tsx': return FileCode
    case 'css':
    case 'scss': return FileType
    case 'md':
    case 'txt': return FileText
    case 'png':
    case 'jpg':
    case 'svg': return Image
    default: return FileBox
  }
}

export default function TabBar({ onToggleSidebar }) {
  const { openTabs, activeFileId, files, openTab, closeTab } = useRoom()
  const indicatorRef = useRef(null)
  const tabsContainerRef = useRef(null)
  const tabRefs = useRef({})
  
  // Track local edits loosely for the unsaved dot (mocked as synced for now since Yjs handles it)
  const [unsyncedTabs, setUnsyncedTabs] = useState(new Set())

  useEffect(() => {
    if (!activeFileId || !tabRefs.current[activeFileId] || !indicatorRef.current) {
      if (indicatorRef.current) {
        gsap.to(indicatorRef.current, { opacity: 0, duration: 0.2 })
      }
      return
    }

    const activeTabEl = tabRefs.current[activeFileId]
    const containerEl = tabsContainerRef.current
    if (!activeTabEl || !containerEl) return

    const scrollLeft = containerEl.scrollLeft
    const offsetLeft = activeTabEl.offsetLeft - scrollLeft
    const width = activeTabEl.offsetWidth

    gsap.to(indicatorRef.current, {
      opacity: 1,
      x: offsetLeft,
      width: width,
      duration: 0.2,
      ease: 'power2.out',
      overwrite: 'auto'
    })
  }, [activeFileId, openTabs.length])

  return (
    <div
      ref={tabsContainerRef}
      className="flex items-center overflow-x-auto relative"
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

      {/* GSAP animated sliding indicator */}
      <div 
        ref={indicatorRef}
        className="absolute bottom-0 h-[2px] opacity-0 pointer-events-none z-10"
        style={{ background: 'var(--color-text-7)', left: 0 }}
      />

      {openTabs.length === 0 && (
        <div style={{ fontSize: '12px', color: 'var(--color-text-3)', padding: '0 12px' }}>No open files</div>
      )}

      {openTabs.map(tabId => {
        const file = files.find(f => f.id === tabId)
        if (!file) return null
        const isActive = tabId === activeFileId
        const Icon = getFileIcon(file.name)

        return (
          <div
            key={tabId}
            ref={(el) => tabRefs.current[tabId] = el}
            className="flex items-center gap-2 px-4 py-2 cursor-pointer group relative shrink-0 transition-colors duration-150"
            style={{
              background: isActive ? 'var(--color-surface)' : 'transparent',
              color: isActive ? 'var(--color-text)' : 'var(--color-text-4)',
              fontSize: '12px',
              borderRight: '1px solid var(--color-border)',
              maxWidth: 200,
            }}
            onClick={() => openTab(tabId)}
            onMouseEnter={(e) => {
              if (!isActive) e.currentTarget.style.color = 'var(--color-text)'
            }}
            onMouseLeave={(e) => {
              if (!isActive) e.currentTarget.style.color = 'var(--color-text-4)'
            }}
          >
            <Icon size={13} style={{ color: isActive ? 'var(--color-text-7)' : 'var(--color-text-5)', flexShrink: 0 }} />
            <span className="truncate font-medium">{file.name}</span>

            {/* Unsaved Dot */}
            <div 
              className="w-1.5 h-1.5 rounded-full ml-1"
              style={{ 
                background: 'var(--color-accent)', 
                opacity: unsyncedTabs.has(tabId) ? 1 : 0,
                transition: 'opacity 0.2s'
              }}
            />

            <button
              onClick={(e) => {
                e.stopPropagation()
                closeTab(tabId)
              }}
              className="p-1 rounded opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer ml-auto hover:bg-white/5"
              style={{ color: 'var(--color-text-4)', border: 'none' }}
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

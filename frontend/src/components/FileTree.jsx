import { useState, useRef, useEffect } from 'react'
import { useRoom } from '../context/RoomContext'
import {
  File, Folder, FolderOpen, Plus, ChevronRight, ChevronDown,
  Trash2, Pencil, FilePlus, FolderPlus, MoreHorizontal, X
} from 'lucide-react'

export default function FileTree() {
  const { files, createFile, createFolder, deleteFile, renameFile, openTab, activeFileId } = useRoom()
  const [expandedFolders, setExpandedFolders] = useState(new Set())
  const [creatingIn, setCreatingIn] = useState(null) // { parentId, type: 'file'|'folder' }
  const [renamingId, setRenamingId] = useState(null)
  const [contextMenu, setContextMenu] = useState(null)

  // Build tree structure from flat array
  const buildTree = (parentId = null) => {
    return files
      .filter(f => f.parentId === parentId)
      .sort((a, b) => {
        // Folders first, then alphabetical
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1
        return a.name.localeCompare(b.name)
      })
  }

  const toggleFolder = (folderId) => {
    setExpandedFolders(prev => {
      const next = new Set(prev)
      if (next.has(folderId)) next.delete(folderId)
      else next.add(folderId)
      return next
    })
  }

  const handleCreateSubmit = (name, parentId, type) => {
    if (!name.trim()) {
      setCreatingIn(null)
      return
    }
    if (type === 'file') {
      createFile(name.trim(), parentId)
    } else {
      createFolder(name.trim(), parentId)
    }
    setCreatingIn(null)
  }

  const handleRenameSubmit = (fileId, newName) => {
    if (newName.trim()) {
      renameFile(fileId, newName.trim())
    }
    setRenamingId(null)
  }

  const handleContextMenu = (e, file) => {
    e.preventDefault()
    e.stopPropagation()
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      file,
    })
  }

  // Close context menu on click outside
  useEffect(() => {
    if (!contextMenu) return
    const close = () => setContextMenu(null)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [contextMenu])

  return (
    <div className="space-y-1" style={{ fontFamily: 'var(--font-ui)' }}>
      {/* Header with create buttons */}
      <div className="flex items-center justify-between mb-2">
        <label className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--color-text-faint)' }}>
          Files
        </label>
        <div className="flex gap-1">
          <button
            onClick={() => setCreatingIn({ parentId: null, type: 'file' })}
            className="p-1 rounded-md transition-colors cursor-pointer"
            style={{ color: 'var(--color-text-faint)' }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = 'var(--color-text-secondary)'
              e.currentTarget.style.background = 'var(--color-surface-raised)'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = 'var(--color-text-faint)'
              e.currentTarget.style.background = 'transparent'
            }}
            aria-label="New file"
            title="New file"
          >
            <FilePlus size={14} />
          </button>
          <button
            onClick={() => setCreatingIn({ parentId: null, type: 'folder' })}
            className="p-1 rounded-md transition-colors cursor-pointer"
            style={{ color: 'var(--color-text-faint)' }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = 'var(--color-text-secondary)'
              e.currentTarget.style.background = 'var(--color-surface-raised)'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = 'var(--color-text-faint)'
              e.currentTarget.style.background = 'transparent'
            }}
            aria-label="New folder"
            title="New folder"
          >
            <FolderPlus size={14} />
          </button>
        </div>
      </div>

      {/* Tree */}
      <TreeLevel
        items={buildTree(null)}
        buildTree={buildTree}
        depth={0}
        expandedFolders={expandedFolders}
        toggleFolder={toggleFolder}
        activeFileId={activeFileId}
        openTab={openTab}
        creatingIn={creatingIn}
        setCreatingIn={setCreatingIn}
        onCreateSubmit={handleCreateSubmit}
        renamingId={renamingId}
        setRenamingId={setRenamingId}
        onRenameSubmit={handleRenameSubmit}
        onContextMenu={handleContextMenu}
        deleteFile={deleteFile}
      />

      {/* Root-level inline create */}
      {creatingIn && creatingIn.parentId === null && (
        <InlineInput
          type={creatingIn.type}
          depth={0}
          onSubmit={(name) => handleCreateSubmit(name, null, creatingIn.type)}
          onCancel={() => setCreatingIn(null)}
        />
      )}

      {/* Context Menu */}
      {contextMenu && (
        <ContextMenuOverlay
          {...contextMenu}
          onRename={() => { setRenamingId(contextMenu.file.id); setContextMenu(null) }}
          onDelete={() => { deleteFile(contextMenu.file.id); setContextMenu(null) }}
          onNewFile={() => {
            setCreatingIn({ parentId: contextMenu.file.type === 'folder' ? contextMenu.file.id : contextMenu.file.parentId, type: 'file' })
            setContextMenu(null)
          }}
          onNewFolder={() => {
            setCreatingIn({ parentId: contextMenu.file.type === 'folder' ? contextMenu.file.id : contextMenu.file.parentId, type: 'folder' })
            setContextMenu(null)
          }}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  )
}

function TreeLevel({
  items, buildTree, depth, expandedFolders, toggleFolder,
  activeFileId, openTab, creatingIn, setCreatingIn,
  onCreateSubmit, renamingId, setRenamingId, onRenameSubmit,
  onContextMenu, deleteFile
}) {
  return (
    <div>
      {items.map(item => (
        <div key={item.id}>
          <TreeItem
            item={item}
            depth={depth}
            isExpanded={expandedFolders.has(item.id)}
            toggleFolder={toggleFolder}
            isActive={activeFileId === item.id}
            openTab={openTab}
            isRenaming={renamingId === item.id}
            setRenamingId={setRenamingId}
            onRenameSubmit={onRenameSubmit}
            onContextMenu={onContextMenu}
            deleteFile={deleteFile}
            setCreatingIn={setCreatingIn}
          />

          {/* Children of expanded folder */}
          {item.type === 'folder' && expandedFolders.has(item.id) && (
            <>
              <TreeLevel
                items={buildTree(item.id)}
                buildTree={buildTree}
                depth={depth + 1}
                expandedFolders={expandedFolders}
                toggleFolder={toggleFolder}
                activeFileId={activeFileId}
                openTab={openTab}
                creatingIn={creatingIn}
                setCreatingIn={setCreatingIn}
                onCreateSubmit={onCreateSubmit}
                renamingId={renamingId}
                setRenamingId={setRenamingId}
                onRenameSubmit={onRenameSubmit}
                onContextMenu={onContextMenu}
                deleteFile={deleteFile}
              />
              {creatingIn && creatingIn.parentId === item.id && (
                <InlineInput
                  type={creatingIn.type}
                  depth={depth + 1}
                  onSubmit={(name) => onCreateSubmit(name, item.id, creatingIn.type)}
                  onCancel={() => setCreatingIn(null)}
                />
              )}
            </>
          )}
        </div>
      ))}
    </div>
  )
}

function TreeItem({
  item, depth, isExpanded, toggleFolder, isActive, openTab,
  isRenaming, setRenamingId, onRenameSubmit, onContextMenu, deleteFile, setCreatingIn
}) {
  const isFolder = item.type === 'folder'

  const handleClick = () => {
    if (isFolder) {
      toggleFolder(item.id)
    } else {
      openTab(item.id)
    }
  }

  const FileIcon = isFolder
    ? (isExpanded ? FolderOpen : Folder)
    : File

  const iconColor = isFolder ? 'var(--color-accent)' : 'var(--color-text-muted)'

  return (
    <div
      className="flex items-center gap-1.5 py-1 px-1 rounded-md cursor-pointer group transition-colors"
      style={{
        paddingLeft: `${depth * 16 + 4}px`,
        background: isActive ? 'var(--color-accent-muted)' : 'transparent',
        color: isActive ? 'var(--color-accent)' : 'var(--color-text-secondary)',
      }}
      onClick={handleClick}
      onContextMenu={(e) => onContextMenu(e, item)}
      onMouseEnter={(e) => {
        if (!isActive) e.currentTarget.style.background = 'var(--color-surface-raised)'
      }}
      onMouseLeave={(e) => {
        if (!isActive) e.currentTarget.style.background = 'transparent'
      }}
    >
      {isFolder && (
        <span style={{ color: 'var(--color-text-faint)', width: 14, flexShrink: 0 }}>
          {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </span>
      )}
      {!isFolder && <span style={{ width: 14, flexShrink: 0 }} />}

      <FileIcon size={14} style={{ color: iconColor, flexShrink: 0 }} />

      {isRenaming ? (
        <RenameInput
          defaultValue={item.name}
          onSubmit={(name) => onRenameSubmit(item.id, name)}
          onCancel={() => setRenamingId(null)}
        />
      ) : (
        <span className="truncate text-xs font-medium" style={{ fontSize: 'var(--text-sm)' }}>
          {item.name}
        </span>
      )}

      {/* Hover actions */}
      <div className="ml-auto opacity-0 group-hover:opacity-100 flex gap-0.5 transition-opacity">
        {isFolder && (
          <button
            onClick={(e) => {
              e.stopPropagation()
              setCreatingIn({ parentId: item.id, type: 'file' })
            }}
            className="p-0.5 rounded cursor-pointer"
            style={{ color: 'var(--color-text-faint)' }}
            aria-label="New file in folder"
          >
            <Plus size={12} />
          </button>
        )}
        <button
          onClick={(e) => {
            e.stopPropagation()
            setRenamingId(item.id)
          }}
          className="p-0.5 rounded cursor-pointer"
          style={{ color: 'var(--color-text-faint)' }}
          aria-label="Rename"
        >
          <Pencil size={12} />
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation()
            deleteFile(item.id)
          }}
          className="p-0.5 rounded cursor-pointer"
          style={{ color: 'var(--color-text-faint)' }}
          aria-label="Delete"
        >
          <Trash2 size={12} />
        </button>
      </div>
    </div>
  )
}

function InlineInput({ type, depth, onSubmit, onCancel }) {
  const inputRef = useRef(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      onSubmit(e.target.value)
    } else if (e.key === 'Escape') {
      onCancel()
    }
  }

  const Icon = type === 'folder' ? Folder : File

  return (
    <div
      className="flex items-center gap-1.5 py-1 px-1"
      style={{ paddingLeft: `${depth * 16 + 18}px` }}
    >
      <Icon size={14} style={{ color: type === 'folder' ? 'var(--color-accent)' : 'var(--color-text-muted)', flexShrink: 0 }} />
      <input
        ref={inputRef}
        type="text"
        className="flex-1 bg-transparent outline-none text-sm"
        style={{
          color: 'var(--color-text-primary)',
          borderBottom: '1px solid var(--color-accent)',
          fontSize: 'var(--text-sm)',
          fontFamily: 'var(--font-ui)',
          padding: '1px 0',
        }}
        placeholder={type === 'folder' ? 'folder name' : 'filename.ext'}
        onKeyDown={handleKeyDown}
        onBlur={(e) => onSubmit(e.target.value)}
      />
    </div>
  )
}

function RenameInput({ defaultValue, onSubmit, onCancel }) {
  const inputRef = useRef(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const handleKeyDown = (e) => {
    e.stopPropagation()
    if (e.key === 'Enter') {
      onSubmit(e.target.value)
    } else if (e.key === 'Escape') {
      onCancel()
    }
  }

  return (
    <input
      ref={inputRef}
      type="text"
      defaultValue={defaultValue}
      className="flex-1 bg-transparent outline-none"
      style={{
        color: 'var(--color-text-primary)',
        borderBottom: '1px solid var(--color-accent)',
        fontSize: 'var(--text-sm)',
        fontFamily: 'var(--font-ui)',
        padding: '1px 0',
      }}
      onKeyDown={handleKeyDown}
      onBlur={(e) => onSubmit(e.target.value)}
      onClick={(e) => e.stopPropagation()}
    />
  )
}

function ContextMenuOverlay({ x, y, file, onRename, onDelete, onNewFile, onNewFolder, onClose }) {
  return (
    <div
      className="fixed inset-0"
      style={{ zIndex: 50 }}
      onClick={onClose}
    >
      <div
        className="absolute rounded-lg py-1 shadow-xl"
        style={{
          left: x,
          top: y,
          background: 'var(--color-surface-raised)',
          border: '1px solid var(--color-border)',
          minWidth: 160,
          fontFamily: 'var(--font-ui)',
          fontSize: 'var(--text-sm)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <button onClick={onNewFile} className="w-full text-left px-3 py-2 flex items-center gap-2 transition-colors cursor-pointer"
          style={{ color: 'var(--color-text-secondary)' }}
          onMouseEnter={(e) => e.currentTarget.style.background = 'var(--color-surface)'}
          onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
        >
          <FilePlus size={14} /> New File
        </button>
        <button onClick={onNewFolder} className="w-full text-left px-3 py-2 flex items-center gap-2 transition-colors cursor-pointer"
          style={{ color: 'var(--color-text-secondary)' }}
          onMouseEnter={(e) => e.currentTarget.style.background = 'var(--color-surface)'}
          onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
        >
          <FolderPlus size={14} /> New Folder
        </button>
        <div className="h-px my-1" style={{ background: 'var(--color-border)' }} />
        <button onClick={onRename} className="w-full text-left px-3 py-2 flex items-center gap-2 transition-colors cursor-pointer"
          style={{ color: 'var(--color-text-secondary)' }}
          onMouseEnter={(e) => e.currentTarget.style.background = 'var(--color-surface)'}
          onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
        >
          <Pencil size={14} /> Rename
        </button>
        <button onClick={onDelete} className="w-full text-left px-3 py-2 flex items-center gap-2 transition-colors cursor-pointer"
          style={{ color: 'var(--color-error)' }}
          onMouseEnter={(e) => e.currentTarget.style.background = 'var(--color-error-muted)'}
          onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
        >
          <Trash2 size={14} /> Delete
        </button>
      </div>
    </div>
  )
}

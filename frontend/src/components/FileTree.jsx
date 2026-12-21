import { useState, useRef, useEffect } from 'react'
import { useRoom } from '../context/RoomContext'
import {
  File, Folder, FolderOpen, Plus, ChevronRight, ChevronDown,
  Trash2, Pencil, FilePlus, FolderPlus, Upload
} from 'lucide-react'

export default function FileTree() {
  const {
    files, createFile, createFolder, deleteFile, renameFile, openTab, activeFileId, isReadOnly,
    isHost, roomMode, excludedCodeFiles = [], setKbFileExcluded,
  } = useRoom()
  const canConfigureKbFiles = isHost && !['exam', 'interview'].includes(roomMode)
  const [expandedFolders, setExpandedFolders] = useState(new Set())
  const [creatingIn, setCreatingIn] = useState(null)
  const [renamingId, setRenamingId] = useState(null)
  const [contextMenu, setContextMenu] = useState(null)
  const uploadInputRef = useRef(null)

  const handleUploadWorkspaceFiles = async (fileList) => {
    if (isReadOnly || !fileList?.length) return
    for (const file of Array.from(fileList)) {
      if (file.size > 512 * 1024) continue
      const text = await file.text()
      createFile(file.name, null, text)
    }
    if (uploadInputRef.current) uploadInputRef.current.value = ''
  }

  const fileCount = files.filter(f => f.type === 'file').length

  const buildTree = (parentId = null) => {
    return files
      .filter(f => f.parentId === parentId)
      .sort((a, b) => {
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

  const startCreatingIn = (parentId, type) => {
    if (isReadOnly) return
    if (parentId) {
      setExpandedFolders(prev => new Set(prev).add(parentId))
    }
    setCreatingIn({ parentId, type })
  }

  const handleCreateSubmit = (name, parentId, type) => {
    if (!name.trim()) { setCreatingIn(null); return }
    if (type === 'file') createFile(name.trim(), parentId)
    else {
      const id = createFolder(name.trim(), parentId)
      if (id) setExpandedFolders(prev => new Set(prev).add(id))
    }
    setCreatingIn(null)
  }

  const handleRenameSubmit = (fileId, newName) => {
    if (newName.trim()) renameFile(fileId, newName.trim())
    setRenamingId(null)
  }

  const handleContextMenu = (e, file) => {
    if (isReadOnly) return
    e.preventDefault()
    e.stopPropagation()
    const x = Math.min(e.clientX, window.innerWidth - 170)
    const y = Math.min(e.clientY, window.innerHeight - 170)
    setContextMenu({ x, y, file })
  }

  useEffect(() => {
    if (!contextMenu) return
    const close = () => setContextMenu(null)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [contextMenu])

  return (
    <div className="space-y-1" style={{ fontFamily: 'var(--font-ui)' }}>
      <div className="flex items-center gap-2 mb-1.5">
        <span className="eyebrow" style={{ fontSize: '10px' }}>Files</span>
        <span className="pill" style={{ fontSize: '9px', padding: '1px 5px' }}>{fileCount}</span>
        <div className="flex-1 h-px" style={{ background: 'var(--color-border)' }} />
        {!isReadOnly && (
          <div className="flex gap-0.5">
            <input
              ref={uploadInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => handleUploadWorkspaceFiles(e.target.files)}
            />
            <button
              onClick={() => uploadInputRef.current?.click()}
              className="p-1 rounded cursor-pointer"
              style={{ color: 'var(--color-text-3)', background: 'none', border: 'none' }}
              onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--color-text-4)'; e.currentTarget.style.background = 'var(--color-surface)' }}
              onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--color-text-3)'; e.currentTarget.style.background = 'transparent' }}
              aria-label="Upload code files" title="Upload code files"
            >
              <Upload size={12} />
            </button>
            <button
              onClick={() => startCreatingIn(null, 'file')}
              className="p-1 rounded cursor-pointer"
              style={{ color: 'var(--color-text-3)', background: 'none', border: 'none' }}
              onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--color-text-4)'; e.currentTarget.style.background = 'var(--color-surface)' }}
              onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--color-text-3)'; e.currentTarget.style.background = 'transparent' }}
              aria-label="New file" title="New file"
            >
              <FilePlus size={13} />
            </button>
            <button
              onClick={() => startCreatingIn(null, 'folder')}
              className="p-1 rounded cursor-pointer"
              style={{ color: 'var(--color-text-3)', background: 'none', border: 'none' }}
              onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--color-text-4)'; e.currentTarget.style.background = 'var(--color-surface)' }}
              onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--color-text-3)'; e.currentTarget.style.background = 'transparent' }}
              aria-label="New folder" title="New folder"
            >
              <FolderPlus size={13} />
            </button>
          </div>
        )}
      </div>

      <TreeLevel
        items={buildTree(null)}
        buildTree={buildTree}
        depth={0}
        expandedFolders={expandedFolders}
        toggleFolder={toggleFolder}
        activeFileId={activeFileId}
        openTab={openTab}
        creatingIn={creatingIn}
        startCreatingIn={startCreatingIn}
        setCreatingIn={setCreatingIn}
        onCreateSubmit={handleCreateSubmit}
        renamingId={renamingId}
        setRenamingId={setRenamingId}
        onRenameSubmit={handleRenameSubmit}
        onContextMenu={handleContextMenu}
        deleteFile={deleteFile}
        isReadOnly={isReadOnly}
        excludedCodeFiles={excludedCodeFiles}
      />

      {creatingIn && creatingIn.parentId === null && (
        <InlineInput
          type={creatingIn.type}
          depth={0}
          onSubmit={(name) => handleCreateSubmit(name, null, creatingIn.type)}
          onCancel={() => setCreatingIn(null)}
        />
      )}

      {contextMenu && !isReadOnly && (
        <ContextMenuOverlay
          {...contextMenu}
          canConfigureKb={canConfigureKbFiles && contextMenu.file?.type === 'file'}
          isExcluded={excludedCodeFiles.includes(contextMenu.file?.id)}
          onToggleExclude={() => {
            const fid = contextMenu.file.id
            setKbFileExcluded(fid, !excludedCodeFiles.includes(fid))
            setContextMenu(null)
          }}
          onRename={() => { setRenamingId(contextMenu.file.id); setContextMenu(null) }}
          onDelete={() => { deleteFile(contextMenu.file.id); setContextMenu(null) }}
          onNewFile={() => {
            const parentId = contextMenu.file.type === 'folder' ? contextMenu.file.id : contextMenu.file.parentId
            startCreatingIn(parentId, 'file')
            setContextMenu(null)
          }}
          onNewFolder={() => {
            const parentId = contextMenu.file.type === 'folder' ? contextMenu.file.id : contextMenu.file.parentId
            startCreatingIn(parentId, 'folder')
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
  activeFileId, openTab, creatingIn, startCreatingIn, setCreatingIn,
  onCreateSubmit, renamingId, setRenamingId, onRenameSubmit,
  onContextMenu, deleteFile, isReadOnly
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
            startCreatingIn={startCreatingIn}
            isReadOnly={isReadOnly}
          />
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
                startCreatingIn={startCreatingIn}
                setCreatingIn={setCreatingIn}
                onCreateSubmit={onCreateSubmit}
                renamingId={renamingId}
                setRenamingId={setRenamingId}
                onRenameSubmit={onRenameSubmit}
                onContextMenu={onContextMenu}
                deleteFile={deleteFile}
                isReadOnly={isReadOnly}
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
  isRenaming, setRenamingId, onRenameSubmit, onContextMenu, deleteFile, startCreatingIn, isReadOnly
}) {
  const isFolder = item.type === 'folder'

  const handleClick = () => {
    if (isFolder) toggleFolder(item.id)
    else openTab(item.id)
  }

  const FileIcon = isFolder ? (isExpanded ? FolderOpen : Folder) : File
  const iconColor = isFolder ? 'var(--color-accent)' : 'var(--color-text-3)'

  return (
    <div
      className="flex items-center gap-1.5 py-1 px-1 rounded cursor-pointer group transition-colors"
      style={{
        paddingLeft: `${depth * 14 + 4}px`,
        background: isActive ? 'var(--color-accent-muted)' : 'transparent',
        color: isActive ? 'var(--color-accent)' : 'var(--color-text-4)',
      }}
      onClick={handleClick}
      onContextMenu={(e) => onContextMenu(e, item)}
      onMouseEnter={(e) => { if (!isActive) e.currentTarget.style.background = 'var(--color-surface)' }}
      onMouseLeave={(e) => { if (!isActive) e.currentTarget.style.background = 'transparent' }}
    >
      {isFolder && (
        <span style={{ color: 'var(--color-text-3)', width: 12, flexShrink: 0 }}>
          {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        </span>
      )}
      {!isFolder && <span style={{ width: 12, flexShrink: 0 }} />}

      <FileIcon size={13} style={{ color: iconColor, flexShrink: 0 }} />

      {isRenaming ? (
        <RenameInput
          defaultValue={item.name}
          onSubmit={(name) => onRenameSubmit(item.id, name)}
          onCancel={() => setRenamingId(null)}
        />
      ) : (
        <span className="truncate" style={{ fontSize: '12px', fontWeight: 500 }}>
          {item.name}
        </span>
      )}

      {!isReadOnly && (
        <div className="ml-auto opacity-0 group-hover:opacity-100 flex gap-0.5 transition-opacity">
          {isFolder && (
            <button
              onClick={(e) => { e.stopPropagation(); startCreatingIn(item.id, 'file') }}
              className="p-0.5 rounded cursor-pointer"
              style={{ color: 'var(--color-text-3)', background: 'none', border: 'none' }}
              aria-label="New file in folder"
            >
              <Plus size={11} />
            </button>
          )}
          <button
            onClick={(e) => { e.stopPropagation(); setRenamingId(item.id) }}
            className="p-0.5 rounded cursor-pointer"
            style={{ color: 'var(--color-text-3)', background: 'none', border: 'none' }}
            aria-label="Rename"
          >
            <Pencil size={11} />
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); deleteFile(item.id) }}
            className="p-0.5 rounded cursor-pointer"
            style={{ color: 'var(--color-text-3)', background: 'none', border: 'none' }}
            aria-label="Delete"
          >
            <Trash2 size={11} />
          </button>
        </div>
      )}
    </div>
  )
}

function InlineInput({ type, depth, onSubmit, onCancel }) {
  const inputRef = useRef(null)
  const doneRef = useRef(false)
  useEffect(() => { inputRef.current?.focus() }, [])

  const finish = (val, cancel = false) => {
    if (doneRef.current) return
    doneRef.current = true
    if (cancel) onCancel()
    else onSubmit(val)
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(e.target.value) }
    else if (e.key === 'Escape') { e.preventDefault(); finish('', true) }
  }

  const Icon = type === 'folder' ? Folder : File

  return (
    <div className="flex items-center gap-1.5 py-1 px-1" style={{ paddingLeft: `${depth * 14 + 16}px` }}>
      <Icon size={13} style={{ color: type === 'folder' ? 'var(--color-accent)' : 'var(--color-text-3)', flexShrink: 0 }} />
      <input
        ref={inputRef}
        type="text"
        className="flex-1 bg-transparent outline-none"
        style={{
          color: 'var(--color-text)',
          borderBottom: '1px solid var(--color-accent)',
          fontSize: '12px',
          fontFamily: 'var(--font-ui)',
          padding: '1px 0',
        }}
        placeholder={type === 'folder' ? 'folder name' : 'filename.ext'}
        onKeyDown={handleKeyDown}
        onBlur={(e) => finish(e.target.value)}
      />
    </div>
  )
}

function RenameInput({ defaultValue, onSubmit, onCancel }) {
  const inputRef = useRef(null)
  const doneRef = useRef(false)
  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select() }, [])

  const finish = (val, cancel = false) => {
    if (doneRef.current) return
    doneRef.current = true
    if (cancel) onCancel()
    else onSubmit(val)
  }

  const handleKeyDown = (e) => {
    e.stopPropagation()
    if (e.key === 'Enter') { e.preventDefault(); finish(e.target.value) }
    else if (e.key === 'Escape') { e.preventDefault(); finish('', true) }
  }

  return (
    <input
      ref={inputRef}
      type="text"
      defaultValue={defaultValue}
      className="flex-1 bg-transparent outline-none"
      style={{
        color: 'var(--color-text)',
        borderBottom: '1px solid var(--color-accent)',
        fontSize: '12px',
        fontFamily: 'var(--font-ui)',
        padding: '1px 0',
      }}
      onKeyDown={handleKeyDown}
      onBlur={(e) => finish(e.target.value)}
      onClick={(e) => e.stopPropagation()}
    />
  )
}

function ContextMenuOverlay({ x, y, canConfigureKb, isExcluded, onToggleExclude, onRename, onDelete, onNewFile, onNewFolder, onClose }) {
  return (
    <div className="fixed inset-0" style={{ zIndex: 50 }} onClick={onClose}>
      <div
        className="absolute rounded-md py-1"
        style={{
          left: x,
          top: y,
          background: 'var(--color-surface)',
          border: '1px solid var(--color-border)',
          minWidth: 150,
          fontFamily: 'var(--font-ui)',
          fontSize: '12px',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <button onClick={onNewFile} className="w-full text-left px-3 py-1.5 flex items-center gap-2 cursor-pointer"
          style={{ color: 'var(--color-text-4)', background: 'none', border: 'none' }}
          onMouseEnter={(e) => e.currentTarget.style.background = 'var(--color-surface-raised)'}
          onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
        >
          <FilePlus size={13} /> New File
        </button>
        <button onClick={onNewFolder} className="w-full text-left px-3 py-1.5 flex items-center gap-2 cursor-pointer"
          style={{ color: 'var(--color-text-4)', background: 'none', border: 'none' }}
          onMouseEnter={(e) => e.currentTarget.style.background = 'var(--color-surface-raised)'}
          onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
        >
          <FolderPlus size={13} /> New Folder
        </button>
        <div className="h-px my-0.5" style={{ background: 'var(--color-border)' }} />
        <button onClick={onRename} className="w-full text-left px-3 py-1.5 flex items-center gap-2 cursor-pointer"
          style={{ color: 'var(--color-text-4)', background: 'none', border: 'none' }}
          onMouseEnter={(e) => e.currentTarget.style.background = 'var(--color-surface-raised)'}
          onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
        >
          <Pencil size={13} /> Rename
        </button>
        {canConfigureKb && (
          <button onClick={onToggleExclude} className="w-full text-left px-3 py-1.5 flex items-center gap-2 cursor-pointer"
            style={{ color: 'var(--color-text-4)', background: 'none', border: 'none' }}
            onMouseEnter={(e) => e.currentTarget.style.background = 'var(--color-surface-raised)'}
            onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
          >
            <span>{isExcluded ? 'Allow in Class Memory' : 'Do not index'}</span>
          </button>
        )}
        <button onClick={onDelete} className="w-full text-left px-3 py-1.5 flex items-center gap-2 cursor-pointer"
          style={{ color: 'var(--color-error)', background: 'none', border: 'none' }}
          onMouseEnter={(e) => e.currentTarget.style.background = 'var(--color-error-muted)'}
          onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
        >
          <Trash2 size={13} /> Delete
        </button>
      </div>
    </div>
  )
}

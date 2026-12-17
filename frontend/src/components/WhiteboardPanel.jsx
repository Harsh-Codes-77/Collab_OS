import { useEffect, useRef, useState, useCallback } from 'react'
import { useRoom } from '../context/RoomContext'
import { X, PenTool, Square, ArrowRight, Undo2, Trash2, Download } from 'lucide-react'

const COLORS = ['#82aaff', '#22c55e', '#f97316', '#e5484d', '#f4f5f7', '#a78bfa']

export default function WhiteboardPanel({ isOpen, onClose }) {
  const { yWhiteboard, isReadOnly, roomId } = useRoom()
  const canvasRef = useRef(null)
  const [tool, setTool] = useState('pen') // 'pen' | 'rect' | 'arrow'
  const [color, setColor] = useState('#82aaff')
  const [strokes, setStrokes] = useState([])
  const drawingRef = useRef(null)

  useEffect(() => {
    if (!yWhiteboard) return
    const sync = () => setStrokes(yWhiteboard.toArray())
    sync()
    yWhiteboard.observe(sync)
    return () => yWhiteboard.unobserve(sync)
  }, [yWhiteboard])

  const redraw = useCallback((previewItem = null) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, canvas.width, canvas.height)

    // Subtle dot grid
    ctx.fillStyle = 'rgba(255,255,255,0.06)'
    for (let x = 16; x < canvas.width; x += 24) {
      for (let y = 16; y < canvas.height; y += 24) {
        ctx.fillRect(x, y, 1.5, 1.5)
      }
    }

    const all = previewItem ? [...strokes, previewItem] : strokes
    all.forEach(item => {
      ctx.strokeStyle = item.color || '#82aaff'
      ctx.fillStyle = item.color || '#82aaff'
      ctx.lineWidth = 2
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'

      if (item.tool === 'pen' && item.points?.length > 1) {
        ctx.beginPath()
        ctx.moveTo(item.points[0].x, item.points[0].y)
        for (let i = 1; i < item.points.length; i++) {
          ctx.lineTo(item.points[i].x, item.points[i].y)
        }
        ctx.stroke()
      } else if (item.tool === 'rect') {
        ctx.strokeRect(item.x, item.y, item.w, item.h)
      } else if (item.tool === 'arrow') {
        ctx.beginPath()
        ctx.moveTo(item.x1, item.y1)
        ctx.lineTo(item.x2, item.y2)
        ctx.stroke()
        const angle = Math.atan2(item.y2 - item.y1, item.x2 - item.x1)
        const head = 9
        ctx.beginPath()
        ctx.moveTo(item.x2, item.y2)
        ctx.lineTo(item.x2 - head * Math.cos(angle - Math.PI / 6), item.y2 - head * Math.sin(angle - Math.PI / 6))
        ctx.lineTo(item.x2 - head * Math.cos(angle + Math.PI / 6), item.y2 - head * Math.sin(angle + Math.PI / 6))
        ctx.closePath()
        ctx.fill()
      }
    })
  }, [strokes])

  useEffect(() => {
    if (isOpen) redraw()
  }, [isOpen, strokes, redraw])

  const getCoords = (e) => {
    const rect = canvasRef.current.getBoundingClientRect()
    const scaleX = canvasRef.current.width / rect.width
    const scaleY = canvasRef.current.height / rect.height
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    }
  }

  const handlePointerDown = (e) => {
    if (isReadOnly) return
    const pt = getCoords(e)
    if (tool === 'pen') {
      drawingRef.current = { tool: 'pen', color, points: [pt] }
    } else if (tool === 'rect') {
      drawingRef.current = { tool: 'rect', color, x: pt.x, y: pt.y, w: 0, h: 0 }
    } else if (tool === 'arrow') {
      drawingRef.current = { tool: 'arrow', color, x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y }
    }
  }

  const handlePointerMove = (e) => {
    if (!drawingRef.current) return
    const pt = getCoords(e)
    const cur = drawingRef.current
    if (cur.tool === 'pen') {
      cur.points.push(pt)
    } else if (cur.tool === 'rect') {
      cur.w = pt.x - cur.x
      cur.h = pt.y - cur.y
    } else if (cur.tool === 'arrow') {
      cur.x2 = pt.x
      cur.y2 = pt.y
    }
    redraw(cur)
  }

  const handlePointerUp = () => {
    if (!drawingRef.current || !yWhiteboard) return
    const finished = drawingRef.current
    drawingRef.current = null
    yWhiteboard.push([finished])
  }

  const handleUndo = () => {
    if (isReadOnly || !yWhiteboard || yWhiteboard.length === 0) return
    yWhiteboard.delete(yWhiteboard.length - 1, 1)
  }

  const handleClear = () => {
    if (isReadOnly || !yWhiteboard || yWhiteboard.length === 0) return
    yWhiteboard.delete(0, yWhiteboard.length)
  }

  const handleExportPng = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const link = document.createElement('a')
    link.download = `whiteboard-${roomId}.png`
    link.href = canvas.toDataURL('image/png')
    link.click()
  }

  if (!isOpen) return null

  return (
    <div className="absolute inset-y-0 right-0 z-40 md:relative md:inset-auto h-full w-full md:w-80 lg:w-[380px] flex flex-col shrink-0" style={{ background: 'var(--color-bg)', borderLeft: '1px solid var(--color-border)', fontFamily: 'var(--font-ui)' }}>
      <div className="flex items-center justify-between px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2">
          <PenTool size={13} style={{ color: 'var(--color-accent)' }} />
          <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text)' }}>Whiteboard</span>
          <span className="pill" style={{ fontSize: '9px' }}>Synced</span>
        </div>
        <button onClick={onClose} className="p-1 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }} aria-label="Close whiteboard">
          <X size={14} />
        </button>
      </div>

      {/* Toolbar */}
      <div className="flex items-center gap-1.5 px-2.5 py-2 flex-wrap shrink-0" style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}>
        {[
          { id: 'pen', icon: PenTool, title: 'Freehand' },
          { id: 'rect', icon: Square, title: 'Rectangle' },
          { id: 'arrow', icon: ArrowRight, title: 'Arrow' },
        ].map(t => (
          <button
            key={t.id}
            onClick={() => setTool(t.id)}
            title={t.title}
            className="p-1.5 rounded cursor-pointer"
            style={{
              background: tool === t.id ? 'var(--color-accent-muted)' : 'transparent',
              border: `1px solid ${tool === t.id ? 'var(--color-accent-border)' : 'var(--color-border)'}`,
              color: tool === t.id ? 'var(--color-accent)' : 'var(--color-text-3)',
            }}
          >
            <t.icon size={12} />
          </button>
        ))}

        <div className="w-px h-4 mx-0.5" style={{ background: 'var(--color-border)' }} />

        {COLORS.map(c => (
          <button
            key={c}
            onClick={() => setColor(c)}
            className="w-4 h-4 rounded-full cursor-pointer border-none"
            style={{ background: c, outline: color === c ? '2px solid #fff' : 'none', outlineOffset: 1 }}
            aria-label={`Color ${c}`}
          />
        ))}

        <div className="ml-auto flex items-center gap-1">
          <button onClick={handleUndo} disabled={isReadOnly} className="p-1.5 rounded cursor-pointer bg-transparent border-none disabled:opacity-30" style={{ color: 'var(--color-text-3)' }} title="Undo">
            <Undo2 size={12} />
          </button>
          <button onClick={handleClear} disabled={isReadOnly} className="p-1.5 rounded cursor-pointer bg-transparent border-none disabled:opacity-30" style={{ color: 'var(--color-error)' }} title="Clear">
            <Trash2 size={12} />
          </button>
          <button onClick={handleExportPng} className="p-1.5 rounded cursor-pointer bg-transparent border-none" style={{ color: 'var(--color-text-3)' }} title="Export PNG">
            <Download size={12} />
          </button>
        </div>
      </div>

      {/* Canvas */}
      <div className="flex-1 p-2 overflow-hidden flex items-center justify-center" style={{ background: '#070707' }}>
        <canvas
          ref={canvasRef}
          width={360}
          height={540}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          className="w-full h-full rounded touch-none"
          style={{ border: '1px solid var(--color-border)', background: '#0a0a0a', cursor: isReadOnly ? 'not-allowed' : 'crosshair' }}
        />
      </div>
    </div>
  )
}

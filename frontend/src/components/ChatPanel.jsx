import { useState, useRef, useEffect, useCallback } from 'react'
import { useRoom } from '../context/RoomContext'
import { useToast } from './Toast'
import { Send, MessageSquare, X } from 'lucide-react'

export default function ChatPanel({ isOpen, onClose }) {
  const { mainSocket, roomId, userName } = useRoom()
  const { addToast } = useToast()
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const messagesEndRef = useRef(null)

  // Listen for chat events on the main socket
  useEffect(() => {
    if (!mainSocket) return
    mainSocket.emit('chat:history', { roomId })

    const handleHistory = ({ messages: msgs }) => setMessages(msgs || [])
    const handleMessage = (msg) => setMessages(prev => [...prev, msg])

    mainSocket.on('chat:history', handleHistory)
    mainSocket.on('chat:message', handleMessage)

    return () => {
      mainSocket.off('chat:history', handleHistory)
      mainSocket.off('chat:message', handleMessage)
    }
  }, [mainSocket, roomId])

  // Auto-scroll
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const handleSend = useCallback((e) => {
    e?.preventDefault()
    if (!input.trim() || !mainSocket) return
    mainSocket.emit('chat:send', { message: input.trim() })
    setInput('')
  }, [input, mainSocket])

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  if (!isOpen) return null

  return (
    <div
      className="absolute inset-y-0 right-0 z-40 md:relative md:inset-auto h-full w-full md:w-72 flex flex-col shrink-0"
      style={{
        background: 'var(--color-bg)',
        borderLeft: '1px solid var(--color-border)',
        fontFamily: 'var(--font-ui)',
      }}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2">
          <MessageSquare size={13} style={{ color: 'var(--color-accent)' }} />
          <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-text)' }}>Chat</span>
          <span className="pill" style={{ fontSize: '9px', padding: '1px 5px' }}>{messages.length}</span>
        </div>
        <button onClick={onClose} className="p-1 rounded cursor-pointer" style={{ color: 'var(--color-text-3)', background: 'none', border: 'none' }} aria-label="Close chat">
          <X size={14} />
        </button>
      </div>

      {/* Messages — flat, dashboard-like cards, no bubbles */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-1.5">
        {messages.length === 0 && (
          <div className="text-center py-8" style={{ color: 'var(--color-text-3)', fontSize: '12px' }}>
            <MessageSquare size={28} className="mx-auto mb-2 opacity-20" />
            <p>No messages yet</p>
            <p className="mt-1" style={{ fontSize: '11px', color: 'var(--color-text-2)' }}>Start the conversation</p>
          </div>
        )}
        {messages.map((msg, i) => {
          const isOwn = msg.username === userName
          return (
            <div
              key={msg.id || i}
              className="rounded-md px-2.5 py-2"
              style={{
                background: 'var(--color-surface)',
                border: '1px solid var(--color-border)',
              }}
            >
              {/* Author + time */}
              <div className="flex items-center gap-2 mb-1" style={{ fontSize: '11px' }}>
                <span style={{ color: msg.user_color || 'var(--color-accent)', fontWeight: 500 }}>
                  {msg.username}
                </span>
                <span style={{ color: 'var(--color-text-2)', marginLeft: 'auto' }}>
                  {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
              {/* Content */}
              <div style={{ fontSize: '12px', color: 'var(--color-text-4)', lineHeight: 1.5, wordBreak: 'break-word' }}>
                {renderMessageContent(msg.message)}
              </div>
            </div>
          )
        })}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <form onSubmit={handleSend} className="px-2.5 py-2 shrink-0" style={{ borderTop: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2 rounded-md px-2.5 py-1.5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Type a message..."
            className="flex-1 bg-transparent outline-none"
            style={{ fontSize: '12px', color: 'var(--color-text)', fontFamily: 'var(--font-ui)', padding: '2px 0' }}
            maxLength={2000}
          />
          <button
            type="submit"
            disabled={!input.trim()}
            className="p-1.5 rounded cursor-pointer disabled:opacity-20 disabled:cursor-default"
            style={{
              background: input.trim() ? 'var(--color-accent)' : 'transparent',
              color: input.trim() ? 'var(--color-text-8)' : 'var(--color-text-3)',
              border: 'none',
            }}
            aria-label="Send message"
          >
            <Send size={12} />
          </button>
        </div>
      </form>
    </div>
  )
}

function renderMessageContent(text) {
  if (!text) return null
  const parts = text.split(/(`[^`]+`)/)
  return parts.map((part, i) => {
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={i} style={{ background: 'var(--color-surface-raised)', padding: '1px 4px', borderRadius: 'var(--radius-sm)', fontFamily: 'var(--font-mono)', fontSize: '0.85em' }}>
          {part.slice(1, -1)}
        </code>
      )
    }
    const escaped = part.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const withBold = escaped.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    const withItalic = withBold.replace(/\*(.+?)\*/g, '<i>$1</i>')
    return <span key={i} dangerouslySetInnerHTML={{ __html: withItalic }} />
  })
}

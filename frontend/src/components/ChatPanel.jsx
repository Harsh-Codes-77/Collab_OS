import { useState, useRef, useEffect, useCallback } from 'react'
import { useRoom } from '../context/RoomContext'
import { useToast } from './Toast'
import { Send, MessageSquare, X, Hash } from 'lucide-react'

export default function ChatPanel({ isOpen, onClose }) {
  const { mainSocket, roomId, userName } = useRoom()
  const { addToast } = useToast()
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const messagesEndRef = useRef(null)

  // Listen for chat events on the main socket
  useEffect(() => {
    if (!mainSocket) return

    // Request history
    mainSocket.emit('chat:history', { roomId })

    const handleHistory = ({ messages: msgs }) => {
      setMessages(msgs || [])
    }

    const handleMessage = (msg) => {
      setMessages(prev => [...prev, msg])
    }

    mainSocket.on('chat:history', handleHistory)
    mainSocket.on('chat:message', handleMessage)

    return () => {
      mainSocket.off('chat:history', handleHistory)
      mainSocket.off('chat:message', handleMessage)
    }
  }, [mainSocket, roomId])

  // Auto-scroll to bottom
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
      className="absolute inset-y-0 right-0 z-40 md:relative md:inset-auto h-full w-full md:w-80 flex flex-col shrink-0"
      style={{
        background: 'var(--color-base)',
        borderLeft: '1px solid var(--color-border)',
        fontFamily: 'var(--font-ui)',
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between px-4 py-3 shrink-0"
        style={{ borderBottom: '1px solid var(--color-border)' }}
      >
        <div className="flex items-center gap-2">
          <MessageSquare size={15} style={{ color: 'var(--color-accent)' }} />
          <span className="font-semibold" style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-primary)' }}>
            Chat
          </span>
          <span
            className="px-1.5 py-0.5 rounded-full"
            style={{
              fontSize: '10px',
              background: 'var(--color-accent-muted)',
              color: 'var(--color-accent)',
              border: '1px solid var(--color-accent-border)',
            }}
          >
            {messages.length}
          </span>
        </div>
        <button
          onClick={onClose}
          className="p-1 rounded-md transition-colors cursor-pointer"
          style={{ color: 'var(--color-text-faint)' }}
          aria-label="Close chat"
        >
          <X size={16} />
        </button>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {messages.length === 0 && (
          <div className="text-center py-8" style={{ color: 'var(--color-text-faint)', fontSize: 'var(--text-sm)' }}>
            <MessageSquare size={32} className="mx-auto mb-3 opacity-30" />
            <p>No messages yet</p>
            <p className="mt-1" style={{ fontSize: 'var(--text-xs)' }}>Start the conversation!</p>
          </div>
        )}
        {messages.map((msg, i) => {
          const isOwn = msg.username === userName
          return (
            <div key={msg.id || i} className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}>
              {/* Username + time */}
              <div className="flex items-center gap-2 mb-0.5" style={{ fontSize: '10px' }}>
                <span style={{ color: msg.user_color || 'var(--color-text-muted)', fontWeight: 600 }}>
                  {msg.username}
                </span>
                <span style={{ color: 'var(--color-text-faint)' }}>
                  {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
              {/* Message bubble */}
              <div
                className="px-3 py-2 rounded-xl max-w-[85%]"
                style={{
                  background: isOwn ? 'var(--color-accent-muted)' : 'var(--color-surface)',
                  border: `1px solid ${isOwn ? 'var(--color-accent-border)' : 'var(--color-border-subtle)'}`,
                  fontSize: 'var(--text-sm)',
                  color: 'var(--color-text-primary)',
                  lineHeight: 1.5,
                  wordBreak: 'break-word',
                }}
              >
                {renderMessageContent(msg.message)}
              </div>
            </div>
          )
        })}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <form
        onSubmit={handleSend}
        className="p-3 shrink-0"
        style={{ borderTop: '1px solid var(--color-border)' }}
      >
        <div
          className="flex items-center gap-2 rounded-xl p-2"
          style={{
            background: 'var(--color-surface)',
            border: '1px solid var(--color-border-subtle)',
          }}
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Type a message..."
            className="flex-1 bg-transparent outline-none"
            style={{
              fontSize: 'var(--text-sm)',
              color: 'var(--color-text-primary)',
              fontFamily: 'var(--font-ui)',
              padding: '4px 8px',
            }}
            maxLength={2000}
          />
          <button
            type="submit"
            disabled={!input.trim()}
            className="p-2 rounded-lg transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-default"
            style={{
              background: input.trim() ? 'var(--color-accent)' : 'transparent',
              color: input.trim() ? 'var(--color-base)' : 'var(--color-text-faint)',
            }}
            aria-label="Send message"
          >
            <Send size={14} />
          </button>
        </div>
      </form>
    </div>
  )
}

/**
 * Basic inline markdown rendering — bold, italic, code, links.
 * Uses simple regex, no raw HTML injection.
 */
function renderMessageContent(text) {
  if (!text) return null

  // Split by code backticks first
  const parts = text.split(/(`[^`]+`)/)
  return parts.map((part, i) => {
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={i}
          style={{
            background: 'var(--color-surface-raised)',
            padding: '1px 4px',
            borderRadius: 4,
            fontFamily: 'var(--font-mono)',
            fontSize: '0.85em',
          }}
        >
          {part.slice(1, -1)}
        </code>
      )
    }
    // Escape HTML first
    const escaped = part.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    // Bold
    const withBold = escaped.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    // Italic
    const withItalic = withBold.replace(/\*(.+?)\*/g, '<i>$1</i>')
    
    return <span key={i} dangerouslySetInnerHTML={{ __html: withItalic }} />
  })
}

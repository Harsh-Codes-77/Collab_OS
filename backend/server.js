import 'dotenv/config'
import express from 'express'
import { exec } from 'child_process'
import { promises as fs } from 'fs'
import path from 'path'
import os from 'os'
import { promisify } from 'util'

const execAsync = promisify(exec)
import { createServer } from 'http'
import { Server } from 'socket.io'
import { YSocketIO } from 'y-socket.io/dist/server'
import cors from 'cors'
import rateLimit from 'express-rate-limit'
import * as Y from 'yjs'

import { getDb, closeDb } from './db/index.js'
import { upsertRoom, getRoom, updateRoomActivity, deleteRoom, cleanupExpiredRooms, updateRoom, upsertRoomParticipant, getUserSessions, getRoomHost } from './db/rooms.js'
import { saveSnapshot, loadSnapshot } from './db/yjs.js'
import { saveMessage, loadMessages, saveCheckpoint, loadCheckpoints, loadCheckpointSnapshot } from './db/chat.js'
import bcrypt from 'bcrypt'
import { v4 as uuidv4 } from 'uuid'

const app = express()
const httpServer = createServer(app)

// ── Config ──
const PORT = process.env.PORT || 5000
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || 'http://localhost:5173').split(',').map(s => s.trim())
const PISTON_API = process.env.PISTON_API_URL || 'https://emkc.org/api/v2/piston/execute'

// ── Middleware ──
app.use(cors({ origin: ALLOWED_ORIGINS, methods: ['GET', 'POST'] }))
app.use(express.json())

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
})
app.use('/api/', apiLimiter)

// ── Initialize DB ──
getDb()

// ── Socket.IO ──
const io = new Server(httpServer, {
  cors: { origin: ALLOWED_ORIGINS, methods: ['GET', 'POST'] },
})

// ── Yjs + Persistence ──
const ySocketIO = new YSocketIO(io)
ySocketIO.initialize()

// Track active Yjs docs for snapshot persistence
const activeRooms = new Map() // roomId -> { ydoc, saveTimer, lastActivity }

// Debounced snapshot saving
function scheduleSnapshot(roomId) {
  const room = activeRooms.get(roomId)
  if (!room) return

  if (room.saveTimer) clearTimeout(room.saveTimer)
  room.lastActivity = Date.now()

  room.saveTimer = setTimeout(() => {
    try {
      const update = Y.encodeStateAsUpdate(room.ydoc)
      saveSnapshot(roomId, Buffer.from(update))
      updateRoomActivity(roomId)
    } catch (err) {
      console.error(`Failed to save snapshot for room ${roomId}:`, err.message)
    }
  }, 5000) // 5s debounce
}

// Hook into y-socket.io document lifecycle
ySocketIO.on('document-loaded', (ydoc) => {
  const roomId = ydoc.name || ydoc.guid

  // Ensure room exists in DB BEFORE saving any snapshots
  upsertRoom(roomId)

  // Load persisted snapshot
  try {
    const snapshot = loadSnapshot(roomId)
    if (snapshot) {
      Y.applyUpdate(ydoc, new Uint8Array(snapshot))
    }
  } catch (err) {
    console.error(`Failed to load snapshot for room ${roomId}:`, err.message)
  }

  // Check if doc is empty and initialize it
  const yFileTree = ydoc.getArray('fileTree')
  const yMeta = ydoc.getMap('metadata')
  if (yFileTree.length === 0 && !yMeta.get('initialized')) {
    const fileId = Math.random().toString(36).substring(2, 9)
    const yFiles = ydoc.getMap('files')
    const fileText = new Y.Text()
    
    ydoc.transact(() => {
      yFiles.set(fileId, fileText)
      yFileTree.push([{
        id: fileId,
        name: 'main.js',
        type: 'file',
        parentId: null,
        language: 'javascript',
      }])
      yMeta.set('initialized', true)
    })
    
    // Save the initial state immediately
    try {
      const update = Y.encodeStateAsUpdate(ydoc)
      saveSnapshot(roomId, Buffer.from(update))
    } catch (err) {
      console.error(`Failed to save initial snapshot for room ${roomId}:`, err.message)
    }
  }

  // Track the doc
  activeRooms.set(roomId, { ydoc, saveTimer: null, lastActivity: Date.now() })

  // Listen for updates to trigger persistence
  ydoc.on('update', () => {
    scheduleSnapshot(roomId)
  })
})

ySocketIO.on('document-destroy', (ydoc) => {
  const roomId = ydoc.name || ydoc.guid
  const room = activeRooms.get(roomId)
  if (room) {
    // Final save
    if (room.saveTimer) clearTimeout(room.saveTimer)
    try {
      const update = Y.encodeStateAsUpdate(ydoc)
      saveSnapshot(roomId, Buffer.from(update))
    } catch (err) {
      console.error(`Failed to save final snapshot for room ${roomId}:`, err.message)
    }
    activeRooms.delete(roomId)
  }
})

// ── Room management state ──
const roomHosts = new Map()    // roomId -> socketId
const roomUsers = new Map()    // roomId -> Map<socketId, { username, color, readOnly }>
const readOnlyUsers = new Map() // roomId -> Set<socketId>

// Rate limit tracking for code execution
const executionBuckets = new Map() // roomId -> { count, resetTime }

// Rate limit tracking for pings
const pingBuckets = new Map() // socketId -> { count, resetTime }

// ── Socket.IO events ──
io.on('connection', (socket) => {

  // ── Join room ──
  socket.on('join-room', async ({ roomId, username, password, color }) => {
    // Validate inputs
    if (!roomId || !username) {
      socket.emit('error', { message: 'Room ID and username are required' })
      return
    }
    if (roomId.length > 100 || username.length > 50) {
      socket.emit('error', { message: 'Input too long' })
      return
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(roomId)) {
      socket.emit('error', { message: 'Invalid room ID characters' })
      return
    }

    const room = getRoom(roomId)

    // Password check
    if (room?.password_hash) {
      if (!password) {
        socket.emit('password-required', { roomId })
        return
      }
      const valid = await bcrypt.compare(password, room.password_hash)
      if (!valid) {
        socket.emit('error', { message: 'Invalid password' })
        return
      }
    }

    // Max participants check
    if (room?.max_participants) {
      const currentUsers = roomUsers.get(roomId)
      if (currentUsers && currentUsers.size >= room.max_participants) {
        socket.emit('error', { message: 'Room is full' })
        return
      }
    }

    socket.join(roomId)
    socket.data.roomId = roomId
    socket.data.username = username
    socket.data.color = color

    // Track user in room
    if (!roomUsers.has(roomId)) roomUsers.set(roomId, new Map())
    roomUsers.get(roomId).set(socket.id, { username, color, readOnly: false })

    // Assign host based on DB or if first user
    const dbHost = getRoomHost(roomId)
    let isHost = false

    if (dbHost) {
      if (dbHost.username === username) {
        isHost = true
        roomHosts.set(roomId, socket.id)
      }
    } else if (!roomHosts.has(roomId)) {
      isHost = true
      roomHosts.set(roomId, socket.id)
    }
    
    if (isHost) {
      socket.emit('host-assigned', { isHost: true })
    }

    upsertRoomParticipant(roomId, username, isHost ? 'host' : 'participant')

    // Send room info
    socket.emit('room-joined', {
      roomId,
      isHost: roomHosts.get(roomId) === socket.id,
      users: Array.from(roomUsers.get(roomId).entries()).map(([id, u]) => ({
        socketId: id,
        ...u,
        isHost: roomHosts.get(roomId) === id,
      })),
    })

    // Notify others
    socket.to(roomId).emit('user-joined', { socketId: socket.id, username, color })

    updateRoomActivity(roomId)
  })

  // ── Chat ──
  socket.on('chat:send', ({ message }) => {
    const roomId = socket.data.roomId
    if (!roomId || !message || typeof message !== 'string') return
    const sanitized = message.slice(0, 2000).trim()
    if (!sanitized) return

    // Rate limit: 30 msgs / min per socket
    const now = Date.now()
    socket.data.chatCount = socket.data.chatCount || 0
    socket.data.chatReset = socket.data.chatReset || now + 60000
    if (now > socket.data.chatReset) {
      socket.data.chatCount = 0
      socket.data.chatReset = now + 60000
    }
    if (socket.data.chatCount >= 30) {
      socket.emit('error', { message: 'Chat rate limit exceeded' })
      return
    }
    socket.data.chatCount++

    const username = socket.data.username
    const color = socket.data.color

    const msgId = saveMessage(roomId, username, sanitized, color)

    io.to(roomId).emit('chat:message', {
      id: msgId,
      username,
      message: sanitized,
      user_color: color,
      created_at: new Date().toISOString(),
    })
  })

  socket.on('chat:history', ({ roomId }) => {
    if (!roomId) return
    const messages = loadMessages(roomId, 200)
    socket.emit('chat:history', { messages })
  })

  // ── Host controls ──
  socket.on('host:kick', ({ targetSocketId }) => {
    const roomId = socket.data.roomId
    if (!roomId || roomHosts.get(roomId) !== socket.id) return

    const targetSocket = io.sockets.sockets.get(targetSocketId)
    if (targetSocket) {
      targetSocket.emit('kicked', { message: 'You have been kicked from the room' })
      targetSocket.leave(roomId)
      roomUsers.get(roomId)?.delete(targetSocketId)
      io.to(roomId).emit('user-left', { socketId: targetSocketId })
    }
  })

  socket.on('host:set-readonly', ({ targetSocketId, readOnly }) => {
    const roomId = socket.data.roomId
    if (!roomId || roomHosts.get(roomId) !== socket.id) return

    const user = roomUsers.get(roomId)?.get(targetSocketId)
    if (user) {
      user.readOnly = readOnly
      if (!readOnlyUsers.has(roomId)) readOnlyUsers.set(roomId, new Set())
      if (readOnly) readOnlyUsers.get(roomId).add(targetSocketId)
      else readOnlyUsers.get(roomId).delete(targetSocketId)

      io.to(targetSocketId).emit('readonly-changed', { readOnly })
      io.to(roomId).emit('user-updated', { socketId: targetSocketId, readOnly })
    }
  })

  socket.on('host:transfer', ({ targetSocketId }) => {
    const roomId = socket.data.roomId
    if (!roomId || roomHosts.get(roomId) !== socket.id) return

    roomHosts.set(roomId, targetSocketId)
    io.to(targetSocketId).emit('host-assigned', { isHost: true })
    socket.emit('host-assigned', { isHost: false })
    io.to(roomId).emit('host-changed', { newHostSocketId: targetSocketId })
  })

  socket.on('host:force-spotlight', ({ clientId }) => {
    const roomId = socket.data.roomId
    if (!roomId || roomHosts.get(roomId) !== socket.id) return
    io.to(roomId).emit('force-spotlight', { clientId })
  })

  socket.on('host:delete-room', () => {
    const roomId = socket.data.roomId
    if (!roomId || roomHosts.get(roomId) !== socket.id) return

    io.to(roomId).emit('room-deleted', { message: 'Room has been deleted by the host' })
    // Disconnect all users
    const sockets = io.sockets.adapter.rooms.get(roomId)
    if (sockets) {
      for (const sid of sockets) {
        const s = io.sockets.sockets.get(sid)
        if (s) s.leave(roomId)
      }
    }
    roomUsers.delete(roomId)
    roomHosts.delete(roomId)
    readOnlyUsers.delete(roomId)
    deleteRoom(roomId)
  })

  // ── Ping ──
  socket.on('ping:send', ({ targetClientId }) => {
    const roomId = socket.data.roomId
    if (!roomId || !targetClientId) return

    // Rate limit: max 1 ping per 5s per user
    const now = Date.now()
    let bucket = pingBuckets.get(socket.id)
    if (!bucket || now > bucket.resetTime) {
      bucket = { count: 0, resetTime: now + 5000 }
      pingBuckets.set(socket.id, bucket)
    }
    if (bucket.count >= 1) {
      socket.emit('error', { message: 'Ping rate limit exceeded' })
      return
    }
    bucket.count++

    // Broadcast to everyone in the room (or just to the target).
    // The target is identified by Yjs clientId, which we don't track on sockets directly.
    // So we broadcast to the room, and the client checks if the targetClientId matches their awareness clientId.
    io.to(roomId).emit('ping:receive', { 
      targetClientId, 
      fromUsername: socket.data.username 
    })
  })

  // ── Code execution ──
  socket.on('execute', async ({ code, language, version }, callback) => {
    const sendResult = (resultObj) => {
      if (typeof callback === 'function') {
        callback(resultObj)
      } else {
        socket.emit('execution-result', resultObj)
      }
    }

    console.log(`[EXECUTE] Request received. Room: ${socket.data.roomId}, Language: ${language}`)
    const roomId = socket.data.roomId
    if (!roomId) {
      console.log(`[EXECUTE] Error: No roomId for socket ${socket.id}`)
      return
    }

    // Rate limit: 5 executions per minute per room
    const now = Date.now()
    let bucket = executionBuckets.get(roomId)
    if (!bucket || now > bucket.resetTime) {
      bucket = { count: 0, resetTime: now + 60000 }
      executionBuckets.set(roomId, bucket)
    }
    if (bucket.count >= 5) {
      console.log(`[EXECUTE] Rate limit exceeded for room ${roomId}`)
      sendResult({
        error: 'Rate limit exceeded. Try again in a minute.',
        stdout: '',
        stderr: 'Rate limit: max 5 executions per minute per room.',
        exitCode: 1,
        executionTime: 0,
      })
      return
    }
    bucket.count++
    console.log(`[EXECUTE] Executing (count: ${bucket.count}/5)`)

    const startTime = Date.now()
    try {
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'collabos-'))
      let fileName = 'main'
      let cmd = ''
      
      if (language === 'javascript') {
        fileName = 'main.js'
        cmd = `node ${fileName}`
      } else if (language === 'typescript') {
        fileName = 'main.ts'
        cmd = `npx -y tsx ${fileName}`
      } else if (language === 'python') {
        fileName = 'main.py'
        cmd = `python3 ${fileName}`
      } else {
        throw new Error(`Unsupported language: ${language}`)
      }

      const filePath = path.join(tmpDir, fileName)
      await fs.writeFile(filePath, code)

      try {
        console.log(`[EXECUTE] Running cmd: ${cmd} in ${tmpDir}`)
        const { stdout, stderr } = await execAsync(cmd, { cwd: tmpDir, timeout: 10000 })
        const executionTime = Date.now() - startTime
        console.log(`[EXECUTE] Success in ${executionTime}ms`)
        sendResult({
          stdout,
          stderr,
          exitCode: 0,
          executionTime,
          error: null,
        })
      } catch (execErr) {
        const executionTime = Date.now() - startTime
        console.log(`[EXECUTE] Error in ${executionTime}ms:`, execErr.message)
        sendResult({
          stdout: execErr.stdout || '',
          stderr: execErr.stderr || execErr.message,
          exitCode: execErr.code ?? 1,
          executionTime,
          error: null,
        })
      } finally {
        await fs.rm(tmpDir, { recursive: true, force: true }).catch(err => console.error(`[EXECUTE] Failed to cleanup ${tmpDir}:`, err))
      }
    } catch (err) {
      console.log(`[EXECUTE] Setup Error:`, err.message)
      sendResult({
        error: err.message,
        stdout: '',
        stderr: `Execution failed: ${err.message}`,
        exitCode: 1,
        executionTime: Date.now() - startTime,
      })
    }
  })

  // ── Checkpoints ──
  socket.on('checkpoint:save', ({ label }) => {
    const roomId = socket.data.roomId
    if (!roomId) {
      socket.emit('checkpoint:error', { message: 'Room session not found' })
      return
    }

    const roomData = activeRooms.get(roomId)
    if (!roomData) {
      socket.emit('checkpoint:error', { message: 'Active room document not found' })
      return
    }

    try {
      const id = uuidv4()
      const snapshot = Y.encodeStateAsUpdate(roomData.ydoc)
      const authorName = socket.data.username || 'Anonymous'
      const saveLabel = (label && label.trim()) ? label.trim() : 'Manual save'

      saveCheckpoint(id, roomId, Buffer.from(snapshot), saveLabel, authorName)

      io.to(roomId).emit('checkpoint:saved', {
        id,
        label: saveLabel,
        author: authorName,
        created_at: new Date().toISOString(),
      })
    } catch (err) {
      console.error('Failed to save checkpoint:', err)
      socket.emit('checkpoint:error', { message: 'Failed to create save point snapshot' })
    }
  })

  socket.on('checkpoint:list', ({ roomId }) => {
    if (!roomId) return
    const checkpoints = loadCheckpoints(roomId)
    socket.emit('checkpoint:list', { checkpoints })
  })

  socket.on('checkpoint:restore', ({ checkpointId }) => {
    const roomId = socket.data.roomId
    if (!roomId) return

    // Only host can restore
    if (roomHosts.get(roomId) !== socket.id) {
      socket.emit('error', { message: 'Only the host can restore checkpoints' })
      return
    }

    const snapshot = loadCheckpointSnapshot(checkpointId)
    if (!snapshot) {
      socket.emit('error', { message: 'Checkpoint not found' })
      return
    }

    const roomData = activeRooms.get(roomId)
    if (roomData) {
      const tempDoc = new Y.Doc()
      Y.applyUpdate(tempDoc, new Uint8Array(snapshot))

      roomData.ydoc.transact(() => {
        // 1. Revert file tree
        const currentFileTree = roomData.ydoc.getArray('fileTree')
        currentFileTree.delete(0, currentFileTree.length)
        currentFileTree.push(tempDoc.getArray('fileTree').toArray())

        // 2. Revert files
        const currentFiles = roomData.ydoc.getMap('files')
        for (const key of Array.from(currentFiles.keys())) {
          currentFiles.delete(key)
        }
        const tempFiles = tempDoc.getMap('files')
        for (const [key, yText] of tempFiles.entries()) {
          const newText = new Y.Text(yText.toString())
          currentFiles.set(key, newText)
        }
        
        // Note: we purposely do NOT revert metadata (like roomMode) or chat history.
      })

      io.to(roomId).emit('checkpoint:restored', { checkpointId })
    }
  })

  // ── Disconnect ──
  socket.on('disconnect', () => {
    const roomId = socket.data.roomId
    if (!roomId) return

    roomUsers.get(roomId)?.delete(socket.id)
    readOnlyUsers.get(roomId)?.delete(socket.id)

    socket.to(roomId).emit('user-left', {
      socketId: socket.id,
      username: socket.data.username,
    })

    // Transfer host if host disconnects
    if (roomHosts.get(roomId) === socket.id) {
      const remaining = roomUsers.get(roomId)
      if (remaining && remaining.size > 0) {
        const newHost = remaining.keys().next().value
        roomHosts.set(roomId, newHost)
        io.to(newHost).emit('host-assigned', { isHost: true })
        io.to(roomId).emit('host-changed', { newHostSocketId: newHost })
      } else {
        roomHosts.delete(roomId)
      }
    }

    // Cleanup empty room tracking
    if (roomUsers.get(roomId)?.size === 0) {
      roomUsers.delete(roomId)
    }
  })
})

// ── REST API ──
app.get('/', (req, res) => {
  res.status(200).json({ message: 'CollabOS server is running', success: true })
})

app.get('/health', (req, res) => {
  res.status(200).json({ message: 'OK', success: true })
})

// Room creation
app.post('/api/rooms', async (req, res) => {
  const { name, password, maxParticipants, defaultLanguage } = req.body

  const roomId = name?.replace(/[^a-zA-Z0-9_-]/g, '-').toLowerCase().slice(0, 50)
    || Math.random().toString(36).substring(2, 9)

  let passwordHash = null
  if (password) {
    passwordHash = await bcrypt.hash(password, 10)
  }

  upsertRoom(roomId, {
    name: name || roomId,
    password_hash: passwordHash,
    max_participants: maxParticipants || 10,
    default_language: defaultLanguage || 'javascript',
  })

  res.json({ roomId, name: name || roomId })
})

// Get room info
app.get('/api/rooms/:roomId', (req, res) => {
  const room = getRoom(req.params.roomId)
  if (!room) return res.status(404).json({ error: 'Room not found' })

  res.json({
    id: room.id,
    name: room.name,
    hasPassword: !!room.password_hash,
    maxParticipants: room.max_participants,
    defaultLanguage: room.default_language,
    createdAt: room.created_at,
    lastActive: room.last_active,
  })
})

// Embed rate limit check
const embedLimiter = rateLimit({ windowMs: 60 * 1000, max: 100, standardHeaders: true, legacyHeaders: false })
app.get('/api/rooms/:roomId/embed', embedLimiter, (req, res) => {
  res.json({ success: true })
})

// Fork a room
app.post('/api/rooms/:roomId/fork', async (req, res) => {
  const sourceRoomId = req.params.roomId
  const sourceRoom = activeRooms.get(sourceRoomId)
  if (!sourceRoom) return res.status(404).json({ error: 'Room not active' })

  const newRoomId = `${sourceRoomId}-fork-${Math.random().toString(36).substring(2,6)}`
  
  const newYdoc = new Y.Doc()
  const sourceFileTree = sourceRoom.ydoc.getArray('fileTree')
  const sourceFiles = sourceRoom.ydoc.getMap('files')

  newYdoc.transact(() => {
    const newFileTree = newYdoc.getArray('fileTree')
    const newFiles = newYdoc.getMap('files')

    newFileTree.push(sourceFileTree.toArray())

    sourceFileTree.toArray().forEach(item => {
      if (item.type === 'file') {
        const yTextSource = sourceFiles.get(item.id)
        if (yTextSource) {
          const yTextNew = new Y.Text(yTextSource.toString())
          newFiles.set(item.id, yTextNew)
        }
      }
    })
    
    const sourceMeta = sourceRoom.ydoc.getMap('metadata')
    const newMeta = newYdoc.getMap('metadata')
    newMeta.set('roomMode', sourceMeta.get('roomMode') || 'pairing')
    newMeta.set('forkedFrom', sourceRoomId)
    newMeta.set('initialized', true)
  })

  const dbRoom = getRoom(sourceRoomId)
  upsertRoom(newRoomId, {
    name: dbRoom ? `${dbRoom.name} (Fork)` : newRoomId,
    password_hash: dbRoom?.password_hash,
    max_participants: dbRoom?.max_participants || 10,
    default_language: dbRoom?.default_language || 'javascript',
  })

  const update = Y.encodeStateAsUpdate(newYdoc)
  saveSnapshot(newRoomId, Buffer.from(update))

  // Broadcast to room that a fork was created
  const { username } = req.body
  io.to(sourceRoomId).emit('fork:created', { newRoomId, byUsername: username })

  res.json({ newRoomId })
})

// Get user sessions
app.get('/api/users/:username/sessions', (req, res) => {
  const { username } = req.params
  if (!username) return res.status(400).json({ error: 'Username required' })
  try {
    const sessions = getUserSessions(username)
    res.json({ sessions })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Code execution proxy
const executeLimiter = rateLimit({ windowMs: 60000, max: 10, standardHeaders: true, legacyHeaders: false })
app.post('/api/execute', executeLimiter, async (req, res) => {
  const { code, language } = req.body

  const langMap = {
    javascript: { language: 'javascript', version: '18.15.0' },
    typescript: { language: 'typescript', version: '5.0.3' },
    python: { language: 'python', version: '3.10.0' },
  }

  const pistonLang = langMap[language]
  if (!pistonLang) return res.status(400).json({ error: `Unsupported language: ${language}` })

  try {
    const resp = await fetch(PISTON_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        language: pistonLang.language,
        version: pistonLang.version,
        files: [{ content: (code || '').slice(0, 50000) }],
      }),
    })
    const result = await resp.json()
    res.json({
      stdout: result.run?.stdout || '',
      stderr: result.run?.stderr || '',
      exitCode: result.run?.code ?? -1,
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── Room cleanup cron (every hour) ──
setInterval(() => {
  try {
    const cleaned = cleanupExpiredRooms(30)
    if (cleaned > 0) console.log(`🧹 Cleaned up ${cleaned} expired rooms`)
  } catch (err) {
    console.error('Room cleanup failed:', err.message)
  }
}, 60 * 60 * 1000)

// ── Auto-checkpoint (every 5 min for active rooms) ──
setInterval(() => {
  for (const [roomId, room] of activeRooms) {
    // Only checkpoint if there's been activity in the last 5 min
    if (Date.now() - room.lastActivity < 5 * 60 * 1000) {
      try {
        const id = uuidv4()
        const snapshot = Y.encodeStateAsUpdate(room.ydoc)
        saveCheckpoint(id, roomId, Buffer.from(snapshot), 'Auto-save', 'system')
      } catch (err) {
        console.error(`Auto-checkpoint failed for ${roomId}:`, err.message)
      }
    }
  }
}, 5 * 60 * 1000)

// ── Graceful shutdown ──
process.on('SIGINT', () => {
  console.log('\n🛑 Shutting down...')
  // Save all active snapshots
  for (const [roomId, room] of activeRooms) {
    try {
      const update = Y.encodeStateAsUpdate(room.ydoc)
      saveSnapshot(roomId, Buffer.from(update))
    } catch (err) {
      console.error(`Failed to save snapshot for ${roomId}:`, err.message)
    }
  }
  closeDb()
  process.exit(0)
})

// ── Start ──
httpServer.listen(PORT, () => {
  console.log(`🚀 CollabOS server running on port ${PORT}`)
  console.log(`📁 Database: ${process.env.DB_PATH || 'collabos.db'}`)
  console.log(`🌐 Allowed origins: ${ALLOWED_ORIGINS.join(', ')}`)
})
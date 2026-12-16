import 'dotenv/config'
import express from 'express'
import { createServer } from 'http'
import { Server } from 'socket.io'
import { YSocketIO } from 'y-socket.io/dist/server'
import cors from 'cors'
import rateLimit from 'express-rate-limit'
import * as Y from 'yjs'
import bcrypt from 'bcrypt'
import { v4 as uuidv4 } from 'uuid'
import multer from 'multer'

import { getDb, closeDb } from './db/index.js'
import {
  upsertRoom, getRoom, updateRoomActivity, deleteRoom, cleanupExpiredRooms,
  updateRoom, upsertRoomParticipant, getUserSessions, getRoomHost,
  claimRoomHost, transferRoomHost, removeRoomParticipant
} from './db/rooms.js'
import { saveSnapshot, loadSnapshot } from './db/yjs.js'
import { saveMessage, loadMessages, saveCheckpoint, loadCheckpoints, loadCheckpointSnapshot } from './db/chat.js'
import { listNotes, upsertNote, getNoteById, deleteNoteById } from './db/notes.js'
import { getInterviewState, updateInterviewEvaluation, setInterviewPrompt, updateInterviewTimer } from './db/interview.js'
import {
  getExamState, configureExam, setExamLifecycle, upsertExamQuestion,
  deleteExamQuestion, getRawExamQuestion, saveExamSubmission,
  logProctorEvent, getExamDashboardData, gradeExamSubmissionManual, exportExamCsv
} from './db/exam.js'
import {
  listAssignments, upsertAssignment, deleteAssignment,
  submitAssignment, gradeAssignmentSubmission
} from './db/assignments.js'
import { executeCode, runTestCases } from './execution.js'
import { extractTextFromFile, extractQuestionsFromText, summarizeNotesText } from './extractor.js'

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
})

const app = express()
const httpServer = createServer(app)

// ── Config ──
const PORT = process.env.PORT || 5000
const DEFAULT_ORIGINS = 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173'
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || DEFAULT_ORIGINS).split(',').map(s => s.trim())

// ── Middleware ──
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || ALLOWED_ORIGINS.includes(origin) || ALLOWED_ORIGINS.includes('*')) {
      callback(null, true)
    } else {
      callback(null, true) // Allow local/LAN access for collaborative sharing while preserving credentials control
    }
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
}))
app.use(express.json({ limit: '1mb' }))

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
})
app.use('/api/', apiLimiter)

// ── Initialize DB ──
getDb()

// ── Socket.IO ──
const io = new Server(httpServer, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
})

// ── Room management state ──
const activeRooms = new Map()      // roomId -> { ydoc, saveTimer, lastActivity }
const roomHosts = new Map()        // roomId -> socketId
const roomUsers = new Map()        // roomId -> Map<socketId, { username, color, readOnly, hasWriteAccess, userKey }>
const readOnlyKeys = new Map()     // roomId -> Set<userKey>
const teachingWriteKeys = new Map()// roomId -> Set<userKey>
const kickedKeys = new Map()       // roomId -> Set<userKey>
const authorizedTokens = new Map() // roomId -> Set<sessionToken>
const callParticipants = new Map() // roomId -> Map<socketId, { socketId, username, color, audio, video, screen }>

const executionBuckets = new Map() // roomId -> { count, resetTime }
const pingBuckets = new Map()      // socketId -> { count, resetTime }

function getUserKey(username, sessionToken) {
  return sessionToken ? `tok:${sessionToken}` : `usr:${username}`
}

function isSocketHost(socket) {
  const roomId = socket.data.roomId
  return !!roomId && roomHosts.get(roomId) === socket.id
}

function isUserReadOnly(roomId, socket) {
  if (roomHosts.get(roomId) === socket.id) return false
  const user = roomUsers.get(roomId)?.get(socket.id)
  if (!user) return false
  if (user.readOnly) return true
  const dbRoom = getRoom(roomId)
  const yMetaMode = activeRooms.get(roomId)?.ydoc?.getMap('metadata')?.get('roomMode')
  const mode = yMetaMode || dbRoom?.mode || 'pairing'
  if (mode === 'teaching' && !user.hasWriteAccess) return true
  if (mode === 'exam') {
    const exam = getExamState(roomId, null, false).exam
    if (exam.status === 'ended') return true
  }
  return false
}

function isEmbedEnabledForRoom(roomId) {
  const active = activeRooms.get(roomId)
  if (active) {
    const metaVal = active.ydoc.getMap('metadata').get('publicEmbedEnabled')
    if (metaVal !== undefined) return !!metaVal
  }
  const dbRoom = getRoom(roomId)
  return !!dbRoom?.public_embed
}

function broadcastRoomUsers(roomId) {
  const map = roomUsers.get(roomId)
  if (!map) return
  const hostSid = roomHosts.get(roomId)
  const users = Array.from(map.entries()).map(([id, u]) => ({
    socketId: id,
    username: u.username,
    color: u.color,
    readOnly: !!u.readOnly,
    hasWriteAccess: !!u.hasWriteAccess,
    isHost: hostSid === id,
  }))
  io.to(roomId).emit('users-updated', { users, hostSocketId: hostSid })
}

// ── Yjs + Persistence ──
const ySocketIO = new YSocketIO(io)
ySocketIO.initialize()

// Secure the dynamic /yjs|{roomId} namespaces
if (ySocketIO.nsp) {
  ySocketIO.nsp.use(async (socket, next) => {
    try {
      const roomId = socket.nsp.name.replace(/^\/yjs\|/, '')
      if (!roomId || roomId.length > 100 || !/^[a-zA-Z0-9_-]+$/.test(roomId)) {
        return next(new Error('Invalid room ID'))
      }

      const auth = socket.handshake.auth || {}
      const { sessionToken, username, password, isEmbed } = auth
      const userKey = getUserKey(username || '', sessionToken || '')

      if (kickedKeys.get(roomId)?.has(userKey) || (username && kickedKeys.get(roomId)?.has(`usr:${username}`))) {
        return next(new Error('You have been kicked from this room'))
      }

      const dbRoom = getRoom(roomId)

      if (isEmbed) {
        if (!dbRoom || !isEmbedEnabledForRoom(roomId)) {
          return next(new Error('Embed disabled'))
        }
        socket.data.isEmbed = true
        socket.data.roomId = roomId
        return next()
      }

      if (dbRoom?.password_hash) {
        const isAlreadyAuthorized = sessionToken && authorizedTokens.get(roomId)?.has(sessionToken)
        if (!isAlreadyAuthorized) {
          if (!password) return next(new Error('Password required'))
          const valid = await bcrypt.compare(password, dbRoom.password_hash)
          if (!valid) return next(new Error('Invalid password'))
          if (sessionToken) {
            if (!authorizedTokens.has(roomId)) authorizedTokens.set(roomId, new Set())
            authorizedTokens.get(roomId).add(sessionToken)
          }
        }
      }

      socket.data.roomId = roomId
      socket.data.sessionToken = sessionToken
      socket.data.username = username
      socket.data.userKey = userKey
      return next()
    } catch (err) {
      return next(new Error('Authentication error'))
    }
  })

  // Enforce server-side read-only on Yjs sync-update packets
  ySocketIO.nsp.on('connection', (socket) => {
    socket.use(([event], next) => {
      if (event === 'sync-update') {
        if (socket.data.isEmbed) {
          return next(new Error('Embeds are read-only'))
        }
        const roomId = socket.data.roomId
        const userKey = socket.data.userKey
        const username = socket.data.username
        if (kickedKeys.get(roomId)?.has(userKey) || (username && kickedKeys.get(roomId)?.has(`usr:${username}`))) {
          return next(new Error('Kicked'))
        }
        // Check if corresponding main socket is read-only
        const roomUserMap = roomUsers.get(roomId)
        if (roomUserMap) {
          for (const [sid, u] of roomUserMap.entries()) {
            if (u.userKey === userKey) {
              const mainSock = io.sockets.sockets.get(sid)
              if (mainSock && isUserReadOnly(roomId, mainSock)) {
                return next(new Error('Read-only access'))
              }
            }
          }
        }
      }
      return next()
    })
  })
}

// Debounced snapshot saving
function scheduleSnapshot(roomId) {
  const room = activeRooms.get(roomId)
  if (!room) return

  if (room.saveTimer) clearTimeout(room.saveTimer)
  room.lastActivity = Date.now()

  room.saveTimer = setTimeout(() => {
    try {
      if (!getRoom(roomId)) return // Room may have been deleted
      const update = Y.encodeStateAsUpdate(room.ydoc)
      saveSnapshot(roomId, Buffer.from(update))
      updateRoomActivity(roomId)
    } catch (err) {
      console.error(`Failed to save snapshot for room ${roomId}:`, err.message)
    }
  }, 3000)
}

// Hook into y-socket.io document lifecycle
ySocketIO.on('document-loaded', (ydoc) => {
  const roomId = ydoc.name || ydoc.guid

  const dbRoom = upsertRoom(roomId)

  try {
    const snapshot = loadSnapshot(roomId)
    if (snapshot) {
      Y.applyUpdate(ydoc, new Uint8Array(snapshot))
    }
  } catch (err) {
    console.error(`Failed to load snapshot for room ${roomId}:`, err.message)
  }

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
        language: dbRoom?.default_language || 'javascript',
      }])
      if (dbRoom?.mode && !yMeta.get('roomMode')) {
        yMeta.set('roomMode', dbRoom.mode)
      }
      if (dbRoom?.public_embed) {
        yMeta.set('publicEmbedEnabled', true)
      }
      yMeta.set('initialized', true)
    })

    try {
      const update = Y.encodeStateAsUpdate(ydoc)
      saveSnapshot(roomId, Buffer.from(update))
    } catch (err) {
      console.error(`Failed to save initial snapshot for room ${roomId}:`, err.message)
    }
  }

  // Keep SQLite rooms.mode / rooms.public_embed synced with yMeta
  yMeta.observe(() => {
    try {
      const mode = yMeta.get('roomMode')
      const embed = yMeta.get('publicEmbedEnabled')
      const updates = {}
      if (mode) updates.mode = mode
      if (embed !== undefined) updates.public_embed = !!embed
      if (Object.keys(updates).length > 0 && getRoom(roomId)) {
        updateRoom(roomId, updates)
      }
    } catch {}
  })

  activeRooms.set(roomId, { ydoc, saveTimer: null, lastActivity: Date.now() })

  ydoc.on('update', () => {
    scheduleSnapshot(roomId)
  })
})

ySocketIO.on('document-destroy', (ydoc) => {
  const roomId = ydoc.name || ydoc.guid
  const room = activeRooms.get(roomId)
  if (room) {
    if (room.saveTimer) clearTimeout(room.saveTimer)
    try {
      if (getRoom(roomId)) {
        const update = Y.encodeStateAsUpdate(ydoc)
        saveSnapshot(roomId, Buffer.from(update))
      }
    } catch (err) {
      console.error(`Failed to save final snapshot for room ${roomId}:`, err.message)
    }
    activeRooms.delete(roomId)
  }
})

function disconnectYjsForUser(roomId, userKey, username) {
  const nsp = io._nsps?.get(`/yjs|${roomId}`)
  if (!nsp) return
  for (const [, s] of nsp.sockets) {
    if (s.data?.userKey === userKey || (username && s.data?.username === username)) {
      s.disconnect(true)
    }
  }
}

function disconnectYjsEmbeds(roomId) {
  const nsp = io._nsps?.get(`/yjs|${roomId}`)
  if (!nsp) return
  for (const [, s] of nsp.sockets) {
    if (s.data?.isEmbed) {
      s.disconnect(true)
    }
  }
}

// ── Socket.IO events ──
io.on('connection', (socket) => {
  // ── Join room ──
  socket.on('join-room', async ({ roomId, username, password, color, sessionToken, initialMode }) => {
    if (!roomId || !username) {
      socket.emit('room-error', { message: 'Room ID and username are required' })
      return
    }
    if (roomId.length > 100 || username.length > 50) {
      socket.emit('room-error', { message: 'Input too long' })
      return
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(roomId)) {
      socket.emit('room-error', { message: 'Invalid room ID characters' })
      return
    }

    const cleanUsername = username.trim()
    const userKey = getUserKey(cleanUsername, sessionToken)

    if (kickedKeys.get(roomId)?.has(userKey) || kickedKeys.get(roomId)?.has(`usr:${cleanUsername}`)) {
      socket.emit('kicked', { message: 'You have been removed from this room by the host' })
      return
    }

    let room = getRoom(roomId)

    // Password check
    if (room?.password_hash) {
      const alreadyAuth = sessionToken && authorizedTokens.get(roomId)?.has(sessionToken)
      if (!alreadyAuth) {
        if (!password) {
          socket.emit('password-required', { roomId })
          return
        }
        const valid = await bcrypt.compare(password, room.password_hash)
        if (!valid) {
          socket.emit('password-invalid', { roomId, message: 'Incorrect room password' })
          return
        }
        if (sessionToken) {
          if (!authorizedTokens.has(roomId)) authorizedTokens.set(roomId, new Set())
          authorizedTokens.get(roomId).add(sessionToken)
        }
      }
    }

    // Max participants check (allow same sessionToken reconnect)
    if (room?.max_participants) {
      const currentUsers = roomUsers.get(roomId)
      if (currentUsers) {
        const isExisting = Array.from(currentUsers.values()).some(u => u.userKey === userKey)
        if (!isExisting && currentUsers.size >= room.max_participants) {
          socket.emit('room-error', { message: `Room is full (max ${room.max_participants} participants)` })
          return
        }
      }
    }

    if (!room) {
      room = upsertRoom(roomId, {
        name: roomId,
        mode: initialMode || 'pairing',
        host_session_id: sessionToken || null,
      })
    }

    socket.join(roomId)
    socket.data.roomId = roomId
    socket.data.username = cleanUsername
    socket.data.color = color
    socket.data.sessionToken = sessionToken || null
    socket.data.userKey = userKey

    if (!roomUsers.has(roomId)) roomUsers.set(roomId, new Map())

    // Determine host securely via sessionToken
    const dbHost = getRoomHost(roomId)
    let isHost = false

    if (dbHost?.host_session_id) {
      if (sessionToken && dbHost.host_session_id === sessionToken) {
        isHost = true
        roomHosts.set(roomId, socket.id)
      }
    } else if (dbHost?.username) {
      if (dbHost.username === cleanUsername) {
        isHost = true
        roomHosts.set(roomId, socket.id)
        if (sessionToken) claimRoomHost(roomId, cleanUsername, sessionToken)
      }
    } else if (!roomHosts.has(roomId)) {
      isHost = true
      roomHosts.set(roomId, socket.id)
      claimRoomHost(roomId, cleanUsername, sessionToken)
    }

    const isMuted = !isHost && (readOnlyKeys.get(roomId)?.has(userKey) || readOnlyKeys.get(roomId)?.has(`usr:${cleanUsername}`))
    const hasWriteAccess = isHost || teachingWriteKeys.get(roomId)?.has(userKey) || teachingWriteKeys.get(roomId)?.has(`usr:${cleanUsername}`) || false

    roomUsers.get(roomId).set(socket.id, {
      username: cleanUsername,
      color,
      readOnly: !!isMuted,
      hasWriteAccess,
      userKey,
      sessionToken: sessionToken || null,
    })

    upsertRoomParticipant(roomId, cleanUsername, isHost ? 'host' : 'participant', sessionToken)

    if (isHost) {
      socket.emit('host-assigned', { isHost: true })
    }
    if (isMuted) {
      socket.emit('readonly-changed', { readOnly: true })
    }

    const hostSid = roomHosts.get(roomId)
    const usersList = Array.from(roomUsers.get(roomId).entries()).map(([id, u]) => ({
      socketId: id,
      username: u.username,
      color: u.color,
      readOnly: !!u.readOnly,
      hasWriteAccess: !!u.hasWriteAccess,
      isHost: hostSid === id,
    }))

    socket.emit('room-joined', {
      roomId,
      isHost: hostSid === socket.id,
      readOnly: !!isMuted,
      hasWriteAccess,
      mode: room.mode || 'pairing',
      publicEmbedEnabled: !!room.public_embed,
      users: usersList,
      callUsers: Array.from(callParticipants.get(roomId)?.values() || []),
    })

    socket.to(roomId).emit('user-joined', {
      socketId: socket.id,
      username: cleanUsername,
      color,
      isHost,
    })
    broadcastRoomUsers(roomId)
    updateRoomActivity(roomId)
  })

  // ── Chat ──
  socket.on('chat:send', ({ message }) => {
    const roomId = socket.data.roomId
    if (!roomId || !message || typeof message !== 'string') return
    const sanitized = message.slice(0, 2000).trim()
    if (!sanitized) return

    const now = Date.now()
    socket.data.chatCount = socket.data.chatCount || 0
    socket.data.chatReset = socket.data.chatReset || now + 60000
    if (now > socket.data.chatReset) {
      socket.data.chatCount = 0
      socket.data.chatReset = now + 60000
    }
    if (socket.data.chatCount >= 30) {
      socket.emit('room-error', { message: 'Chat rate limit exceeded' })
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
    if (!roomId || socket.data.roomId !== roomId) return
    const messages = loadMessages(roomId, 200)
    socket.emit('chat:history', { messages })
  })

  // ── Host controls ──
  socket.on('host:kick', ({ targetSocketId }) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket)) return
    if (targetSocketId === socket.id) return

    const targetUser = roomUsers.get(roomId)?.get(targetSocketId)
    const targetSocket = io.sockets.sockets.get(targetSocketId)

    if (targetUser) {
      if (!kickedKeys.has(roomId)) kickedKeys.set(roomId, new Set())
      kickedKeys.get(roomId).add(targetUser.userKey)
      kickedKeys.get(roomId).add(`usr:${targetUser.username}`)
      disconnectYjsForUser(roomId, targetUser.userKey, targetUser.username)
    }

    if (targetSocket) {
      targetSocket.emit('kicked', { message: 'You have been removed from the room by the host' })
      targetSocket.leave(roomId)
      targetSocket.data.roomId = null
    }
    roomUsers.get(roomId)?.delete(targetSocketId)
    callParticipants.get(roomId)?.delete(targetSocketId)
    io.to(roomId).emit('webrtc:user-left', { socketId: targetSocketId })
    io.to(roomId).emit('user-left', { socketId: targetSocketId, username: targetUser?.username })
    broadcastRoomUsers(roomId)
  })

  socket.on('host:set-readonly', ({ targetSocketId, readOnly }) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket)) return

    const user = roomUsers.get(roomId)?.get(targetSocketId)
    if (user) {
      user.readOnly = !!readOnly
      if (!readOnlyKeys.has(roomId)) readOnlyKeys.set(roomId, new Set())
      if (readOnly) readOnlyKeys.get(roomId).add(user.userKey)
      else readOnlyKeys.get(roomId).delete(user.userKey)

      io.to(targetSocketId).emit('readonly-changed', { readOnly: !!readOnly })
      io.to(roomId).emit('user-updated', { socketId: targetSocketId, readOnly: !!readOnly })
      broadcastRoomUsers(roomId)
    }
  })

  socket.on('host:grant-write', ({ targetSocketId, grant }) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket)) return

    const user = roomUsers.get(roomId)?.get(targetSocketId)
    if (user) {
      user.hasWriteAccess = !!grant
      if (!teachingWriteKeys.has(roomId)) teachingWriteKeys.set(roomId, new Set())
      if (grant) teachingWriteKeys.get(roomId).add(user.userKey)
      else teachingWriteKeys.get(roomId).delete(user.userKey)

      io.to(targetSocketId).emit('write-access-changed', { hasWriteAccess: !!grant })
      broadcastRoomUsers(roomId)
    }
  })

  socket.on('host:transfer', ({ targetSocketId }) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket)) return
    const targetUser = roomUsers.get(roomId)?.get(targetSocketId)
    if (!targetUser) return

    roomHosts.set(roomId, targetSocketId)
    targetUser.readOnly = false
    targetUser.hasWriteAccess = true
    transferRoomHost(roomId, targetUser.username, targetUser.sessionToken)

    io.to(targetSocketId).emit('host-assigned', { isHost: true })
    socket.emit('host-assigned', { isHost: false })
    io.to(roomId).emit('host-changed', { newHostSocketId: targetSocketId, newHostUsername: targetUser.username })
    broadcastRoomUsers(roomId)
  })

  socket.on('host:force-spotlight', ({ clientId }) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket)) return
    io.to(roomId).emit('force-spotlight', { clientId, fromUsername: socket.data.username })
  })

  socket.on('host:set-mode', ({ mode }) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket)) return
    if (!['pairing', 'teaching', 'interview', 'exam'].includes(mode)) return
    updateRoom(roomId, { mode })
    const active = activeRooms.get(roomId)
    if (active) {
      active.ydoc.getMap('metadata').set('roomMode', mode)
    }
    io.to(roomId).emit('room:mode-changed', { mode })
  })

  socket.on('host:set-embed', ({ enabled }) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket)) return
    updateRoom(roomId, { public_embed: !!enabled })
    const active = activeRooms.get(roomId)
    if (active) {
      active.ydoc.getMap('metadata').set('publicEmbedEnabled', !!enabled)
    }
    if (!enabled) {
      disconnectYjsEmbeds(roomId)
    }
    io.to(roomId).emit('room:embed-changed', { enabled: !!enabled })
  })

  socket.on('host:delete-room', () => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket)) return

    const active = activeRooms.get(roomId)
    if (active?.saveTimer) clearTimeout(active.saveTimer)
    activeRooms.delete(roomId)

    io.to(roomId).emit('room-deleted', { message: 'Room has been deleted by the host' })
    const sockets = io.sockets.adapter.rooms.get(roomId)
    if (sockets) {
      for (const sid of sockets) {
        const s = io.sockets.sockets.get(sid)
        if (s) {
          s.leave(roomId)
          s.data.roomId = null
        }
      }
    }
    const yjsNsp = io._nsps?.get(`/yjs|${roomId}`)
    if (yjsNsp) yjsNsp.disconnectSockets(true)

    roomUsers.delete(roomId)
    roomHosts.delete(roomId)
    readOnlyKeys.delete(roomId)
    teachingWriteKeys.delete(roomId)
    kickedKeys.delete(roomId)
    authorizedTokens.delete(roomId)
    callParticipants.delete(roomId)
    deleteRoom(roomId)
  })

  // ── Spotlight request (non-host) ──
  socket.on('spotlight:request', ({ clientId }) => {
    const roomId = socket.data.roomId
    if (!roomId || !clientId) return
    socket.to(roomId).emit('spotlight:request', {
      username: socket.data.username,
      clientId,
    })
  })

  // ── Ping ──
  socket.on('ping:send', ({ targetClientId }) => {
    const roomId = socket.data.roomId
    if (!roomId || !targetClientId) return

    const now = Date.now()
    let bucket = pingBuckets.get(socket.id)
    if (!bucket || now > bucket.resetTime) {
      bucket = { count: 0, resetTime: now + 5000 }
      pingBuckets.set(socket.id, bucket)
    }
    if (bucket.count >= 1) {
      socket.emit('room-error', { message: 'Ping rate limit exceeded (wait 5s)' })
      return
    }
    bucket.count++

    io.to(roomId).emit('ping:receive', {
      targetClientId,
      fromUsername: socket.data.username,
    })
  })

  // ── Code execution ──
  socket.on('execute', async ({ code, language, stdin }, callback) => {
    const sendResult = (resultObj) => {
      if (typeof callback === 'function') callback(resultObj)
      else socket.emit('execution-result', resultObj)
    }

    const roomId = socket.data.roomId
    if (!roomId) {
      sendResult({ error: 'Not in a room', stdout: '', stderr: 'Not connected to a room', exitCode: 1, executionTime: 0 })
      return
    }

    if (isUserReadOnly(roomId, socket)) {
      sendResult({ error: 'Read-only access', stdout: '', stderr: 'Execution disabled in read-only mode.', exitCode: 1, executionTime: 0 })
      return
    }

    const now = Date.now()
    let bucket = executionBuckets.get(roomId)
    if (!bucket || now > bucket.resetTime) {
      bucket = { count: 0, resetTime: now + 60000 }
      executionBuckets.set(roomId, bucket)
    }
    if (bucket.count >= 15) {
      sendResult({
        error: 'Rate limit exceeded. Try again in a minute.',
        stdout: '',
        stderr: 'Rate limit: max 15 executions per minute per room.',
        exitCode: 1,
        executionTime: 0,
      })
      return
    }
    bucket.count++

    const result = await executeCode({ code, language, stdin: stdin || '' })
    sendResult(result)
  })

  // ── Checkpoints ──
  socket.on('checkpoint:save', ({ label }) => {
    const roomId = socket.data.roomId
    if (!roomId) {
      socket.emit('checkpoint:error', { message: 'Room session not found' })
      return
    }
    if (isUserReadOnly(roomId, socket)) {
      socket.emit('checkpoint:error', { message: 'Read-only participants cannot create checkpoints' })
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
      const saveLabel = (label && label.trim()) ? label.trim().slice(0, 100) : 'Manual save'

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
    if (!roomId || socket.data.roomId !== roomId) return
    const checkpoints = loadCheckpoints(roomId)
    socket.emit('checkpoint:list', { checkpoints })
  })

  socket.on('checkpoint:restore', ({ checkpointId }) => {
    const roomId = socket.data.roomId
    if (!roomId) return
    if (isUserReadOnly(roomId, socket)) {
      socket.emit('checkpoint:error', { message: 'Read-only participants cannot restore checkpoints' })
      return
    }

    const snapshot = loadCheckpointSnapshot(checkpointId)
    const roomData = activeRooms.get(roomId)

    if (snapshot && roomData) {
      const tempDoc = new Y.Doc()
      Y.applyUpdate(tempDoc, new Uint8Array(snapshot))

      roomData.ydoc.transact(() => {
        const currentFileTree = roomData.ydoc.getArray('fileTree')
        currentFileTree.delete(0, currentFileTree.length)
        currentFileTree.push(tempDoc.getArray('fileTree').toArray())

        const currentFiles = roomData.ydoc.getMap('files')
        for (const key of Array.from(currentFiles.keys())) {
          currentFiles.delete(key)
        }
        const tempFiles = tempDoc.getMap('files')
        for (const [key, yText] of tempFiles.entries()) {
          const newText = new Y.Text(yText.toString())
          currentFiles.set(key, newText)
        }
      })

      io.to(roomId).emit('checkpoint:restored', { checkpointId, byUsername: socket.data.username })
    }
  })

  socket.on('checkpoint:preview', ({ checkpointId }) => {
    const roomId = socket.data.roomId
    if (!roomId || !checkpointId) return
    const snapshot = loadCheckpointSnapshot(checkpointId)
    if (!snapshot) return
    const tempDoc = new Y.Doc()
    Y.applyUpdate(tempDoc, new Uint8Array(snapshot))
    const tree = tempDoc.getArray('fileTree').toArray()
    const filesMap = tempDoc.getMap('files')
    const previewFiles = tree
      .filter(f => f.type === 'file')
      .map(f => ({
        id: f.id,
        name: f.name,
        language: f.language || 'plaintext',
        content: filesMap.get(f.id)?.toString() || '',
      }))
    socket.emit('checkpoint:preview', { checkpointId, files: previewFiles })
  })

  // ── Notes Hub (Shared, Personal, Host Private) ──
  socket.on('notes:list', () => {
    const roomId = socket.data.roomId
    if (!roomId) return
    const isHost = isSocketHost(socket)
    const notes = listNotes(roomId, socket.data.username, isHost)
    socket.emit('notes:list', notes)
  })

  socket.on('notes:save', ({ id, scope, title, content }) => {
    const roomId = socket.data.roomId
    if (!roomId) return
    if (!['shared', 'personal', 'host_private'].includes(scope)) return

    const isHost = isSocketHost(socket)
    if (scope === 'host_private' && !isHost) {
      socket.emit('room-error', { message: 'Only the host can modify private host notes' })
      return
    }
    if (scope === 'shared' && isUserReadOnly(roomId, socket)) {
      socket.emit('room-error', { message: 'Read-only participants cannot edit shared notes' })
      return
    }

    const noteId = id || uuidv4()
    const existing = getNoteById(noteId)
    if (existing) {
      if (existing.room_id !== roomId) return
      if (existing.scope === 'personal' && existing.owner_username !== socket.data.username) return
      if (existing.scope === 'host_private' && !isHost) return
    }

    const saved = upsertNote({
      id: noteId,
      roomId,
      scope,
      ownerUsername: scope === 'personal' ? socket.data.username : null,
      title: (title || 'Untitled Note').slice(0, 120),
      content: String(content || '').slice(0, 50000),
      updatedBy: socket.data.username,
    })

    if (scope === 'shared') {
      io.to(roomId).emit('notes:updated', { scope, note: saved })
    } else {
      socket.emit('notes:updated', { scope, note: saved })
    }
  })

  socket.on('notes:delete', ({ id }) => {
    const roomId = socket.data.roomId
    if (!roomId || !id) return
    const existing = getNoteById(id)
    if (!existing || existing.room_id !== roomId) return

    const isHost = isSocketHost(socket)
    if (existing.scope === 'host_private' && !isHost) return
    if (existing.scope === 'personal' && existing.owner_username !== socket.data.username) return
    if (existing.scope === 'shared' && isUserReadOnly(roomId, socket)) return

    deleteNoteById(id, roomId)
    if (existing.scope === 'shared') {
      io.to(roomId).emit('notes:deleted', { id, scope: existing.scope })
    } else {
      socket.emit('notes:deleted', { id, scope: existing.scope })
    }
  })

  // ── Live Interview Suite ──
  socket.on('interview:get', () => {
    const roomId = socket.data.roomId
    if (!roomId) return
    const isHost = isSocketHost(socket)
    const state = getInterviewState(roomId, isHost)
    socket.emit('interview:state', state)
  })

  socket.on('interview:update-evaluation', (payload) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket)) return
    const state = updateInterviewEvaluation(roomId, payload || {})
    socket.emit('interview:state', state)
  })

  socket.on('interview:push-prompt', ({ prompt, loadIntoEditor }) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket)) return
    const state = setInterviewPrompt(roomId, prompt || null)

    // Optionally create/update a file in Yjs workspace with starter code
    if (loadIntoEditor && prompt?.starterCode != null) {
      const active = activeRooms.get(roomId)
      if (active) {
        const ydoc = active.ydoc
        const yFileTree = ydoc.getArray('fileTree')
        const yFiles = ydoc.getMap('files')
        const ext = prompt.language === 'python' ? 'py' : prompt.language === 'typescript' ? 'ts' : prompt.language === 'cpp' ? 'cpp' : prompt.language === 'c' ? 'c' : 'js'
        const fileName = `interview_task.${ext}`
        ydoc.transact(() => {
          const existing = yFileTree.toArray().find(f => f.name === fileName)
          if (existing) {
            const yText = yFiles.get(existing.id)
            if (yText) {
              yText.delete(0, yText.length)
              yText.insert(0, prompt.starterCode)
            }
          } else {
            const fileId = Math.random().toString(36).substring(2, 9)
            const yText = new Y.Text(prompt.starterCode)
            yFiles.set(fileId, yText)
            yFileTree.push([{ id: fileId, name: fileName, type: 'file', parentId: null, language: prompt.language || 'javascript' }])
          }
        })
      }
    }

    io.to(roomId).emit('interview:prompt-updated', { activePrompt: state.activePrompt })
  })

  socket.on('interview:timer', ({ action, duration }) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket)) return
    const state = updateInterviewTimer(roomId, action, duration)
    io.to(roomId).emit('interview:timer-updated', {
      timerDuration: state.timerDuration,
      timerRemaining: state.timerRemaining,
      timerRunning: state.timerRunning,
    })
  })

  socket.on('interview:run-prompt-tests', async ({ code, language }) => {
    const roomId = socket.data.roomId
    if (!roomId) return
    const state = getInterviewState(roomId, false)
    const testCases = state.activePrompt?.testCases || []
    if (testCases.length === 0) {
      socket.emit('interview:test-results', { error: 'No test cases configured for active prompt', results: [] })
      return
    }
    const res = await runTestCases({ code, language, testCases, includeHiddenDetails: isSocketHost(socket) })
    io.to(roomId).emit('interview:test-results', { ...res, ranBy: socket.data.username })
  })

  socket.on('interview:paste-attempt', ({ fileName }) => {
    const roomId = socket.data.roomId
    if (!roomId) return
    logProctorEvent(roomId, socket.data.username || 'Candidate', 'paste_attempt', `File: ${fileName || 'editor'}`)
    const hostSid = roomHosts.get(roomId)
    if (hostSid) {
      io.to(hostSid).emit('interview:paste-alert', {
        username: socket.data.username,
        fileName,
        timestamp: new Date().toISOString(),
      })
    }
  })

  // ── WebRTC Live Audio/Video/Screen Signaling ──
  socket.on('webrtc:join', ({ audio = true, video = false, screen = false }) => {
    const roomId = socket.data.roomId
    if (!roomId) return
    if (!callParticipants.has(roomId)) callParticipants.set(roomId, new Map())
    const participant = {
      socketId: socket.id,
      username: socket.data.username,
      color: socket.data.color,
      audio: !!audio,
      video: !!video,
      screen: !!screen,
    }
    const existingPeers = Array.from(callParticipants.get(roomId).values()).filter(p => p.socketId !== socket.id)
    callParticipants.get(roomId).set(socket.id, participant)

    socket.emit('webrtc:peers', { peers: existingPeers })
    socket.to(roomId).emit('webrtc:user-joined', participant)
  })

  socket.on('webrtc:leave', () => {
    const roomId = socket.data.roomId
    if (!roomId) return
    callParticipants.get(roomId)?.delete(socket.id)
    socket.to(roomId).emit('webrtc:user-left', { socketId: socket.id })
  })

  socket.on('webrtc:offer', ({ targetSocketId, offer }) => {
    const roomId = socket.data.roomId
    if (!roomId || !targetSocketId || !offer) return
    io.to(targetSocketId).emit('webrtc:offer', {
      fromSocketId: socket.id,
      username: socket.data.username,
      color: socket.data.color,
      offer,
    })
  })

  socket.on('webrtc:answer', ({ targetSocketId, answer }) => {
    const roomId = socket.data.roomId
    if (!roomId || !targetSocketId || !answer) return
    io.to(targetSocketId).emit('webrtc:answer', {
      fromSocketId: socket.id,
      answer,
    })
  })

  socket.on('webrtc:ice-candidate', ({ targetSocketId, candidate }) => {
    const roomId = socket.data.roomId
    if (!roomId || !targetSocketId || !candidate) return
    io.to(targetSocketId).emit('webrtc:ice-candidate', {
      fromSocketId: socket.id,
      candidate,
    })
  })

  socket.on('webrtc:media-state', ({ audio, video, screen }) => {
    const roomId = socket.data.roomId
    if (!roomId) return
    const p = callParticipants.get(roomId)?.get(socket.id)
    if (p) {
      if (audio !== undefined) p.audio = !!audio
      if (video !== undefined) p.video = !!video
      if (screen !== undefined) p.screen = !!screen
      socket.to(roomId).emit('webrtc:media-state', {
        socketId: socket.id,
        audio: p.audio,
        video: p.video,
        screen: p.screen,
      })
    }
  })

  // ── Exam Section ──
  const broadcastExamState = (roomId) => {
    const roomUserMap = roomUsers.get(roomId)
    if (!roomUserMap) return
    const hostSid = roomHosts.get(roomId)
    for (const [sid, u] of roomUserMap.entries()) {
      io.to(sid).emit('exam:state', getExamState(roomId, u.username, sid === hostSid))
    }
  }

  socket.on('exam:get', () => {
    const roomId = socket.data.roomId
    if (!roomId) return
    const isHost = isSocketHost(socket)
    const state = getExamState(roomId, socket.data.username, isHost)
    socket.emit('exam:state', state)
    if (isHost) {
      socket.emit('exam:dashboard', getExamDashboardData(roomId))
    }
  })

  socket.on('exam:configure', (payload) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket)) return
    configureExam(roomId, payload || {})
    broadcastExamState(roomId)
  })

  socket.on('exam:upsert-question', (question) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket)) return
    const q = { ...question, id: question.id || uuidv4() }
    upsertExamQuestion(roomId, q)
    broadcastExamState(roomId)
  })

  socket.on('exam:delete-question', ({ questionId }) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket) || !questionId) return
    deleteExamQuestion(roomId, questionId)
    broadcastExamState(roomId)
  })

  socket.on('exam:lifecycle', ({ action }) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket)) return
    if (!['start', 'pause', 'end', 'reset', 'release-results'].includes(action)) return
    setExamLifecycle(roomId, action)
    broadcastExamState(roomId)
    if (action === 'end') {
      io.to(roomId).emit('exam:ended', { message: 'Exam has ended' })
    }
  })

  socket.on('exam:run-sample', async ({ questionId, code, language }) => {
    const roomId = socket.data.roomId
    if (!roomId || !questionId) return
    const rawQ = getRawExamQuestion(roomId, questionId)
    if (!rawQ || rawQ.type !== 'coding') return
    const isHost = isSocketHost(socket)
    const visibleTests = isHost ? rawQ.testCases : rawQ.testCases.filter(tc => !tc.isHidden)
    const res = await runTestCases({
      code,
      language: language || rawQ.language,
      testCases: visibleTests,
      includeHiddenDetails: isHost,
    })
    socket.emit('exam:sample-result', { questionId, ...res })
  })

  socket.on('exam:submit', async ({ questionId, code, language, selectedOption }) => {
    const roomId = socket.data.roomId
    if (!roomId || !questionId) return
    const username = socket.data.username
    const isHost = isSocketHost(socket)
    const examState = getExamState(roomId, username, isHost)

    if (!isHost && examState.exam.status !== 'active' && examState.exam.status !== 'draft') {
      if (examState.exam.status === 'ended') {
        socket.emit('room-error', { message: 'Exam has ended; submissions are closed' })
        return
      }
      if (examState.exam.status === 'paused') {
        socket.emit('room-error', { message: 'Exam is currently paused' })
        return
      }
    }

    const rawQ = getRawExamQuestion(roomId, questionId)
    if (!rawQ) return

    let score = 0
    let passedTests = 0
    let totalTests = 0
    let testResults = []

    if (rawQ.type === 'mcq') {
      totalTests = 1
      const correct = Number(selectedOption) === Number(rawQ.correct_option)
      passedTests = correct ? 1 : 0
      score = correct ? rawQ.points : 0
      testResults = [{ id: 'mcq', passed: correct }]
    } else {
      const testCases = rawQ.testCases || []
      totalTests = testCases.length
      if (totalTests > 0) {
        const evalRes = await runTestCases({
          code: code || '',
          language: language || rawQ.language,
          testCases,
          includeHiddenDetails: isHost || examState.exam.resultsReleased,
        })
        passedTests = evalRes.passed
        testResults = evalRes.results
        score = Math.round((passedTests / totalTests) * rawQ.points)
      } else {
        score = (code || '').trim() ? rawQ.points : 0
      }
    }

    saveExamSubmission({
      id: uuidv4(),
      roomId,
      questionId,
      username,
      sessionToken: socket.data.sessionToken,
      answerCode: code || '',
      language: language || rawQ.language,
      selectedOption: selectedOption ?? null,
      score,
      maxScore: rawQ.points,
      passedTests,
      totalTests,
      testResults,
    })

    const updated = getExamState(roomId, username, isHost)
    socket.emit('exam:state', updated)
    socket.emit('exam:submitted', { questionId, passedTests, totalTests, score, maxScore: rawQ.points })

    const hostSid = roomHosts.get(roomId)
    if (hostSid) {
      io.to(hostSid).emit('exam:dashboard', getExamDashboardData(roomId))
    }
  })

  socket.on('exam:proctor-event', ({ eventType, details }) => {
    const roomId = socket.data.roomId
    if (!roomId || isSocketHost(socket)) return
    const allowed = ['tab_switch', 'window_blur', 'paste_attempt', 'fullscreen_exit']
    if (!allowed.includes(eventType)) return

    logProctorEvent(roomId, socket.data.username, eventType, String(details || '').slice(0, 200))
    const hostSid = roomHosts.get(roomId)
    if (hostSid) {
      io.to(hostSid).emit('exam:proctor-alert', {
        username: socket.data.username,
        eventType,
        details,
        created_at: new Date().toISOString(),
      })
      io.to(hostSid).emit('exam:dashboard', getExamDashboardData(roomId))
    }
  })

  socket.on('exam:dashboard', () => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket)) return
    socket.emit('exam:dashboard', getExamDashboardData(roomId))
  })

  socket.on('exam:manual-grade', ({ submissionId, score }) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket) || !submissionId) return
    gradeExamSubmissionManual(roomId, submissionId, score)
    socket.emit('exam:dashboard', getExamDashboardData(roomId))
    broadcastExamState(roomId)
  })

  // ── Assignments Workflow ──
  const broadcastAssignments = (roomId) => {
    const roomUserMap = roomUsers.get(roomId)
    if (!roomUserMap) return
    const hostSid = roomHosts.get(roomId)
    for (const [sid, u] of roomUserMap.entries()) {
      io.to(sid).emit('assignments:list', listAssignments(roomId, u.username, sid === hostSid))
    }
  }

  socket.on('assignments:list', () => {
    const roomId = socket.data.roomId
    if (!roomId) return
    socket.emit('assignments:list', listAssignments(roomId, socket.data.username, isSocketHost(socket)))
  })

  socket.on('assignments:upsert', (payload) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket)) return
    upsertAssignment(roomId, { ...(payload || {}), createdBy: socket.data.username })
    broadcastAssignments(roomId)
  })

  socket.on('assignments:delete', ({ assignmentId }) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket) || !assignmentId) return
    deleteAssignment(roomId, assignmentId)
    broadcastAssignments(roomId)
  })

  socket.on('assignments:submit', ({ assignmentId, files, notes }) => {
    const roomId = socket.data.roomId
    if (!roomId || !assignmentId) return
    submitAssignment({
      roomId,
      assignmentId,
      username: socket.data.username,
      files: Array.isArray(files) ? files : [],
      notes: notes || '',
    })
    broadcastAssignments(roomId)
    socket.emit('assignments:submitted', { assignmentId })
  })

  socket.on('assignments:grade', ({ submissionId, score, feedback }) => {
    const roomId = socket.data.roomId
    if (!roomId || !isSocketHost(socket) || !submissionId) return
    gradeAssignmentSubmission({
      roomId,
      submissionId,
      score,
      feedback,
      gradedBy: socket.data.username,
    })
    broadcastAssignments(roomId)
  })

  // ── Disconnect ──
  socket.on('disconnect', () => {
    const roomId = socket.data.roomId
    if (!roomId) return

    roomUsers.get(roomId)?.delete(socket.id)

    if (callParticipants.get(roomId)?.has(socket.id)) {
      callParticipants.get(roomId).delete(socket.id)
      socket.to(roomId).emit('webrtc:user-left', { socketId: socket.id })
    }

    socket.to(roomId).emit('user-left', {
      socketId: socket.id,
      username: socket.data.username,
    })

    if (roomHosts.get(roomId) === socket.id) {
      const remaining = roomUsers.get(roomId)
      if (remaining && remaining.size > 0) {
        // Keep DB host if owner simply refreshed, or transfer to next online participant only if explicit?
        // Assign temporary in-memory socket host if owner left, without erasing original host_session_id unless transferred
        const [newHostSid, newHostUser] = remaining.entries().next().value
        roomHosts.set(roomId, newHostSid)
        io.to(newHostSid).emit('host-assigned', { isHost: true })
        io.to(roomId).emit('host-changed', { newHostSocketId: newHostSid, newHostUsername: newHostUser.username })
      } else {
        roomHosts.delete(roomId)
      }
    }

    if (roomUsers.get(roomId)?.size === 0) {
      roomUsers.delete(roomId)
    } else {
      broadcastRoomUsers(roomId)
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
  try {
    const { name, password, maxParticipants, defaultLanguage, mode, sessionToken, username } = req.body

    const baseSlug = name?.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 40)
    const suffix = Math.random().toString(36).substring(2, 6)
    const roomId = baseSlug ? `${baseSlug}-${suffix}` : Math.random().toString(36).substring(2, 9)

    let passwordHash = null
    if (password && String(password).trim()) {
      passwordHash = await bcrypt.hash(String(password), 10)
    }

    const safeMode = ['pairing', 'teaching', 'interview', 'exam'].includes(mode) ? mode : 'pairing'

    upsertRoom(roomId, {
      name: (name && String(name).trim()) || roomId,
      password_hash: passwordHash,
      max_participants: Math.max(2, Math.min(100, parseInt(maxParticipants, 10) || 10)),
      default_language: defaultLanguage || 'javascript',
      host_session_id: sessionToken || null,
      mode: safeMode,
    })

    if (sessionToken) {
      if (!authorizedTokens.has(roomId)) authorizedTokens.set(roomId, new Set())
      authorizedTokens.get(roomId).add(sessionToken)
      if (username) {
        upsertRoomParticipant(roomId, username, 'host', sessionToken)
      }
    }

    res.json({ roomId, name: (name && String(name).trim()) || roomId, mode: safeMode, hasPassword: !!passwordHash })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Get room info
app.get('/api/rooms/:roomId', (req, res) => {
  const room = getRoom(req.params.roomId)
  if (!room) return res.status(404).json({ error: 'Room not found' })

  res.json({
    id: room.id,
    name: room.name,
    mode: room.mode || 'pairing',
    hasPassword: !!room.password_hash,
    publicEmbedEnabled: isEmbedEnabledForRoom(room.id),
    maxParticipants: room.max_participants,
    defaultLanguage: room.default_language,
    createdAt: room.created_at_iso || room.created_at,
    lastActive: room.last_active_iso || room.last_active,
  })
})

// Verify room password before connecting Yjs
app.post('/api/rooms/:roomId/verify-password', async (req, res) => {
  const room = getRoom(req.params.roomId)
  if (!room) return res.status(404).json({ error: 'Room not found' })
  if (!room.password_hash) return res.json({ valid: true })

  const { password, sessionToken } = req.body || {}
  if (sessionToken && authorizedTokens.get(room.id)?.has(sessionToken)) {
    return res.json({ valid: true })
  }
  if (!password) return res.status(401).json({ valid: false, error: 'Password required' })

  const valid = await bcrypt.compare(String(password), room.password_hash)
  if (!valid) return res.status(401).json({ valid: false, error: 'Incorrect password' })

  if (sessionToken) {
    if (!authorizedTokens.has(room.id)) authorizedTokens.set(room.id, new Set())
    authorizedTokens.get(room.id).add(sessionToken)
  }
  res.json({ valid: true })
})

// Embed check (actually validates room existence & publicEmbedEnabled)
const embedLimiter = rateLimit({ windowMs: 60 * 1000, max: 100, standardHeaders: true, legacyHeaders: false })
app.get('/api/rooms/:roomId/embed', embedLimiter, (req, res) => {
  const room = getRoom(req.params.roomId)
  if (!room) return res.status(404).json({ enabled: false, error: 'Room not found' })
  const enabled = isEmbedEnabledForRoom(req.params.roomId)
  if (!enabled) return res.status(403).json({ enabled: false, error: 'Embed is disabled by host' })
  res.json({ success: true, enabled: true, name: room.name })
})

// Fork a room
app.post('/api/rooms/:roomId/fork', async (req, res) => {
  const sourceRoomId = req.params.roomId
  let sourceYdoc = activeRooms.get(sourceRoomId)?.ydoc

  if (!sourceYdoc) {
    const snapshot = loadSnapshot(sourceRoomId)
    if (!snapshot) return res.status(404).json({ error: 'Room not found or empty' })
    sourceYdoc = new Y.Doc()
    Y.applyUpdate(sourceYdoc, new Uint8Array(snapshot))
  }

  const newRoomId = `${sourceRoomId.slice(0, 30)}-fork-${Math.random().toString(36).substring(2, 6)}`
  const newYdoc = new Y.Doc()
  const sourceFileTree = sourceYdoc.getArray('fileTree')
  const sourceFiles = sourceYdoc.getMap('files')

  newYdoc.transact(() => {
    const newFileTree = newYdoc.getArray('fileTree')
    const newFiles = newYdoc.getMap('files')
    newFileTree.push(sourceFileTree.toArray())

    sourceFileTree.toArray().forEach(item => {
      if (item.type === 'file') {
        const yTextSource = sourceFiles.get(item.id)
        if (yTextSource) {
          newFiles.set(item.id, new Y.Text(yTextSource.toString()))
        }
      }
    })

    const sourceMeta = sourceYdoc.getMap('metadata')
    const newMeta = newYdoc.getMap('metadata')
    newMeta.set('roomMode', sourceMeta.get('roomMode') || 'pairing')
    newMeta.set('forkedFrom', sourceRoomId)
    newMeta.set('initialized', true)
  })

  const dbRoom = getRoom(sourceRoomId)
  const { username, sessionToken } = req.body || {}
  upsertRoom(newRoomId, {
    name: dbRoom ? `${dbRoom.name} (Fork)` : newRoomId,
    password_hash: null, // Forks start open so collaborator can join cleanly
    max_participants: dbRoom?.max_participants || 10,
    default_language: dbRoom?.default_language || 'javascript',
    host_session_id: sessionToken || null,
    mode: dbRoom?.mode || 'pairing',
  })

  const update = Y.encodeStateAsUpdate(newYdoc)
  saveSnapshot(newRoomId, Buffer.from(update))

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

// Remove session from user's history
app.delete('/api/users/:username/sessions/:roomId', (req, res) => {
  const { username, roomId } = req.params
  if (!username || !roomId) return res.status(400).json({ error: 'Username and roomId required' })
  try {
    removeRoomParticipant(roomId, username)
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Code execution REST endpoint (uses local real execution engine)
const executeLimiter = rateLimit({ windowMs: 60000, max: 20, standardHeaders: true, legacyHeaders: false })
app.post('/api/execute', executeLimiter, async (req, res) => {
  const { code, language, stdin } = req.body || {}
  const result = await executeCode({ code, language, stdin: stdin || '' })
  if (result.error && result.error.startsWith('Unsupported language')) {
    return res.status(400).json(result)
  }
  res.json(result)
})

function isHttpHost(roomId, sessionToken) {
  if (!sessionToken) return false
  const dbHost = getRoomHost(roomId)
  if (dbHost?.host_session_id && dbHost.host_session_id === sessionToken) return true
  const hostSid = roomHosts.get(roomId)
  const hostUser = hostSid ? roomUsers.get(roomId)?.get(hostSid) : null
  return !!(hostUser?.sessionToken && hostUser.sessionToken === sessionToken)
}

// Extract text, summary, and structured/generated questions from uploaded file or pasted text
app.post('/api/rooms/:roomId/extract-document', upload.single('file'), async (req, res) => {
  try {
    const { roomId } = req.params
    if (!getRoom(roomId)) return res.status(404).json({ error: 'Room not found' })

    let rawText = ''
    let filename = req.body?.filename || 'pasted-material.txt'

    if (req.file) {
      filename = req.file.originalname || 'uploaded-document'
      rawText = await extractTextFromFile(req.file.buffer, filename, req.file.mimetype)
    } else if (req.body?.text) {
      rawText = String(req.body.text)
    } else {
      return res.status(400).json({ error: 'Upload a file (.pdf, .docx, .txt, .md, .csv, .json) or provide text' })
    }

    if (!rawText.trim()) {
      return res.status(422).json({ error: 'Could not extract readable text from this file (if it is a scanned image PDF, OCR is required).' })
    }

    const extracted = extractQuestionsFromText(rawText, filename)
    res.json({
      filename,
      rawText: rawText.slice(0, 50000),
      summary: extracted.summary,
      questions: extracted.questions,
      mode: extracted.mode,
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Upload a document directly into Notes Hub
app.post('/api/rooms/:roomId/notes/upload', upload.single('file'), async (req, res) => {
  try {
    const { roomId } = req.params
    if (!getRoom(roomId)) return res.status(404).json({ error: 'Room not found' })
    if (!req.file) return res.status(400).json({ error: 'File required' })

    const scope = ['shared', 'personal', 'host_private'].includes(req.body?.scope) ? req.body.scope : 'shared'
    const username = req.body?.username || 'Anonymous'
    const sessionToken = req.body?.sessionToken || ''
    const isHost = isHttpHost(roomId, sessionToken)

    if (scope === 'host_private' && !isHost) {
      return res.status(403).json({ error: 'Only the host can upload private host notes' })
    }

    const filename = req.file.originalname || 'note.txt'
    const rawText = await extractTextFromFile(req.file.buffer, filename, req.file.mimetype)
    if (!rawText.trim()) {
      return res.status(422).json({ error: 'No readable text found in uploaded document' })
    }

    const summaryMd = summarizeNotesText(rawText, filename)
    const note = upsertNote({
      id: uuidv4(),
      roomId,
      scope,
      ownerUsername: scope === 'personal' ? username : null,
      title: filename.replace(/\.[^.]+$/, ''),
      content: summaryMd.slice(0, 50000),
      updatedBy: username,
      sourceFilename: filename,
    })

    if (scope === 'shared') {
      io.to(roomId).emit('notes:updated', { scope, note })
    }

    res.json({ note, rawText: rawText.slice(0, 50000) })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Host imports extracted questions straight into Exam
app.post('/api/rooms/:roomId/exam/import-questions', (req, res) => {
  try {
    const { roomId } = req.params
    const { sessionToken, questions } = req.body || {}
    if (!getRoom(roomId)) return res.status(404).json({ error: 'Room not found' })
    if (!isHttpHost(roomId, sessionToken)) {
      return res.status(403).json({ error: 'Only the room host can import exam questions' })
    }
    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ error: 'No questions to import' })
    }

    questions.slice(0, 50).forEach((q, idx) => {
      upsertExamQuestion(roomId, {
        ...q,
        id: uuidv4(),
        orderIndex: idx,
      })
    })

    const roomUserMap = roomUsers.get(roomId)
    const hostSid = roomHosts.get(roomId)
    if (roomUserMap) {
      for (const [sid, u] of roomUserMap.entries()) {
        io.to(sid).emit('exam:state', getExamState(roomId, u.username, sid === hostSid))
      }
    }
    res.json({ imported: Math.min(questions.length, 50) })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Export Exam Gradebook CSV
app.get('/api/rooms/:roomId/exam/export-csv', (req, res) => {
  const { roomId } = req.params
  const sessionToken = req.query.sessionToken
  if (!getRoom(roomId)) return res.status(404).json({ error: 'Room not found' })
  if (!isHttpHost(roomId, sessionToken)) {
    return res.status(403).json({ error: 'Only the host can export gradebook CSV' })
  }
  const csv = exportExamCsv(roomId)
  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="exam-grades-${roomId}.csv"`)
  res.send(csv)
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
    if (Date.now() - room.lastActivity < 5 * 60 * 1000) {
      try {
        if (!getRoom(roomId)) continue
        const id = uuidv4()
        const snapshot = Y.encodeStateAsUpdate(room.ydoc)
        saveCheckpoint(id, roomId, Buffer.from(snapshot), 'Auto-save', 'system')
      } catch (err) {
        console.error(`Auto-checkpoint failed for ${roomId}:`, err.message)
      }
    }
  }
}, 5 * 60 * 1000)

// ── Exam auto-expiry checker (every 2s) ──
setInterval(() => {
  const db = getDb()
  const activeExams = db.prepare(`SELECT room_id, duration_minutes, started_at, paused_remaining_ms FROM exams WHERE status = 'active'`).all()
  for (const ex of activeExams) {
    const fullMs = (ex.duration_minutes || 30) * 60 * 1000
    const baseMs = ex.paused_remaining_ms != null ? ex.paused_remaining_ms : fullMs
    const remaining = baseMs - (Date.now() - ex.started_at)
    if (remaining <= 0) {
      setExamLifecycle(ex.room_id, 'end')
      const roomUserMap = roomUsers.get(ex.room_id)
      const hostSid = roomHosts.get(ex.room_id)
      if (roomUserMap) {
        for (const [sid, u] of roomUserMap.entries()) {
          io.to(sid).emit('exam:state', getExamState(ex.room_id, u.username, sid === hostSid))
        }
      }
      io.to(ex.room_id).emit('exam:ended', { message: 'Exam time expired' })
    }
  }
}, 2000)

// ── Graceful shutdown ──
process.on('SIGINT', () => {
  console.log('\n🛑 Shutting down...')
  for (const [roomId, room] of activeRooms) {
    try {
      if (getRoom(roomId)) {
        const update = Y.encodeStateAsUpdate(room.ydoc)
        saveSnapshot(roomId, Buffer.from(update))
      }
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

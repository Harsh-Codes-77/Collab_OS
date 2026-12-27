import { z } from 'zod'

const idStr = z.string().min(1).max(128)
const optIdStr = z.string().max(128).nullable().optional()
const optShortStr = z.string().max(500).nullable().optional()
const clientIdSchema = z.union([z.number().int(), z.string().min(1).max(128)])
const emptyOrObj = z.object({}).passthrough().optional()

const testCaseSchema = z.object({
  id: z.string().max(128).optional(),
  input: z.string().max(20_000).optional(),
  expectedOutput: z.string().max(20_000).optional(),
  isHidden: z.boolean().optional(),
}).passthrough()

export const SOCKET_SCHEMAS = {
  'join-room': z.object({
    roomId: z.string().min(1).max(100),
    username: z.string().min(1).max(50).optional(),
    password: z.string().max(200).optional(),
    color: z.string().max(32).optional(),
    sessionToken: optIdStr,
    initialMode: z.string().max(32).optional(),
    authToken: z.string().max(4096).nullable().optional(),
    guestToken: z.string().max(4096).nullable().optional(),
    clientId: z.union([z.number(), z.string().max(128)]).nullable().optional(),
  }),

  'chat:send': z.object({
    message: z.string().min(1).max(2000),
  }),

  'chat:history': z.object({
    roomId: z.string().min(1).max(100),
  }),

  'host:kick': z.object({
    targetSocketId: idStr,
  }),

  'host:set-readonly': z.object({
    targetSocketId: idStr,
    readOnly: z.boolean().optional(),
  }),

  'host:grant-write': z.object({
    targetSocketId: idStr,
    grant: z.boolean().optional(),
  }),

  'host:transfer': z.object({
    targetSocketId: idStr,
  }),

  'host:force-spotlight': z.object({
    clientId: clientIdSchema.nullable(),
  }),

  'host:focus-panel': z.object({
    panel: z.enum(['whiteboard', 'code', 'notes']).nullable(),
  }),

  'host:set-mode': z.object({
    mode: z.string().min(1).max(32),
  }),

  'host:set-embed': z.object({
    enabled: z.boolean(),
  }),

  'host:set-require-login': z.object({
    enabled: z.boolean(),
  }),

  'host:set-keep-records': z.object({
    keepRecords: z.boolean(),
  }),

  'host:delete-room': emptyOrObj,

  'spotlight:request': z.object({
    clientId: clientIdSchema,
  }),

  'ping:send': z.object({
    targetClientId: clientIdSchema,
  }),

  'execute': z.object({
    code: z.string().max(50_000),
    language: z.string().min(1).max(32),
    stdin: z.string().max(128_000).optional(),
  }),

  'checkpoint:save': z.object({
    label: z.string().max(200).optional(),
  }).optional(),

  'checkpoint:list': z.object({
    roomId: z.string().min(1).max(100),
  }),

  'checkpoint:restore': z.object({
    checkpointId: idStr,
  }),

  'checkpoint:preview': z.object({
    checkpointId: idStr,
  }),

  'notes:list': emptyOrObj,

  'notes:save': z.object({
    id: optIdStr,
    scope: z.string().min(1).max(32),
    title: z.string().max(200).optional(),
    content: z.string().max(50_000).optional(),
  }),

  'notes:delete': z.object({
    id: idStr,
  }),

  'interview:get': emptyOrObj,

  'interview:update-evaluation': z.object({
    candidateName: optShortStr,
    problemSolving: z.number().min(0).max(10).optional(),
    codeQuality: z.number().min(0).max(10).optional(),
    communication: z.number().min(0).max(10).optional(),
    edgeCases: z.number().min(0).max(10).optional(),
    recommendation: z.string().max(32).optional(),
    notes: z.string().max(10_000).optional(),
  }).passthrough(),

  'interview:push-prompt': z.object({
    prompt: z.object({
      id: optIdStr,
      title: z.string().max(300).optional(),
      description: z.string().max(20_000).optional(),
      language: z.string().max(32).optional(),
      starterCode: z.string().max(50_000).optional(),
      testCases: z.array(testCaseSchema).max(50).optional(),
    }).passthrough().nullable().optional(),
    loadIntoEditor: z.boolean().optional(),
  }),

  'interview:timer': z.object({
    action: z.enum(['start', 'pause', 'reset']),
    duration: z.number().int().min(10).max(86400).optional(),
  }),

  'interview:run-prompt-tests': z.object({
    code: z.string().max(50_000),
    language: z.string().min(1).max(32),
  }),

  'interview:paste-attempt': z.object({
    fileName: z.string().max(1000).optional(),
  }),

  'webrtc:join': z.object({
    audio: z.boolean().optional(),
    video: z.boolean().optional(),
    screen: z.boolean().optional(),
  }).optional(),

  'webrtc:leave': emptyOrObj,

  'webrtc:offer': z.object({
    targetSocketId: idStr,
    offer: z.record(z.string(), z.any()).refine((v) => JSON.stringify(v).length <= 65536, 'Offer too large'),
  }),

  'webrtc:answer': z.object({
    targetSocketId: idStr,
    answer: z.record(z.string(), z.any()).refine((v) => JSON.stringify(v).length <= 65536, 'Answer too large'),
  }),

  'webrtc:ice-candidate': z.object({
    targetSocketId: idStr,
    candidate: z.record(z.string(), z.any()).refine((v) => JSON.stringify(v).length <= 16384, 'ICE candidate too large'),
  }),

  'webrtc:media-state': z.object({
    audio: z.boolean().optional(),
    video: z.boolean().optional(),
    screen: z.boolean().optional(),
  }),

  'exam:get': emptyOrObj,

  'exam:configure': z.object({
    title: z.string().max(300).optional(),
    durationMinutes: z.number().int().min(1).max(600).optional(),
    proctoringEnabled: z.boolean().optional(),
    strictProctoring: z.boolean().optional(),
    resultsReleased: z.boolean().optional(),
    shuffleQuestions: z.boolean().optional(),
    attemptLimit: z.union([z.number().int().min(1).max(50), z.null()]).optional(),
  }).passthrough(),

  'exam:upsert-question': z.object({
    id: optIdStr,
    type: z.enum(['coding', 'mcq']).optional(),
    title: z.string().max(300).optional(),
    prompt: z.string().max(20_000).optional(),
    language: z.string().max(32).optional(),
    starterCode: z.string().max(50_000).optional(),
    options: z.array(z.string().max(2000)).max(12).optional(),
    correctOption: z.number().int().min(0).max(20).optional(),
    points: z.number().min(0).max(1000).optional(),
    testCases: z.array(testCaseSchema).max(50).optional(),
    orderIndex: z.number().int().min(0).max(500).optional(),
  }).passthrough(),

  'exam:delete-question': z.object({
    questionId: idStr,
  }),

  'exam:lifecycle': z.object({
    action: z.enum(['start', 'pause', 'end', 'reset', 'release-results']),
  }),

  'exam:run-sample': z.object({
    questionId: idStr,
    code: z.string().max(50_000).optional(),
    language: z.string().max(32).optional(),
  }),

  'exam:submit': z.object({
    questionId: idStr,
    code: z.string().max(50_000).optional(),
    language: z.string().max(32).optional(),
    selectedOption: z.union([z.number().int().min(0).max(50), z.null()]).optional(),
  }),

  'exam:save-draft': z.object({
    questionId: idStr,
    code: z.string().max(50_000),
    language: z.string().max(32).optional(),
  }),

  'exam:get-draft': z.object({
    questionId: idStr,
    targetUserId: optIdStr,
  }),

  'exam:proctor-event': z.object({
    eventType: z.string().min(1).max(64),
    details: z.string().max(1000).optional(),
  }),

  'exam:dashboard': emptyOrObj,

  'exam:manual-grade': z.object({
    submissionId: idStr,
    score: z.number().min(0).max(10000),
    reason: z.string().max(1000).optional(),
  }),

  'grade:request': z.object({
    targetType: z.enum(['exam', 'assignment']),
    submissionId: idStr,
    requestedScore: z.number().min(0).max(10000),
    reason: z.string().max(1000).optional(),
  }),

  'assignments:list': emptyOrObj,

  'assignments:upsert': z.object({
    id: optIdStr,
    title: z.string().min(1).max(300),
    description: z.string().max(20_000).optional(),
    dueAt: optShortStr,
    allowLate: z.boolean().optional(),
    includeAttachmentInKb: z.boolean().optional(),
    maxScore: z.number().min(1).max(10000).optional(),
  }).passthrough(),

  'assignments:delete': z.object({
    assignmentId: idStr,
  }),

  'assignments:submit': z.object({
    assignmentId: idStr,
    files: z.array(z.object({
      name: z.string().max(200),
      content: z.string().max(100_000),
    }).passthrough()).max(30).optional(),
    notes: z.string().max(10_000).optional(),
  }),

  'assignments:grade': z.object({
    submissionId: idStr,
    score: z.number().min(0).max(10000),
    feedback: z.string().max(5000).optional(),
  }),

  'assignments:reopen': z.object({
    submissionId: idStr,
  }),

  'squad:get': emptyOrObj,

  'squad:add-problem': z.object({
    groupId: idStr,
    title: z.string().min(1).max(300),
    prompt: z.string().max(20_000).optional(),
    language: z.string().max(32).optional(),
    starterCode: z.string().max(50_000).optional(),
    assignedTo: optShortStr,
  }),

  'squad:update-problem': z.object({
    groupId: idStr,
    problemId: idStr,
    status: z.string().max(32).optional(),
    assignedTo: optShortStr,
  }),

  'squad:delete-problem': z.object({
    groupId: idStr,
    problemId: idStr,
  }),

  'ai:ask': z.object({
    question: z.string().trim().min(1).max(2000),
    includeCode: z.boolean().default(false),
    language: z.string().trim().max(32).optional().default(''),
    fileId: optIdStr,
    mode: z.enum(['coding', 'class']).optional().default('coding'),
  }),

  'ai:cancel': emptyOrObj,

  'ai:set-policy': z.object({
    enabled: z.boolean(),
    hintsOnly: z.boolean(),
  }),

  'kb:list': emptyOrObj,

  'kb:delete': z.object({
    itemId: idStr,
  }),

  'kb:set-learn': z.object({
    enabled: z.boolean(),
  }),

  'kb:set-code-index': z.object({
    enabled: z.boolean(),
  }),

  'kb:set-file-excluded': z.object({
    fileId: idStr,
    excluded: z.boolean(),
  }),

  'kb:publish': z.object({
    itemId: idStr,
    title: z.string().trim().max(200).optional(),
    text: z.string().max(50_000).optional(),
    lines: z.array(z.object({
      id: optIdStr,
      text: z.string().trim().min(1).max(1000),
      timestamp: z.union([z.number(), z.string().max(64)]).optional(),
    })).max(200).optional(),
  }),

  'kb:voice-lines': z.object({
    lines: z.array(z.object({
      text: z.string().trim().min(1).max(1000),
      timestamp: z.union([z.number(), z.string().max(64)]).optional(),
    })).min(1).max(20),
    flush: z.boolean().optional(),
  }),

  'kb:voice-flush': emptyOrObj,

  'kb:voice-update': z.object({
    itemId: idStr,
    title: z.string().trim().max(200).optional(),
    text: z.string().max(50_000).optional(),
    lines: z.array(z.object({
      id: optIdStr,
      text: z.string().trim().min(1).max(1000),
      timestamp: z.union([z.number(), z.string().max(64)]).optional(),
    })).max(200).optional(),
  }),

  'kb:voice-publish': z.object({
    itemId: idStr,
    title: z.string().trim().max(200).optional(),
    text: z.string().max(50_000).optional(),
    lines: z.array(z.object({
      id: optIdStr,
      text: z.string().trim().min(1).max(1000),
      timestamp: z.union([z.number(), z.string().max(64)]).optional(),
    })).max(200).optional(),
  }),
}

function approxOversized(val, maxLen = 200_000) {
  if (typeof val === 'string') return val.length > maxLen
  return false
}

export function safeOn(socket, eventName, handler) {
  const schema = SOCKET_SCHEMAS[eventName]
  socket.on(eventName, async (...args) => {
    const maybeAck = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : null
    const rawPayload = maybeAck ? (args.length > 1 ? args[0] : undefined) : args[0]

    try {
      if (approxOversized(rawPayload)) {
        const errMsg = `Payload too large for ${eventName}`
        if (maybeAck) maybeAck({ error: errMsg, stdout: '', stderr: errMsg, exitCode: 1, executionTime: 0 })
        else socket.emit('room-error', { message: errMsg })
        return
      }

      let parsedPayload = rawPayload
      if (schema) {
        const res = schema.safeParse(rawPayload)
        if (!res.success) {
          const errMsg = `Invalid payload for ${eventName}`
          if (maybeAck) maybeAck({ error: errMsg, stdout: '', stderr: errMsg, exitCode: 1, executionTime: 0 })
          else socket.emit('room-error', { message: errMsg })
          return
        }
        parsedPayload = res.data ?? {}
      }

      await handler(parsedPayload, maybeAck)
    } catch (err) {
      console.error(`Socket handler error on "${eventName}":`, err?.message || err)
      const errMsg = 'Unexpected error processing request'
      try {
        if (maybeAck) maybeAck({ error: errMsg, stdout: '', stderr: errMsg, exitCode: 1, executionTime: 0 })
        else socket.emit('room-error', { message: errMsg })
      } catch {}
    }
  })
}

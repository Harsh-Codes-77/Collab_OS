import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import { startTestServer, connectSocket, createTempDbPath, cleanupDbFiles } from './helpers/testServer.js'

const TEST_JWT_SECRET = 'super-secret-test-jwt-key-32-chars-minimum!'
const TEST_ADMIN_PASS = 'AuditAdminPass!2026'

function extractCookies(res) {
  const setCookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean)
  const jar = {}
  for (const line of setCookies) {
    const [nv] = line.split(';')
    const eq = nv.indexOf('=')
    if (eq > 0) jar[nv.slice(0, eq).trim()] = decodeURIComponent(nv.slice(eq + 1).trim())
  }
  return { jar, headerString: Object.entries(jar).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ') }
}

async function setupUser(baseUrl, adminCookies, { username, email, password, role }) {
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email, password, role }),
  })
  const regJson = await reg.json()
  if (role === 'teacher') {
    await fetch(`${baseUrl}/api/admin/users/${regJson.user.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCookies.headerString,
        'X-CSRF-Token': adminCookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ status: 'active' }),
    })
  }
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: email, password, portalRole: role }),
  })
  return { user: regJson.user, cookies: extractCookies(login) }
}

describe('Prompt 4: Exam & grading integrity, private drafts, draft/expiry enforcement, attempt history, hidden tests, soft delete, checkpoint pruning & CSV sanitization', () => {
  const cleanups = []

  after(async () => {
    for (const fn of cleanups) await fn().catch(() => {})
  })

  it('1, 2, 3, 4, 5, 7 & 10. Private drafts, draft question hiding, active+timer enforcement, MCQ score hiding, attempt history, admin override lock, hidden test redaction, CSV formula sanitization', async () => {
    const dbPath = createTempDbPath('collabos-p4')
    cleanups.push(async () => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    cleanups.push(() => srv.stop())

    const adminLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    })
    const adminCookies = extractCookies(adminLogin)

    const prof = await setupUser(srv.baseUrl, adminCookies, {
      username: 'ExamProf', email: 'examprof@example.com', password: 'Password123!', role: 'teacher',
    })
    // Register student with formula injection username
    const stuA = await setupUser(srv.baseUrl, adminCookies, {
      username: '=CMD|calc!A0', email: 'stua@example.com', password: 'Password123!', role: 'student',
    })
    const stuB = await setupUser(srv.baseUrl, adminCookies, {
      username: 'StuBeta', email: 'stub@example.com', password: 'Password123!', role: 'student',
    })

    // Create exam room
    const roomRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: prof.cookies.headerString,
        'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'Integrity Exam', mode: 'exam' }),
    })
    const { roomId } = await roomRes.json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuASock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stuA.cookies.headerString } })
    const stuBSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stuB.cookies.headerString } })
    const adminSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: adminCookies.headerString } })
    cleanups.push(async () => { profSock.close(); stuASock.close(); stuBSock.close(); adminSock.close() })

    await Promise.all([
      new Promise((r) => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) }),
      new Promise((r) => { stuASock.once('room-joined', r); stuASock.emit('join-room', { roomId }) }),
      new Promise((r) => { stuBSock.once('room-joined', r); stuBSock.emit('join-room', { roomId }) }),
      new Promise((r) => { adminSock.once('room-joined', r); adminSock.emit('join-room', { roomId }) }),
    ])

    // Add coding question (with secret hidden test) and MCQ question
    const qCodingId = 'q-code-1'
    const qMcqId = 'q-mcq-1'
    profSock.emit('exam:upsert-question', {
      id: qCodingId,
      type: 'coding',
      title: 'Sum Two',
      prompt: 'Print a+b',
      language: 'javascript',
      starterCode: 'console.log(0)',
      points: 20,
      testCases: [
        { id: 't1', input: '1 2', expectedOutput: '3', isHidden: false },
        { id: 't2', input: 'SECRET_INPUT_42', expectedOutput: 'SECRET_OUTPUT_99', isHidden: true },
      ],
    })
    profSock.emit('exam:upsert-question', {
      id: qMcqId,
      type: 'mcq',
      title: 'MCQ Q',
      prompt: 'Pick 2',
      options: ['1', '2', '3'],
      correctOption: 1,
      points: 10,
    })
    await new Promise((r) => setTimeout(r, 150))

    // 2. While exam is still 'draft', student requesting exam:get MUST receive 0 questions!
    const draftState = await new Promise((resolve) => {
      stuASock.once('exam:state', resolve)
      stuASock.emit('exam:get')
    })
    assert.equal(draftState.exam.status, 'draft')
    assert.equal(draftState.questions.length, 0, 'Questions must NOT be sent to non-hosts while exam is draft')

    // 3. Submit & run-sample while 'draft' MUST be rejected
    const draftSubmitErr = await new Promise((resolve) => {
      const done = (v) => { stuASock.off('room-error', onErr); stuASock.off('exam:submitted', onSub); resolve(v) }
      const onErr = (e) => done(e.message)
      const onSub = () => done('SUBMITTED_UNEXPECTEDLY')
      stuASock.once('room-error', onErr)
      stuASock.once('exam:submitted', onSub)
      stuASock.emit('exam:submit', { questionId: qMcqId, selectedOption: 1 })
    })
    assert.match(draftSubmitErr, /active|draft|not started/i, 'Submit must be rejected while exam is draft')

    // Start the exam
    const startedPromise = new Promise((resolve) => stuASock.once('exam:state', resolve))
    profSock.emit('exam:lifecycle', { action: 'start' })
    const activeState = await startedPromise
    assert.equal(activeState.questions.length, 2, 'Questions become visible when exam is active')

    // 7. Hidden test case details must NOT leak to students
    const codingQ = activeState.questions.find((q) => q.id === qCodingId)
    const serializedQ = JSON.stringify(codingQ)
    assert.ok(!serializedQ.includes('SECRET_INPUT_42'), 'Hidden test input must never be sent to students')
    assert.ok(!serializedQ.includes('SECRET_OUTPUT_99'), 'Hidden test output must never be sent to students')

    // 1. Private per-student drafts: StuA saves draft, StuB cannot read it, Prof can!
    stuASock.emit('exam:save-draft', { questionId: qCodingId, code: 'STUDENT_A_PRIVATE_DRAFT', language: 'javascript' })
    await new Promise((r) => setTimeout(r, 150))

    const stuBCantRead = await new Promise((resolve) => {
      let leaked = false
      stuBSock.once('exam:draft', (d) => {
        if (JSON.stringify(d).includes('STUDENT_A_PRIVATE_DRAFT')) leaked = true
        resolve({ leaked })
      })
      stuBSock.once('room-error', () => resolve({ leaked: false, denied: true }))
      stuBSock.emit('exam:get-draft', { questionId: qCodingId, targetUserId: stuA.user.id })
    })
    assert.equal(stuBCantRead.leaked, false, 'Student B must never read Student A private exam draft')

    const profDash = await new Promise((resolve) => {
      profSock.once('exam:dashboard', resolve)
      profSock.emit('exam:dashboard')
    })
    assert.ok(JSON.stringify(profDash.drafts || []).includes('STUDENT_A_PRIVATE_DRAFT'), 'Host must be able to view all student drafts')

    // 4. MCQ submit MUST NOT return score or correctness before results are released
    const mcqSubAck = await new Promise((resolve) => {
      stuASock.once('exam:submitted', resolve)
      stuASock.emit('exam:submit', { questionId: qMcqId, selectedOption: 1 })
    })
    assert.equal(mcqSubAck.score, undefined, 'MCQ score must NOT be returned before results are released')
    assert.equal(mcqSubAck.passedTests, undefined, 'MCQ correctness must NOT be returned before results are released')

    // Coding submit creates attempt #1; second coding submit creates attempt #2 (history preserved!)
    const code1Promise = new Promise((resolve) => stuASock.once('exam:submitted', resolve))
    stuASock.emit('exam:submit', { questionId: qCodingId, code: 'console.log("3")', language: 'javascript' })
    await code1Promise

    const code2Promise = new Promise((resolve) => stuASock.once('exam:submitted', resolve))
    stuASock.emit('exam:submit', { questionId: qCodingId, code: 'console.log("0")', language: 'javascript' })
    await code2Promise

    const dashAfter2 = await new Promise((resolve) => {
      profSock.once('exam:dashboard', resolve)
      profSock.emit('exam:dashboard')
    })
    const codingSubsA = dashAfter2.submissions.filter((s) => s.question_id === qCodingId && s.user_id === stuA.user.id)
    assert.equal(codingSubsA.length, 2, 'Every exam submission must be preserved as a new row (attempt history)')

    // 5. Admin override score is NEVER overwritten by later resubmits!
    const targetSub = codingSubsA[0]
    await fetch(`${srv.baseUrl}/api/admin/marks/override`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCookies.headerString,
        'X-CSRF-Token': adminCookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({
        roomId,
        targetType: 'exam',
        submissionId: targetSub.id,
        newScore: 19,
        reason: 'Partial credit granted by Admin',
      }),
    })

    // StuA submits a 3rd time scoring 0 -> admin override row score (19) and overridden effective mark must remain intact!
    const code3Promise = new Promise((resolve) => stuASock.once('exam:submitted', resolve))
    stuASock.emit('exam:submit', { questionId: qCodingId, code: 'console.log("999")', language: 'javascript' })
    await code3Promise

    const dashAfterOverride = await new Promise((resolve) => {
      profSock.once('exam:dashboard', resolve)
      profSock.emit('exam:dashboard')
    })
    const overriddenRow = dashAfterOverride.submissions.find((s) => s.id === targetSub.id)
    assert.equal(overriddenRow.score, 19, 'Admin override row score must never be overwritten')

    // 10. CSV export sanitizes cells starting with = + - @
    const csvRes = await fetch(`${srv.baseUrl}/api/rooms/${roomId}/exam/export-csv`, {
      headers: { Cookie: prof.cookies.headerString },
    })
    assert.equal(csvRes.status, 200)
    const csvText = await csvRes.text()
    assert.ok(csvText.includes(`"'=CMD|calc!A0"`), `CSV formula cell must be prefixed with quote, got:\n${csvText}`)
  })

  it('6. Graded assignment blocks resubmit unless host reopens it', async () => {
    const srv = await startTestServer({ JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    cleanups.push(() => srv.stop())

    const adminLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    })
    const adminCookies = extractCookies(adminLogin)
    const prof = await setupUser(srv.baseUrl, adminCookies, {
      username: 'AssignProf', email: 'assignprof@example.com', password: 'Password123!', role: 'teacher',
    })
    const stu = await setupUser(srv.baseUrl, adminCookies, {
      username: 'AssignStu', email: 'assignstu@example.com', password: 'Password123!', role: 'student',
    })

    const roomRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: prof.cookies.headerString,
        'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'Lab Room', mode: 'teaching' }),
    })
    const { roomId } = await roomRes.json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    cleanups.push(async () => { profSock.close(); stuSock.close() })

    await Promise.all([
      new Promise((r) => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) }),
      new Promise((r) => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) }),
    ])

    const aId = 'assign-1'
    profSock.emit('assignments:upsert', { id: aId, title: 'Lab 1', description: 'Do lab', maxPoints: 100 })
    await new Promise((r) => setTimeout(r, 100))

    await new Promise((r) => {
      stuSock.once('assignments:submitted', r)
      stuSock.emit('assignments:submit', { assignmentId: aId, files: [{ name: 'a.js', content: 'console.log(1)' }] })
    })

    const hostList = await new Promise((resolve) => {
      profSock.once('assignments:list', resolve)
      profSock.emit('assignments:list')
    })
    const subId = hostList.submissions[0].id

    // Host grades submission -> status becomes 'graded'
    const gradedEvt = new Promise((r) => stuSock.once('assignments:list', r))
    profSock.emit('assignments:grade', { submissionId: subId, score: 85, feedback: 'Good' })
    await gradedEvt

    // Student attempts resubmit while graded -> MUST be blocked!
    const blockedErr = await new Promise((resolve) => {
      const done = (v) => { stuSock.off('room-error', onErr); stuSock.off('assignments:submitted', onSub); resolve(v) }
      const onErr = (e) => done(e.message)
      const onSub = () => done('RESUBMITTED_UNEXPECTEDLY')
      stuSock.once('room-error', onErr)
      stuSock.once('assignments:submitted', onSub)
      stuSock.emit('assignments:submit', { assignmentId: aId, files: [{ name: 'a.js', content: 'console.log(2)' }] })
    })
    assert.match(blockedErr, /graded|reopen/i)

    // Host reopens submission -> student can now resubmit
    const reopenEvt = new Promise((r) => stuSock.once('assignments:list', r))
    profSock.emit('assignments:reopen', { submissionId: subId })
    await reopenEvt

    const resubOk = await new Promise((resolve) => {
      stuSock.once('assignments:submitted', () => resolve(true))
      stuSock.once('room-error', () => resolve(false))
      stuSock.emit('assignments:submit', { assignmentId: aId, files: [{ name: 'a.js', content: 'console.log(3)' }] })
    })
    assert.equal(resubOk, true, 'Reopened assignment must allow student resubmit')
  })

  it('7b. Interview activePrompt redacts hidden test cases for candidates', async () => {
    const srv = await startTestServer({ JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    cleanups.push(() => srv.stop())

    const adminLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    })
    const adminCookies = extractCookies(adminLogin)
    const prof = await setupUser(srv.baseUrl, adminCookies, {
      username: 'IntProf', email: 'intprof@example.com', password: 'Password123!', role: 'teacher',
    })
    const cand = await setupUser(srv.baseUrl, adminCookies, {
      username: 'IntCand', email: 'intcand@example.com', password: 'Password123!', role: 'student',
    })

    const roomRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: prof.cookies.headerString,
        'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'Tech Screen', mode: 'interview' }),
    })
    const { roomId } = await roomRes.json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const candSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: cand.cookies.headerString } })
    cleanups.push(async () => { profSock.close(); candSock.close() })

    await Promise.all([
      new Promise((r) => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) }),
      new Promise((r) => { candSock.once('room-joined', r); candSock.emit('join-room', { roomId }) }),
    ])

    const promptUpdated = new Promise((resolve) => candSock.once('interview:prompt-updated', resolve))
    profSock.emit('interview:push-prompt', {
      prompt: {
        id: 'ip-1',
        title: 'Secret Interview Task',
        description: 'Solve it',
        language: 'javascript',
        starterCode: '// start',
        testCases: [
          { id: 'v1', input: '1', expectedOutput: '1', isHidden: false },
          { id: 'h1', input: 'TOP_SECRET_INT_INPUT', expectedOutput: 'TOP_SECRET_INT_OUT', isHidden: true },
        ],
      },
    })
    const pushed = await promptUpdated
    assert.ok(!JSON.stringify(pushed).includes('TOP_SECRET_INT_INPUT'), 'Interview broadcast must never include hidden test inputs')

    const candState = await new Promise((resolve) => {
      candSock.once('interview:state', resolve)
      candSock.emit('interview:get')
    })
    assert.ok(!JSON.stringify(candState).includes('TOP_SECRET_INT_OUT'), 'interview:get must never send hidden test outputs to candidates')
  })

  it('8 & 9. Unit verification of cleanupExpiredRooms soft-delete/retention & auto-checkpoint dedup/pruning', async () => {
    const dbPath = createTempDbPath('collabos-p4-unit')
    process.env.DB_PATH = dbPath
    try {
      const { getDb, closeDb } = await import('../db/index.js')
      const { upsertRoom, cleanupExpiredRooms, getRoom } = await import('../db/rooms.js')
      const { ensureExam, upsertExamQuestion } = await import('../db/exam.js')
      const { saveAutoCheckpointIfChanged, loadCheckpoints } = await import('../db/chat.js')

      const db = getDb()
      upsertRoom('idle-plain', { name: 'Plain', mode: 'pairing' })
      upsertRoom('idle-exam', { name: 'Protected Exam', mode: 'exam' })
      ensureExam('idle-exam')
      upsertExamQuestion('idle-exam', { id: 'q1', title: 'Q', prompt: 'P', points: 10 })

      // Make both rooms 45 days old
      db.prepare(`UPDATE rooms SET last_active = datetime('now', '-45 days')`).run()

      cleanupExpiredRooms(30)

      // Plain expired room is soft-deleted (getRoom returns null, row still exists with deleted_at)
      assert.equal(getRoom('idle-plain'), undefined, 'Expired plain room should be hidden via soft delete')
      const rawPlain = db.prepare('SELECT deleted_at FROM rooms WHERE id = ?').get('idle-plain')
      assert.ok(rawPlain?.deleted_at, 'Plain idle room must be soft-deleted, not hard-deleted')

      // Exam room is NOT deleted at all by 30-day cleanup!
      const intactExam = getRoom('idle-exam')
      assert.ok(intactExam, '30-day cleanup must NEVER delete rooms with exam or assignment data')

      // Auto-checkpoint dedup & cap at 50
      const sameBuf = Buffer.from([1, 2, 3, 4])
      const first = saveAutoCheckpointIfChanged('cp-1', 'idle-exam', sameBuf)
      const secondSame = saveAutoCheckpointIfChanged('cp-2', 'idle-exam', sameBuf)
      assert.equal(first, true)
      assert.equal(secondSame, false, 'Identical snapshot must be skipped without saving duplicate auto-checkpoint')

      for (let i = 0; i < 60; i++) {
        saveAutoCheckpointIfChanged(`cp-n-${i}`, 'idle-exam', Buffer.from([10, i]))
      }
      const remainingCps = loadCheckpoints('idle-exam')
      assert.ok(remainingCps.length <= 50, `Expected <= 50 auto checkpoints kept, got ${remainingCps.length}`)

      closeDb()
    } finally {
      delete process.env.DB_PATH
      cleanupDbFiles(dbPath)
    }
  })
})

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

async function waitRoomError(sock, emitFn, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      sock.off('room-error', onErr)
      resolve('NO_ERROR_RECEIVED')
    }, timeoutMs)
    const onErr = (e) => {
      clearTimeout(timer)
      resolve(e.message)
    }
    sock.once('room-error', onErr)
    emitFn()
  })
}

describe('Round 2 Prompt A: Exam score leak, attempt limits, draft active guard, decimals, question validation & live duration', () => {
  const cleanups = []

  after(async () => {
    for (const fn of cleanups) await fn().catch(() => {})
  })

  it('A.1 & A.2: Student overview & exam:get hide MCQ/hidden-test scores before release and enforce attempt limits', async () => {
    const dbPath = createTempDbPath('collabos-r2-pa1')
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
      username: 'ProfPA', email: 'profpa@test.local', password: 'Password123!', role: 'teacher',
    })
    const stu = await setupUser(srv.baseUrl, adminCookies, {
      username: 'StuPA', email: 'stupa@test.local', password: 'Password123!', role: 'student',
    })

    const roomRes = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: prof.cookies.headerString,
        'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ name: 'R2 Exam A1', mode: 'exam' }),
    })
    const { roomId } = await roomRes.json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    cleanups.push(async () => { profSock.close(); stuSock.close() })

    await Promise.all([
      new Promise((r) => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) }),
      new Promise((r) => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) }),
    ])

    const qMcqDefault = 'q-mcq-default'
    profSock.emit('exam:upsert-question', {
      id: qMcqDefault,
      type: 'mcq',
      title: 'Default Limit MCQ',
      prompt: 'Pick B',
      options: ['A', 'B', 'C', 'D'],
      correctOption: 1,
      points: 10,
    })
    const qMcqMulti = 'q-mcq-multi'
    profSock.emit('exam:upsert-question', {
      id: qMcqMulti,
      type: 'mcq',
      title: 'Multi Attempt MCQ',
      prompt: 'Pick C',
      options: ['A', 'B', 'C', 'D'],
      correctOption: 2,
      points: 10,
    })
    await new Promise((r) => setTimeout(r, 100))

    // Start exam (default attempt_limit NULL -> 1 for MCQ)
    const started = new Promise((r) => stuSock.once('exam:state', r))
    profSock.emit('exam:lifecycle', { action: 'start' })
    await started

    // Default MCQ attempt limit = 1: first succeeds, second rejected
    const firstSub = await new Promise((resolve) => {
      stuSock.once('exam:submitted', resolve)
      stuSock.emit('exam:submit', { questionId: qMcqDefault, selectedOption: 0 })
    })
    assert.equal(firstSub.attemptNumber, 1)

    const secondBlocked = await new Promise((resolve) => {
      stuSock.once('room-error', (e) => resolve(e.message))
      stuSock.once('exam:submitted', () => resolve('ALLOWED_UNEXPECTEDLY'))
      stuSock.emit('exam:submit', { questionId: qMcqDefault, selectedOption: 1 })
    })
    assert.match(secondBlocked, /attempt|limit/i, '2nd MCQ attempt under default limit=1 must be rejected')

    // Host configures attemptLimit = 5, student submits 5 options on qMcqMulti
    const cfgAck = new Promise((r) => stuSock.once('exam:state', r))
    profSock.emit('exam:configure', { attemptLimit: 5 })
    await cfgAck

    for (let i = 0; i < 5; i++) {
      await new Promise((resolve, reject) => {
        const onErr = (e) => reject(new Error(e.message))
        stuSock.once('room-error', onErr)
        stuSock.once('exam:submitted', (ack) => {
          stuSock.off('room-error', onErr)
          resolve(ack)
        })
        stuSock.emit('exam:submit', { questionId: qMcqMulti, selectedOption: i % 4 })
      })
    }

    // 6th attempt must be rejected
    const sixthBlocked = await new Promise((resolve) => {
      stuSock.once('room-error', (e) => resolve(e.message))
      stuSock.once('exam:submitted', () => resolve('ALLOWED_6TH'))
      stuSock.emit('exam:submit', { questionId: qMcqMulti, selectedOption: 2 })
    })
    assert.match(sixthBlocked, /attempt|limit|maximum/i, '6th attempt when attemptLimit=5 must be rejected')

    // Student dashboard overview MUST NOT expose MCQ score before release!
    const ovRes = await fetch(`${srv.baseUrl}/api/student/overview`, {
      headers: { Cookie: stu.cookies.headerString },
    })
    assert.equal(ovRes.status, 200)
    const ov = await ovRes.json()
    assert.ok(ov.examMarks.length >= 6)
    for (const m of ov.examMarks) {
      assert.equal(m.score, null, 'Overview must hide MCQ score before results_released')
      assert.equal(m.passed_tests, null, 'Overview must hide passed_tests before results_released')
      assert.equal(m.total_tests, null, 'Overview must hide total_tests before results_released')
      assert.equal(m.resultsPending, true, 'Overview must mark un-released MCQ rows resultsPending: true')
    }

    // exam:get must match overview identically (same shared formatter)
    const examGet = await new Promise((r) => { stuSock.once('exam:state', r); stuSock.emit('exam:get') })
    for (const sub of examGet.mySubmissions) {
      assert.equal(sub.score, null)
      assert.equal(sub.resultsPending, true)
    }

    // After release-results, scores become visible on both!
    const relAck = new Promise((r) => stuSock.once('exam:state', r))
    profSock.emit('exam:lifecycle', { action: 'end' })
    await relAck
    const rel2Ack = new Promise((r) => stuSock.once('exam:state', r))
    profSock.emit('exam:lifecycle', { action: 'release-results' })
    await rel2Ack

    const ovAfter = await (await fetch(`${srv.baseUrl}/api/student/overview`, {
      headers: { Cookie: stu.cookies.headerString },
    })).json()
    assert.ok(ovAfter.examMarks.some(m => m.score === 10 && m.resultsPending === false), 'After release, real MCQ score must be visible in overview')

    // Verify coding submission with hidden tests hides score/passed_tests identically in both getExamState and getStudentDashboardOverview before release
    const db2 = createTempDbPath('collabos-r2-coding-fmt')
    cleanups.push(async () => cleanupDbFiles(db2))
    process.env.DB_PATH = db2
    const { closeDb, getDb } = await import('../db/index.js')
    closeDb()
    getDb()
    const { upsertExamQuestion, saveExamSubmission, getExamState, setExamLifecycle } = await import('../db/exam.js')
    const { getStudentDashboardOverview } = await import('../db/governance.js')
    const { upsertRoom } = await import('../db/rooms.js')

    upsertRoom('fmt-room', { mode: 'exam', owner_user_id: 'teacher-1' })
    upsertExamQuestion('fmt-room', {
      id: 'q-hid-1', type: 'coding', title: 'Hidden Coding', prompt: 'P', points: 20,
      testCases: [{ id: 't1', input: '1', expectedOutput: '1', isHidden: false }, { id: 't2', input: '9', expectedOutput: '9', isHidden: true }],
    })
    saveExamSubmission({
      id: 'sub-hid-1', roomId: 'fmt-room', questionId: 'q-hid-1', userId: 'stu-fmt-1', username: 'StuFmt',
      answerCode: 'code', language: 'javascript', score: 20, maxScore: 20, passedTests: 2, totalTests: 2,
      testResults: [{ id: 't1', isHidden: false, passed: true }, { id: 't2', isHidden: true, passed: true, input: '9', expectedOutput: '9', actualOutput: '9' }],
    })
    const stBefore = getExamState('fmt-room', 'stu-fmt-1', false)
    const ovBefore = getStudentDashboardOverview('stu-fmt-1')
    assert.equal(stBefore.mySubmissions[0].score, null)
    assert.equal(ovBefore.examMarks[0].score, null)
    assert.equal(stBefore.mySubmissions[0].passed_tests, null)
    assert.equal(ovBefore.examMarks[0].passed_tests, null)
    assert.equal(stBefore.mySubmissions[0].resultsPending, true)
    assert.equal(ovBefore.examMarks[0].resultsPending, true)
    assert.equal(stBefore.mySubmissions[0].testResults[1].actualOutput, '[Pending]')
    assert.equal(ovBefore.examMarks[0].testResults[1].actualOutput, '[Pending]')

    setExamLifecycle('fmt-room', 'release-results')
    const stReleased = getExamState('fmt-room', 'stu-fmt-1', false)
    const ovReleased = getStudentDashboardOverview('stu-fmt-1')
    assert.equal(stReleased.mySubmissions[0].score, 20)
    assert.equal(ovReleased.examMarks[0].score, 20)
    assert.equal(stReleased.mySubmissions[0].resultsPending, false)
    assert.equal(ovReleased.examMarks[0].resultsPending, false)
    closeDb()
  })

  it('A.3: exam:save-draft is rejected unless exam is active with time remaining', async () => {
    const dbPath = createTempDbPath('collabos-r2-pa3')
    cleanups.push(async () => cleanupDbFiles(dbPath))
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    cleanups.push(() => srv.stop())

    const adminCookies = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv.baseUrl, adminCookies, {
      username: 'ProfDraft', email: 'profdraft@test.local', password: 'Password123!', role: 'teacher',
    })
    const stu = await setupUser(srv.baseUrl, adminCookies, {
      username: 'StuDraft', email: 'studraft@test.local', password: 'Password123!', role: 'student',
    })
    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'Draft Exam', mode: 'exam' }),
    })).json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    cleanups.push(async () => { profSock.close(); stuSock.close() })
    await Promise.all([
      new Promise((r) => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) }),
      new Promise((r) => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) }),
    ])

    profSock.emit('exam:upsert-question', { id: 'qd1', type: 'coding', title: 'Q', prompt: 'P', points: 10 })
    await new Promise((r) => setTimeout(r, 80))

    // Reject save-draft while exam is 'draft'
    const draftErr = await waitRoomError(stuSock, () => {
      stuSock.emit('exam:save-draft', { questionId: 'qd1', code: 'EARLY_DRAFT', language: 'javascript' })
    })
    assert.match(draftErr, /not started|active|draft|closed/i)

    // Start then end exam -> reject save-draft after end
    const s1 = new Promise((r) => stuSock.once('exam:state', r))
    profSock.emit('exam:lifecycle', { action: 'start' })
    await s1
    const s2 = new Promise((r) => stuSock.once('exam:state', r))
    profSock.emit('exam:lifecycle', { action: 'end' })
    await s2

    const endedErr = await waitRoomError(stuSock, () => {
      stuSock.emit('exam:save-draft', { questionId: 'qd1', code: 'LATE_DRAFT', language: 'javascript' })
    })
    assert.match(endedErr, /ended|active|closed/i)

    const draftFetch = await new Promise((resolve) => {
      stuSock.once('exam:draft', resolve)
      stuSock.emit('exam:get-draft', { questionId: 'qd1' })
    })
    assert.equal(draftFetch.draft, null, 'Rejected draft must not be stored')
  })

  it('A.4, A.5 & A.6: Decimal scores (8.5), strict question validation, and active timer duration adjustment', async () => {
    const dbPath = createTempDbPath('collabos-r2-pa456')
    cleanups.push(async () => cleanupDbFiles(dbPath))

    // Ensure DB initialized via server startup
    const srv = await startTestServer({ DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET, ADMIN_PASSWORD: TEST_ADMIN_PASS })
    cleanups.push(() => srv.stop())

    const adminCookies = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv.baseUrl, adminCookies, {
      username: 'ProfDec', email: 'profdec@test.local', password: 'Password123!', role: 'teacher',
    })
    const stu = await setupUser(srv.baseUrl, adminCookies, {
      username: 'StuDec', email: 'studec@test.local', password: 'Password123!', role: 'student',
    })
    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'Decimal & Timer Exam', mode: 'exam' }),
    })).json()

    const profSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: prof.cookies.headerString } })
    const stuSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: stu.cookies.headerString } })
    const adminSock = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: adminCookies.headerString } })
    cleanups.push(async () => { profSock.close(); stuSock.close(); adminSock.close() })
    await Promise.all([
      new Promise((r) => { profSock.once('room-joined', r); profSock.emit('join-room', { roomId }) }),
      new Promise((r) => { stuSock.once('room-joined', r); stuSock.emit('join-room', { roomId }) }),
      new Promise((r) => { adminSock.once('room-joined', r); adminSock.emit('join-room', { roomId }) }),
    ])

    // A.5: points = 0 must be rejected (NOT saved as 10)
    const zeroPtsErr = await waitRoomError(profSock, () => {
      profSock.emit('exam:upsert-question', { id: 'q-zero', type: 'coding', title: 'Zero', prompt: 'P', points: 0 })
    })
    assert.match(zeroPtsErr, /point|integer|1/i)

    // A.5: MCQ correctOption >= options.length must be rejected
    const badOptErr = await waitRoomError(profSock, () => {
      profSock.emit('exam:upsert-question', {
        id: 'q-badopt', type: 'mcq', title: 'Bad Opt', prompt: 'P', options: ['A', 'B'], correctOption: 2, points: 10,
      })
    })
    assert.match(badOptErr, /option|index/i)

    // Create valid question, start exam, submit MCQ & assignment, test decimal score 8.5 & admin override
    profSock.emit('exam:upsert-question', {
      id: 'q-dec', type: 'mcq', title: 'Dec MCQ', prompt: 'P', options: ['A', 'B'], correctOption: 0, points: 10,
    })
    const assignPromise = new Promise((r) => profSock.once('assignments:list', r))
    profSock.emit('assignments:upsert', { id: 'a-dec', title: 'Dec Task', maxPoints: 10 })
    await assignPromise

    const subAssignPromise = new Promise((r) => stuSock.once('assignments:submitted', r))
    stuSock.emit('assignments:submit', { assignmentId: 'a-dec', files: [{ name: 'a.js', content: '1' }] })
    await subAssignPromise

    const listA = await new Promise((r) => { profSock.once('assignments:list', r); profSock.emit('assignments:list') })
    const aSubId = listA.submissions[0].id

    // A.4: Host grades assignment as 8.5 -> stays 8.5!
    const gradedAssign = new Promise((r) => profSock.once('assignments:list', r))
    profSock.emit('assignments:grade', { submissionId: aSubId, score: 8.5, feedback: 'Nice' })
    const afterGrade = await gradedAssign
    assert.equal(afterGrade.submissions[0].score, 8.5, 'Assignment decimal score 8.5 must be preserved')

    // A.4: Teacher submits grade change request 9.25 -> preserved!
    const reqRes = await fetch(`${srv.baseUrl}/api/teacher/grade-requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: prof.cookies.headerString,
        'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '',
      },
      body: JSON.stringify({ roomId, targetType: 'assignment', submissionId: aSubId, requestedScore: 9.25, reason: 'Half bonus' }),
    })
    assert.equal(reqRes.status, 201)
    const reqJson = await reqRes.json()
    assert.equal(reqJson.request.requested_score, 9.25, 'Grade request decimal 9.25 must be preserved')

    // Start exam (default 30 min) -> A.4 exam decimal override + A.6 live duration change!
    const activeStPromise = new Promise((r) => stuSock.once('exam:state', r))
    profSock.emit('exam:lifecycle', { action: 'start' })
    const activeSt = await activeStPromise
    assert.ok(activeSt.exam.remainingMs > 28 * 60_000 && activeSt.exam.remainingMs <= 30 * 60_000)

    // A.6: Change duration to 45 while active -> timer follows (~45 mins remaining)
    const durUpPromise = new Promise((r) => stuSock.once('exam:state', r))
    profSock.emit('exam:configure', { durationMinutes: 45 })
    const durUpSt = await durUpPromise
    assert.ok(durUpSt.exam.remainingMs > 43 * 60_000 && durUpSt.exam.remainingMs <= 45 * 60_000, `Expected ~45min remaining, got ${durUpSt.exam.remainingMs}`)

    // A.4: Student submits MCQ -> Admin overrides to 8.75 -> stays 8.75!
    const subAck = await new Promise((r) => { stuSock.once('exam:submitted', r); stuSock.emit('exam:submit', { questionId: 'q-dec', selectedOption: 0 }) })
    assert.equal(subAck.attemptNumber, 1)

    const profDash = await new Promise((r) => { profSock.once('exam:dashboard', r); profSock.emit('exam:dashboard') })
    const examSubId = profDash.submissions[0].id

    const overridePromise = new Promise((r) => adminSock.once('exam:dashboard', r))
    adminSock.emit('exam:manual-grade', { submissionId: examSubId, score: 8.75, reason: 'Partial MCQ credit' })
    const dashOver = await overridePromise
    assert.equal(dashOver.submissions.find(s => s.id === examSubId).score, 8.75, 'Admin manual exam decimal score 8.75 must be preserved')
  })
})

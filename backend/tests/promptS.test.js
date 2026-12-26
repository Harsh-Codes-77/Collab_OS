import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import {
  startTestServer,
  connectSocket,
  createTempDbPath,
  cleanupDbFiles,
} from './helpers/testServer.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '../..')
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

async function setupUser(baseUrl, adminCookies, { username, email, password = 'Password123!', role }) {
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email, password, role }),
  })
  const regJson = await reg.json()
  assert.equal(reg.status, 201)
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

describe('Prompt S: Complete data map, thorough account deletion, retired usernames, teacher delete paths, complete export & backup retention privacy', () => {
  it('S1, S2 & S3: docs/data-map.md covers all user-linked tables; account delete cleans/anonymizes every table & retires username', async (t) => {
    const dataMapPath = path.join(ROOT_DIR, 'docs/data-map.md')
    assert.equal(fs.existsSync(dataMapPath), true, 'docs/data-map.md must exist')
    const mapText = fs.readFileSync(dataMapPath, 'utf8')
    for (const tbl of [
      'chat_messages', 'checkpoints', 'sessions', 'room_member_state', 'room_bans',
      'grade_change_requests', 'grade_audit_logs', 'kb_items', 'assignments', 'study_groups',
      'admin_audit_logs', 'rooms', 'users', 'exam_submissions', 'assignment_submissions',
      'room_notes', 'room_participants', 'ai_usage', 'ai_question_logs',
    ]) {
      assert.ok(mapText.includes(tbl), `docs/data-map.md must document table ${tbl}`)
    }

    const dbPath = createTempDbPath('collabos-prompt-s-del')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      AI_EMBED_PROVIDER: 'local-hash',
    })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv.baseUrl, adm, { username: 'ProfMapS', email: 'profmaps@test.local', role: 'teacher' })
    const stu = await setupUser(srv.baseUrl, adm, { username: 'DelTargetStu', email: 'deltarget@test.local', role: 'student' })

    const { roomId: roomDiscard } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'DiscardS', mode: 'teaching' }),
    })).json()
    const { roomId: roomKeep } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'KeepS', mode: 'teaching' }),
    })).json()

    // Seed rows across EVERY mapped table referencing stu.user.id or 'DelTargetStu'
    const db = new Database(dbPath)
    db.prepare('UPDATE rooms SET keep_records = 1 WHERE id = ?').run(roomKeep)
    db.prepare("INSERT INTO chat_messages (room_id, username, message) VALUES (?, 'DelTargetStu', 'hi class')").run(roomKeep)
    db.prepare("INSERT INTO checkpoints (id, room_id, snapshot, label, author) VALUES ('cp-s-1', ?, X'0102', 'v1', 'DelTargetStu')").run(roomKeep)
    db.prepare("INSERT INTO sessions (token, username) VALUES ('tok-s-1', 'DelTargetStu')").run()
    db.prepare("INSERT INTO room_participants (room_id, username, user_id, role) VALUES (?, 'DelTargetStu', ?, 'participant')").run(roomKeep, stu.user.id)
    db.prepare("INSERT INTO room_member_state (room_id, user_id, is_kicked) VALUES (?, ?, 1)").run(roomKeep, stu.user.id)
    db.prepare("INSERT INTO room_bans (room_id, user_id, banned_by) VALUES (?, ?, 'ProfMapS')").run(roomKeep, stu.user.id)
    db.prepare("INSERT INTO room_notes (id, room_id, scope, owner_username, owner_user_id, title, content) VALUES ('rn-s-1', ?, 'personal', 'DelTargetStu', ?, 'My Note', 'secret')").run(roomKeep, stu.user.id)
    db.prepare("INSERT INTO exam_questions (id, room_id, title, prompt, type) VALUES ('eq-s-keep', ?, 'Q1', 'p', 'coding')").run(roomKeep)
    db.prepare("INSERT INTO exam_questions (id, room_id, title, prompt, type) VALUES ('eq-s-disc', ?, 'Q2', 'p', 'coding')").run(roomDiscard)
    db.prepare("INSERT INTO exam_submissions (id, room_id, question_id, user_id, username, answer_code, score, max_score) VALUES ('es-keep', ?, 'eq-s-keep', ?, 'DelTargetStu', 'print(1)', 8, 10)").run(roomKeep, stu.user.id)
    db.prepare("INSERT INTO exam_submissions (id, room_id, question_id, user_id, username, answer_code, score, max_score) VALUES ('es-disc', ?, 'eq-s-disc', ?, 'DelTargetStu', 'print(2)', 7, 10)").run(roomDiscard, stu.user.id)
    db.prepare("INSERT INTO exam_drafts (room_id, question_id, user_id, username, code) VALUES (?, 'eq-s-keep', ?, 'DelTargetStu', 'draft')").run(roomKeep, stu.user.id)
    db.prepare("INSERT INTO exam_proctor_events (room_id, user_id, username, event_type, details) VALUES (?, ?, 'DelTargetStu', 'tab_blur', 'x')").run(roomKeep, stu.user.id)
    db.prepare("INSERT INTO assignments (id, room_id, title, created_by) VALUES ('asg-s-keep', ?, 'HW Keep', 'ProfMapS')").run(roomKeep)
    db.prepare("INSERT INTO assignments (id, room_id, title, created_by) VALUES ('asg-s-disc', ?, 'HW Disc', 'ProfMapS')").run(roomDiscard)
    db.prepare("INSERT INTO assignment_submissions (id, room_id, assignment_id, user_id, username, files_json, notes, score) VALUES ('asub-keep', ?, 'asg-s-keep', ?, 'DelTargetStu', '[{\"name\":\"a.js\"}]', 'done', 90)").run(roomKeep, stu.user.id)
    db.prepare("INSERT INTO assignment_submissions (id, room_id, assignment_id, user_id, username, files_json, notes, score) VALUES ('asub-disc', ?, 'asg-s-disc', ?, 'DelTargetStu', '[{\"name\":\"b.js\"}]', 'done2', 80)").run(roomDiscard, stu.user.id)
    db.prepare("INSERT INTO grade_change_requests (id, room_id, target_type, submission_id, student_username, requested_score, reason, requested_by) VALUES ('gcr-keep', ?, 'exam', 'es-keep', 'DelTargetStu', 9, 'recheck', 'ProfMapS')").run(roomKeep)
    db.prepare("INSERT INTO grade_change_requests (id, room_id, target_type, submission_id, student_username, requested_score, reason, requested_by) VALUES ('gcr-disc', ?, 'exam', 'es-disc', 'DelTargetStu', 8, 'recheck', 'ProfMapS')").run(roomDiscard)
    db.prepare("INSERT INTO grade_audit_logs (room_id, target_type, submission_id, student_username, old_score, new_score, actor_username, actor_role, reason) VALUES (?, 'exam', 'es-keep', 'DelTargetStu', 8, 9, 'Admin', 'admin', 'ok')").run(roomKeep)
    db.prepare("INSERT INTO grade_audit_logs (room_id, target_type, submission_id, student_username, old_score, new_score, actor_username, actor_role, reason) VALUES (?, 'exam', 'es-disc', 'DelTargetStu', 7, 8, 'Admin', 'admin', 'ok')").run(roomDiscard)
    db.prepare("INSERT INTO study_groups (id, name, invite_code, room_id, created_by) VALUES ('sg-s-1', 'SquadS', 'SQUADS1234', ?, 'ProfMapS')").run(roomKeep)
    db.prepare("INSERT INTO study_group_members (group_id, username, user_id, role) VALUES ('sg-s-1', 'DelTargetStu', ?, 'member')").run(stu.user.id)
    db.prepare("INSERT INTO ai_usage (id, user_id, room_id, tokens_in, tokens_out) VALUES ('au-s-1', ?, ?, 10, 20)").run(stu.user.id, roomKeep)
    db.prepare("INSERT INTO ai_question_logs (id, room_id, user_id, username, question) VALUES ('aql-s-1', ?, ?, 'DelTargetStu', 'help')").run(roomKeep, stu.user.id)
    db.prepare("INSERT INTO admin_audit_logs (who, actor_user_id, actor_role, what, target) VALUES ('Admin', 'adm', 'admin', 'user:suspend', 'user:' || ? || ' (DelTargetStu)')").run(stu.user.id)
    db.close()

    // Delete student account
    const delRes = await fetch(`${srv.baseUrl}/api/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: stu.cookies.headerString, 'X-CSRF-Token': stu.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ password: 'Password123!' }),
    })
    assert.equal(delRes.status, 200)

    // Verify ZERO rows anywhere in the database contain DelTargetStu or stu.user.id (except retired_usernames)
    const dbCheck = new Database(dbPath, { readonly: true })
    const tables = dbCheck.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%_fts%'").all().map((r) => r.name)
    for (const tname of tables) {
      if (tname === 'retired_usernames') continue
      const cols = dbCheck.prepare(`PRAGMA table_info("${tname}")`).all()
      for (const col of cols) {
        if (/blob/i.test(col.type)) continue
        const hits = dbCheck.prepare(`SELECT COUNT(*) as c FROM "${tname}" WHERE CAST("${col.name}" AS TEXT) LIKE ? OR CAST("${col.name}" AS TEXT) LIKE ?`).get(`%${stu.user.id}%`, `%DelTargetStu%`)
        assert.equal(hits.c, 0, `Table ${tname}.${col.name} still contained deleted user's ID or username (${hits.c} rows)`)
      }
    }

    assert.equal(dbCheck.prepare('SELECT COUNT(*) as c FROM checkpoints WHERE id = ?').get('cp-s-1').c, 0)
    assert.equal(dbCheck.prepare("SELECT username FROM chat_messages WHERE room_id = ?").get(roomKeep)?.username, 'Deleted user')
    assert.equal(dbCheck.prepare("SELECT student_username FROM grade_change_requests WHERE id = 'gcr-keep'").get()?.student_username, 'Deleted user')
    assert.equal(dbCheck.prepare("SELECT COUNT(*) as c FROM grade_change_requests WHERE id = 'gcr-disc'").get().c, 0)
    assert.equal(dbCheck.prepare("SELECT student_username FROM grade_audit_logs WHERE submission_id = 'es-keep'").get()?.student_username, 'Deleted user')
    assert.equal(dbCheck.prepare("SELECT COUNT(*) as c FROM grade_audit_logs WHERE submission_id = 'es-disc'").get().c, 0)
    dbCheck.close()

    // S3: Retired username cannot be re-registered
    const reReg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'deltargetstu', email: 'newperson@test.local', password: 'Password123!', role: 'student' }),
    })
    assert.equal(reReg.status, 400)
  })

  it('S4: Teacher owning rooms gets 409 on account delete; can transfer rooms OR delete rooms + Class Memory cleanly', async (t) => {
    const dbPath = createTempDbPath('collabos-prompt-s-tch')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      AI_EMBED_PROVIDER: 'local-hash',
    })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const profA = await setupUser(srv.baseUrl, adm, { username: 'ProfDeleteA', email: 'profa@test.local', role: 'teacher' })
    const profB = await setupUser(srv.baseUrl, adm, { username: 'ProfTargetB', email: 'profb@test.local', role: 'teacher' })
    const profC = await setupUser(srv.baseUrl, adm, { username: 'ProfPurgeC', email: 'profc@test.local', role: 'teacher' })

    // ProfA creates room with KB item -> tries deleting account -> must get 409 with ownedRooms list
    const { roomId: roomA } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: profA.cookies.headerString, 'X-CSRF-Token': profA.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'ProfARoom', mode: 'teaching' }),
    })).json()
    const sockA = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: profA.cookies.headerString } })
    t.after(() => sockA.disconnect())
    await new Promise((r) => { sockA.once('room-joined', r); sockA.emit('join-room', { roomId: roomA }) })
    sockA.emit('notes:save', { scope: 'shared', title: 'Transferable Note', content: 'Note content for KB transfer test' })
    await new Promise((r) => setTimeout(r, 200))

    const conflictRes = await fetch(`${srv.baseUrl}/api/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: profA.cookies.headerString, 'X-CSRF-Token': profA.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ password: 'Password123!' }),
    })
    assert.equal(conflictRes.status, 409, 'Teacher owning rooms must receive 409 on account delete')
    const conflictJson = await conflictRes.json()
    assert.ok(Array.isArray(conflictJson.ownedRooms) && conflictJson.ownedRooms.some((r) => r.id === roomA))

    // Path 1: Transfer ProfA's rooms to ProfTargetB, then delete ProfA cleanly
    const txRes = await fetch(`${srv.baseUrl}/api/teacher/transfer-rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: profA.cookies.headerString, 'X-CSRF-Token': profA.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ targetUsername: 'ProfTargetB' }),
    })
    assert.equal(txRes.status, 200)

    const delA = await fetch(`${srv.baseUrl}/api/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: profA.cookies.headerString, 'X-CSRF-Token': profA.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ password: 'Password123!' }),
    })
    assert.equal(delA.status, 200)

    const db1 = new Database(dbPath, { readonly: true })
    assert.equal(db1.prepare('SELECT owner_user_id FROM rooms WHERE id = ?').get(roomA)?.owner_user_id, profB.user.id)
    assert.equal(db1.prepare('SELECT created_by FROM kb_items WHERE room_id = ? LIMIT 1').get(roomA)?.created_by, 'ProfTargetB')
    db1.close()

    // Path 2: ProfC deletes own rooms + Class Memory, then deletes ProfC cleanly (zero orphans)
    const { roomId: roomC } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: profC.cookies.headerString, 'X-CSRF-Token': profC.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'ProfCRoom', mode: 'teaching' }),
    })).json()
    const sockC = await connectSocket(srv.baseUrl, { extraHeaders: { Cookie: profC.cookies.headerString } })
    t.after(() => sockC.disconnect())
    await new Promise((r) => { sockC.once('room-joined', r); sockC.emit('join-room', { roomId: roomC }) })
    sockC.emit('notes:save', { scope: 'shared', title: 'Purgeable Note', content: 'Note content to purge cleanly' })
    await new Promise((r) => setTimeout(r, 200))

    const purgeRoomsRes = await fetch(`${srv.baseUrl}/api/teacher/rooms`, {
      method: 'DELETE',
      headers: { Cookie: profC.cookies.headerString, 'X-CSRF-Token': profC.cookies.jar.collabos_csrf || '' },
    })
    assert.equal(purgeRoomsRes.status, 200)

    const delC = await fetch(`${srv.baseUrl}/api/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: profC.cookies.headerString, 'X-CSRF-Token': profC.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ password: 'Password123!' }),
    })
    assert.equal(delC.status, 200)

    const db2 = new Database(dbPath, { readonly: true })
    assert.equal(db2.prepare('SELECT COUNT(*) as c FROM rooms WHERE id = ? OR owner_user_id = ?').get(roomC, profC.user.id).c, 0)
    assert.equal(db2.prepare('SELECT COUNT(*) as c FROM kb_items WHERE room_id = ? OR created_by = ?').get(roomC, 'ProfPurgeC').c, 0)
    assert.equal(db2.prepare('SELECT COUNT(*) as c FROM kb_chunks WHERE room_id = ?').get(roomC).c, 0)
    db2.close()

    const tchUi = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/pages/TeacherPanel.jsx'), 'utf8')
    assert.match(tchUi, /transfer-rooms|Delete my account/i)
  })

  it('S5 & S6: Student export includes chat, checkpoints, personal notes & submission answers; Privacy page + backup retention configurable via DB_BACKUP_KEEP', async (t) => {
    const dbPath = createTempDbPath('collabos-prompt-s-exp')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      JWT_SECRET: TEST_JWT_SECRET,
      ADMIN_PASSWORD: TEST_ADMIN_PASS,
      DB_BACKUP_KEEP: '7',
      AI_EMBED_PROVIDER: 'local-hash',
    })
    t.after(() => srv.stop())

    const adm = extractCookies(await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Admin', password: TEST_ADMIN_PASS, portalRole: 'admin' }),
    }))
    const prof = await setupUser(srv.baseUrl, adm, { username: 'ProfExpS', email: 'profexps@test.local', role: 'teacher' })
    const stu = await setupUser(srv.baseUrl, adm, { username: 'StuExpS', email: 'stuexps@test.local', role: 'student' })

    const { roomId } = await (await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: prof.cookies.headerString, 'X-CSRF-Token': prof.cookies.jar.collabos_csrf || '' },
      body: JSON.stringify({ name: 'ExpRoomS', mode: 'exam' }),
    })).json()

    const db = new Database(dbPath)
    db.prepare("INSERT INTO chat_messages (room_id, username, message) VALUES (?, 'StuExpS', 'my exported chat msg')").run(roomId)
    db.prepare("INSERT INTO checkpoints (id, room_id, snapshot, label, author) VALUES ('cp-exp-1', ?, X'01', 'save1', 'StuExpS')").run(roomId)
    db.prepare("INSERT INTO room_notes (id, room_id, scope, owner_username, owner_user_id, title, content) VALUES ('rn-exp-1', ?, 'personal', 'StuExpS', ?, 'ExpNote', 'note body')").run(roomId, stu.user.id)
    db.prepare("INSERT INTO exam_questions (id, room_id, title, prompt, type) VALUES ('eq-exp-1', ?, 'CodeQ', 'solve', 'coding')").run(roomId)
    db.prepare("INSERT INTO exam_submissions (id, room_id, question_id, user_id, username, answer_code, language, score, max_score) VALUES ('es-exp-1', ?, 'eq-exp-1', ?, 'StuExpS', 'console.log(42)', 'javascript', 10, 10)").run(roomId, stu.user.id)
    db.prepare("INSERT INTO assignments (id, room_id, title) VALUES ('asg-exp-1', ?, 'HW1')").run(roomId)
    db.prepare("INSERT INTO assignment_submissions (id, room_id, assignment_id, user_id, username, files_json, notes, score) VALUES ('asub-exp-1', ?, 'asg-exp-1', ?, 'StuExpS', '[{\"name\":\"sol.py\",\"content\":\"print(7)\"}]', 'my notes', 95)").run(roomId, stu.user.id)
    db.close()

    const exp = await (await fetch(`${srv.baseUrl}/api/student/export-data`, {
      headers: { Cookie: stu.cookies.headerString },
    })).json()

    assert.ok(exp.chatMessages?.some((m) => m.message === 'my exported chat msg'), 'Export must include chatMessages')
    assert.ok(exp.checkpoints?.some((c) => c.id === 'cp-exp-1' && c.label === 'save1'), 'Export must include checkpoints')
    assert.ok(exp.personalNotes?.some((n) => n.title === 'ExpNote' && n.content === 'note body'), 'Export must include personalNotes')
    assert.ok(exp.examSubmissions?.some((s) => s.answerCode === 'console.log(42)'), 'Export must include examSubmissions with answers')
    assert.ok(exp.assignmentSubmissions?.some((s) => s.notes === 'my notes' && Array.isArray(s.files)), 'Export must include assignmentSubmissions with files/notes')

    const privInfo = await (await fetch(`${srv.baseUrl}/api/ai/privacy-info`)).json()
    assert.equal(privInfo.backupRetentionDays, 7, 'DB_BACKUP_KEEP env var must control backupRetentionDays')

    const privacyUi = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/pages/PrivacyPage.jsx'), 'utf8')
    assert.match(privacyUi, /backups keep deleted data/i)
    assert.match(privacyUi, /backupRetentionDays|14 days/i)
  })
})

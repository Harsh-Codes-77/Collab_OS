import Database from 'better-sqlite3'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'collabos.db')

let db

export function getDb() {
  if (!db) {
    db = new Database(DB_PATH)
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    runMigrations(db)
  }
  return db
}

function addColumnIfMissing(db, table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all()
  if (!cols.some(c => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }
}

function runMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      name TEXT,
      password_hash TEXT,
      max_participants INTEGER DEFAULT 10,
      default_language TEXT DEFAULT 'javascript',
      host_session_id TEXT,
      mode TEXT DEFAULT 'pairing',
      public_embed INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_active DATETIME DEFAULT CURRENT_TIMESTAMP,
      settings TEXT DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS yjs_snapshots (
      room_id TEXT PRIMARY KEY,
      snapshot BLOB NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id TEXT NOT NULL,
      username TEXT NOT NULL,
      message TEXT NOT NULL,
      user_color TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      file_id TEXT NOT NULL,
      relative_position TEXT NOT NULL,
      thread TEXT NOT NULL DEFAULT '[]',
      resolved INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS checkpoints (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      snapshot BLOB NOT NULL,
      label TEXT,
      author TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      color TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_active DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS room_participants (
      room_id TEXT NOT NULL,
      username TEXT NOT NULL,
      role TEXT DEFAULT 'participant',
      session_token TEXT,
      last_joined DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (room_id, username),
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS room_notes (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'shared',
      owner_username TEXT,
      title TEXT NOT NULL DEFAULT 'Untitled Note',
      content TEXT NOT NULL DEFAULT '',
      updated_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS interview_evaluations (
      room_id TEXT PRIMARY KEY,
      candidate_name TEXT DEFAULT '',
      problem_solving INTEGER DEFAULT 0,
      code_quality INTEGER DEFAULT 0,
      communication INTEGER DEFAULT 0,
      edge_cases INTEGER DEFAULT 0,
      recommendation TEXT DEFAULT 'pending',
      active_prompt_id TEXT,
      active_prompt_json TEXT,
      notes TEXT DEFAULT '',
      timer_duration INTEGER DEFAULT 2700,
      timer_remaining INTEGER DEFAULT 2700,
      timer_running INTEGER DEFAULT 0,
      timer_started_at INTEGER,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS exams (
      room_id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT 'Coding Assessment',
      description TEXT DEFAULT '',
      duration_minutes INTEGER DEFAULT 30,
      status TEXT NOT NULL DEFAULT 'draft',
      started_at INTEGER,
      paused_remaining_ms INTEGER,
      results_released INTEGER DEFAULT 0,
      strict_proctoring INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS exam_questions (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      order_index INTEGER DEFAULT 0,
      type TEXT NOT NULL DEFAULT 'coding',
      title TEXT NOT NULL,
      prompt TEXT NOT NULL,
      language TEXT DEFAULT 'javascript',
      starter_code TEXT DEFAULT '',
      test_cases TEXT DEFAULT '[]',
      options TEXT DEFAULT '[]',
      correct_option INTEGER DEFAULT 0,
      points INTEGER DEFAULT 10,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS exam_submissions (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      user_id TEXT,
      username TEXT NOT NULL,
      session_token TEXT,
      answer_code TEXT DEFAULT '',
      language TEXT DEFAULT 'javascript',
      selected_option INTEGER,
      score INTEGER DEFAULT 0,
      max_score INTEGER DEFAULT 0,
      passed_tests INTEGER DEFAULT 0,
      total_tests INTEGER DEFAULT 0,
      test_results TEXT DEFAULT '[]',
      attempt_number INTEGER DEFAULT 1,
      is_admin_override INTEGER DEFAULT 0,
      submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
      FOREIGN KEY (question_id) REFERENCES exam_questions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS exam_drafts (
      room_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT,
      code TEXT DEFAULT '',
      language TEXT DEFAULT 'javascript',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (room_id, question_id, user_id),
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
      FOREIGN KEY (question_id) REFERENCES exam_questions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS exam_proctor_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id TEXT NOT NULL,
      username TEXT NOT NULL,
      event_type TEXT NOT NULL,
      details TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS assignments (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      language TEXT DEFAULT 'javascript',
      starter_code TEXT DEFAULT '',
      attachment_name TEXT DEFAULT '',
      attachment_text TEXT DEFAULT '',
      max_points INTEGER DEFAULT 100,
      due_at TEXT DEFAULT '',
      created_by TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS assignment_submissions (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      assignment_id TEXT NOT NULL,
      username TEXT NOT NULL,
      files_json TEXT DEFAULT '[]',
      notes TEXT DEFAULT '',
      score INTEGER,
      max_points INTEGER DEFAULT 100,
      feedback TEXT DEFAULT '',
      status TEXT DEFAULT 'submitted',
      graded_by TEXT,
      submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      graded_at DATETIME,
      UNIQUE(room_id, assignment_id, username),
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
      FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'student',
      status TEXT NOT NULL DEFAULT 'active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_login DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS revoked_tokens (
      jti TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL,
      revoked_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS revoked_users (
      user_id TEXT PRIMARY KEY,
      revoked_before INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS room_bans (
      room_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      banned_by TEXT,
      ip_ua_hash TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (room_id, user_id),
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS room_member_state (
      room_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      is_kicked INTEGER DEFAULT 0,
      is_readonly INTEGER DEFAULT 0,
      has_teaching_write INTEGER DEFAULT 0,
      password_authorized_until INTEGER DEFAULT 0,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (room_id, user_id),
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS grade_change_requests (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      target_type TEXT NOT NULL,
      submission_id TEXT NOT NULL,
      student_username TEXT NOT NULL,
      current_score INTEGER DEFAULT 0,
      requested_score INTEGER NOT NULL,
      max_score INTEGER DEFAULT 100,
      reason TEXT NOT NULL,
      requested_by TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      resolved_by TEXT,
      resolution_note TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      resolved_at DATETIME
    );

    CREATE TABLE IF NOT EXISTS grade_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id TEXT NOT NULL,
      target_type TEXT NOT NULL,
      submission_id TEXT NOT NULL,
      student_username TEXT NOT NULL,
      old_score INTEGER,
      new_score INTEGER NOT NULL,
      actor_username TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS study_groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      invite_code TEXT NOT NULL UNIQUE,
      room_id TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS study_group_members (
      group_id TEXT NOT NULL,
      username TEXT NOT NULL,
      role TEXT DEFAULT 'member',
      joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (group_id, username),
      FOREIGN KEY (group_id) REFERENCES study_groups(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS study_group_problems (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      title TEXT NOT NULL,
      prompt TEXT DEFAULT '',
      language TEXT DEFAULT 'javascript',
      starter_code TEXT DEFAULT '',
      status TEXT DEFAULT 'todo',
      assigned_to TEXT DEFAULT '',
      added_by TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (group_id) REFERENCES study_groups(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_usage (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      tokens_in INTEGER DEFAULT 0,
      tokens_out INTEGER DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'completed',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS ai_usage_daily (
      day TEXT NOT NULL,
      room_id TEXT NOT NULL DEFAULT '',
      total_requests INTEGER DEFAULT 0,
      tokens_in INTEGER DEFAULT 0,
      tokens_out INTEGER DEFAULT 0,
      PRIMARY KEY (day, room_id)
    );

    CREATE TABLE IF NOT EXISTS ai_question_logs (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT DEFAULT '',
      mode TEXT DEFAULT 'coding',
      question TEXT NOT NULL,
      answer_preview TEXT DEFAULT '',
      not_covered INTEGER DEFAULT 0,
      source_ids_json TEXT DEFAULT '[]',
      model_used TEXT DEFAULT '',
      fallback_used INTEGER DEFAULT 0,
      tokens_in INTEGER DEFAULT 0,
      tokens_out INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS kb_items (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_id TEXT,
      title TEXT NOT NULL DEFAULT '',
      created_by TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'published',
      draft_text TEXT,
      draft_lines_json TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      deleted_at DATETIME
    );

    CREATE TABLE IF NOT EXISTS kb_chunks (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      text TEXT NOT NULL,
      embedding BLOB,
      embed_model TEXT DEFAULT '',
      embed_dim INTEGER DEFAULT 0,
      token_count INTEGER DEFAULT 0,
      meta_json TEXT DEFAULT '{}',
      FOREIGN KEY (item_id) REFERENCES kb_items(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      who TEXT NOT NULL,
      actor_user_id TEXT DEFAULT '',
      actor_role TEXT DEFAULT 'admin',
      what TEXT NOT NULL,
      target TEXT NOT NULL,
      details TEXT DEFAULT '',
      when_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS retired_usernames (
      username_lower TEXT PRIMARY KEY,
      deleted_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS kb_chunks_fts USING fts5(
      chunk_id UNINDEXED,
      room_id UNINDEXED,
      item_id UNINDEXED,
      text
    );

    CREATE INDEX IF NOT EXISTS idx_chat_room ON chat_messages(room_id);
    CREATE INDEX IF NOT EXISTS idx_comments_room ON comments(room_id);
    CREATE INDEX IF NOT EXISTS idx_checkpoints_room ON checkpoints(room_id);
    CREATE INDEX IF NOT EXISTS idx_rooms_last_active ON rooms(last_active);
    CREATE INDEX IF NOT EXISTS idx_room_participants_username ON room_participants(username);
    CREATE INDEX IF NOT EXISTS idx_room_notes_room_scope ON room_notes(room_id, scope);
    CREATE INDEX IF NOT EXISTS idx_exam_questions_room ON exam_questions(room_id);
    CREATE INDEX IF NOT EXISTS idx_exam_submissions_room ON exam_submissions(room_id);
    CREATE INDEX IF NOT EXISTS idx_exam_proctor_room ON exam_proctor_events(room_id);
    CREATE INDEX IF NOT EXISTS idx_assignments_room ON assignments(room_id);
    CREATE INDEX IF NOT EXISTS idx_assignment_subs_room ON assignment_submissions(room_id, assignment_id);
    CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
    CREATE INDEX IF NOT EXISTS idx_grade_req_status ON grade_change_requests(status);
    CREATE INDEX IF NOT EXISTS idx_study_groups_code ON study_groups(invite_code);
    CREATE INDEX IF NOT EXISTS idx_ai_usage_user_time ON ai_usage(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_usage_room_time ON ai_usage(room_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage(created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_qlogs_room_time ON ai_question_logs(room_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_qlogs_created ON ai_question_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_kb_items_room ON kb_items(room_id, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_kb_items_source ON kb_items(room_id, source_type, source_id);
    CREATE INDEX IF NOT EXISTS idx_kb_chunks_room ON kb_chunks(room_id, item_id);
    CREATE INDEX IF NOT EXISTS idx_admin_audit_when ON admin_audit_logs(when_at);
    CREATE INDEX IF NOT EXISTS idx_admin_audit_what ON admin_audit_logs(what);
  `)

  // Safe migrations for existing collabos.db files
  addColumnIfMissing(db, 'rooms', 'mode', "TEXT DEFAULT 'pairing'")
  addColumnIfMissing(db, 'rooms', 'public_embed', 'INTEGER DEFAULT 0')
  addColumnIfMissing(db, 'rooms', 'require_login', 'INTEGER DEFAULT 0')
  addColumnIfMissing(db, 'rooms', 'ai_enabled', 'INTEGER DEFAULT 1')
  addColumnIfMissing(db, 'rooms', 'ai_hints_only', 'INTEGER DEFAULT 0')
  addColumnIfMissing(db, 'rooms', 'ai_learn_enabled', 'INTEGER DEFAULT 1')
  addColumnIfMissing(db, 'rooms', 'ai_code_index_enabled', 'INTEGER DEFAULT 0')
  addColumnIfMissing(db, 'rooms', 'ai_code_excluded_files', "TEXT DEFAULT '[]'")
  addColumnIfMissing(db, 'rooms', 'keep_records', 'INTEGER DEFAULT 0')
  addColumnIfMissing(db, 'rooms', 'owner_user_id', 'TEXT')
  addColumnIfMissing(db, 'rooms', 'deleted_at', 'DATETIME')
  addColumnIfMissing(db, 'room_participants', 'session_token', 'TEXT')
  addColumnIfMissing(db, 'room_participants', 'user_id', 'TEXT')
  addColumnIfMissing(db, 'room_notes', 'source_filename', 'TEXT')
  addColumnIfMissing(db, 'room_notes', 'owner_user_id', 'TEXT')
  addColumnIfMissing(db, 'exam_submissions', 'user_id', 'TEXT')
  addColumnIfMissing(db, 'exam_submissions', 'attempt_number', 'INTEGER DEFAULT 1')
  addColumnIfMissing(db, 'exam_submissions', 'is_admin_override', 'INTEGER DEFAULT 0')
  addColumnIfMissing(db, 'exams', 'attempt_limit', 'INTEGER')
  addColumnIfMissing(db, 'assignment_submissions', 'user_id', 'TEXT')
  addColumnIfMissing(db, 'assignments', 'allow_late', 'INTEGER DEFAULT 0')
  addColumnIfMissing(db, 'assignments', 'include_attachment_in_kb', 'INTEGER DEFAULT 0')
  addColumnIfMissing(db, 'exam_proctor_events', 'user_id', 'TEXT')
  addColumnIfMissing(db, 'room_bans', 'ip_ua_hash', 'TEXT')
  addColumnIfMissing(db, 'kb_items', 'status', "TEXT NOT NULL DEFAULT 'published'")
  addColumnIfMissing(db, 'kb_items', 'draft_text', 'TEXT')
  addColumnIfMissing(db, 'kb_items', 'draft_lines_json', 'TEXT')
  addColumnIfMissing(db, 'kb_items', 'draft_meta_json', "TEXT DEFAULT '{}'")
  addColumnIfMissing(db, 'kb_chunks', 'embed_model', "TEXT DEFAULT ''")
  addColumnIfMissing(db, 'kb_chunks', 'embed_dim', 'INTEGER DEFAULT 0')
  addColumnIfMissing(db, 'users', 'ai_privacy_accepted_at', 'DATETIME')
  addColumnIfMissing(db, 'users', 'ai_privacy_provider', "TEXT DEFAULT ''")
  addColumnIfMissing(db, 'users', 'ai_privacy_version', "TEXT DEFAULT ''")
  addColumnIfMissing(db, 'users', 'email_verified', 'INTEGER DEFAULT 0')
  addColumnIfMissing(db, 'users', 'email_verified_at', 'DATETIME')
  addColumnIfMissing(db, 'users', 'email_verify_token_hash', 'TEXT')
  addColumnIfMissing(db, 'users', 'email_verify_expires_at', 'INTEGER')
  addColumnIfMissing(db, 'users', 'reset_token_hash', 'TEXT')
  addColumnIfMissing(db, 'users', 'reset_expires_at', 'INTEGER')
  addColumnIfMissing(db, 'ai_usage', 'status', "TEXT NOT NULL DEFAULT 'completed'")
  addColumnIfMissing(db, 'ai_question_logs', 'model_used', "TEXT DEFAULT ''")
  addColumnIfMissing(db, 'ai_question_logs', 'fallback_used', 'INTEGER DEFAULT 0')
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_users_verify_hash ON users(email_verify_token_hash);
    CREATE INDEX IF NOT EXISTS idx_users_reset_hash ON users(reset_token_hash);
  `)

  // Cleanup migration: remove any Class Memory items previously leaked by extract-document
  db.exec(`
    DELETE FROM kb_chunks WHERE item_id IN (SELECT id FROM kb_items WHERE source_id LIKE 'extract-%');
    DELETE FROM kb_chunks_fts WHERE item_id IN (SELECT id FROM kb_items WHERE source_id LIKE 'extract-%');
    DELETE FROM kb_items WHERE source_id LIKE 'extract-%';
  `)
  addColumnIfMissing(db, 'study_group_members', 'user_id', 'TEXT')

  // Rebuild legacy exam_submissions table if it still enforces UNIQUE(room_id, question_id, username)
  const subTableDef = db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='exam_submissions'`).get()
  if (subTableDef?.sql && /UNIQUE\s*\(/i.test(subTableDef.sql)) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE exam_submissions_new (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        question_id TEXT NOT NULL,
        user_id TEXT,
        username TEXT NOT NULL,
        session_token TEXT,
        answer_code TEXT DEFAULT '',
        language TEXT DEFAULT 'javascript',
        selected_option INTEGER,
        score INTEGER DEFAULT 0,
        max_score INTEGER DEFAULT 0,
        passed_tests INTEGER DEFAULT 0,
        total_tests INTEGER DEFAULT 0,
        test_results TEXT DEFAULT '[]',
        attempt_number INTEGER DEFAULT 1,
        is_admin_override INTEGER DEFAULT 0,
        submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
        FOREIGN KEY (question_id) REFERENCES exam_questions(id) ON DELETE CASCADE
      );
      INSERT INTO exam_submissions_new (id, room_id, question_id, user_id, username, session_token, answer_code, language, selected_option, score, max_score, passed_tests, total_tests, test_results, attempt_number, is_admin_override, submitted_at)
      SELECT id, room_id, question_id, user_id, username, session_token, answer_code, language, selected_option, score, max_score, passed_tests, total_tests, test_results, COALESCE(attempt_number, 1), COALESCE(is_admin_override, 0), submitted_at FROM exam_submissions;
      DROP TABLE exam_submissions;
      ALTER TABLE exam_submissions_new RENAME TO exam_submissions;
      PRAGMA foreign_keys = ON;
    `)
  }

  // Safe idempotent user_id backfill & index migration
  const migrateTx = db.transaction(() => {
    db.exec(`
      UPDATE room_participants
      SET user_id = COALESCE(
        (SELECT u.id FROM users u WHERE lower(u.username) = lower(room_participants.username) LIMIT 1),
        'legacy:' || username
      )
      WHERE user_id IS NULL;

      UPDATE rooms
      SET owner_user_id = (
        SELECT rp.user_id FROM room_participants rp
        WHERE rp.room_id = rooms.id AND rp.role = 'host' AND rp.user_id IS NOT NULL
        LIMIT 1
      )
      WHERE owner_user_id IS NULL;

      UPDATE room_notes
      SET owner_user_id = COALESCE(
        (SELECT u.id FROM users u WHERE lower(u.username) = lower(room_notes.owner_username) LIMIT 1),
        'legacy:' || owner_username
      )
      WHERE owner_user_id IS NULL AND scope = 'personal' AND owner_username IS NOT NULL;

      UPDATE exam_submissions
      SET user_id = COALESCE(
        (SELECT u.id FROM users u WHERE lower(u.username) = lower(exam_submissions.username) LIMIT 1),
        'legacy:' || username
      )
      WHERE user_id IS NULL;

      UPDATE assignment_submissions
      SET user_id = COALESCE(
        (SELECT u.id FROM users u WHERE lower(u.username) = lower(assignment_submissions.username) LIMIT 1),
        'legacy:' || username
      )
      WHERE user_id IS NULL;

      UPDATE exam_proctor_events
      SET user_id = COALESCE(
        (SELECT u.id FROM users u WHERE lower(u.username) = lower(exam_proctor_events.username) LIMIT 1),
        'legacy:' || username
      )
      WHERE user_id IS NULL;

      UPDATE study_group_members
      SET user_id = (
        SELECT u.id FROM users u WHERE lower(u.username) = lower(study_group_members.username) LIMIT 1
      )
      WHERE user_id IS NULL;
    `)

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_room_participants_uid ON room_participants(room_id, user_id);
      CREATE INDEX IF NOT EXISTS idx_room_notes_owner_uid ON room_notes(room_id, owner_user_id);
      CREATE INDEX IF NOT EXISTS idx_exam_subs_uid ON exam_submissions(room_id, question_id, user_id);
      CREATE INDEX IF NOT EXISTS idx_assign_subs_uid ON assignment_submissions(room_id, assignment_id, user_id);
      CREATE INDEX IF NOT EXISTS idx_rooms_owner_uid ON rooms(owner_user_id);
      CREATE INDEX IF NOT EXISTS idx_room_bans_ipua ON room_bans(room_id, ip_ua_hash);
      CREATE INDEX IF NOT EXISTS idx_study_group_members_uid ON study_group_members(group_id, user_id);
      CREATE INDEX IF NOT EXISTS idx_study_group_members_user ON study_group_members(user_id);
    `)
  })
  migrateTx()
}

export function closeDb() {
  if (db) {
    db.close()
    db = null
  }
}

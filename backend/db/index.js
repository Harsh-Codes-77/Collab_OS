import Database from 'better-sqlite3'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'collabos.db')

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
      submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(room_id, question_id, username),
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
  `)

  // Safe migrations for existing collabos.db files
  addColumnIfMissing(db, 'rooms', 'mode', "TEXT DEFAULT 'pairing'")
  addColumnIfMissing(db, 'rooms', 'public_embed', 'INTEGER DEFAULT 0')
  addColumnIfMissing(db, 'room_participants', 'session_token', 'TEXT')
  addColumnIfMissing(db, 'room_notes', 'source_filename', 'TEXT')
}

export function closeDb() {
  if (db) {
    db.close()
    db = null
  }
}

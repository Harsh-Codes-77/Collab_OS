# CollabOS — Collaborative IDE, Classroom, Interview & Assessment Platform

CollabOS is a full-stack real-time collaborative coding workspace designed for **pair programming, instructor-led live coding classes, technical interviews, timed coding/MCQ examinations, peer study squads, and source-grounded AI assistance (Class Memory RAG)**.

Every identity check, room permission, exam timer, grading lock, AI budget reservation, and sandbox execution is enforced **on the server**, never trusted from client UI state.

---

## High-Level Architecture

```
┌────────────────────────────────────────────────────────────────────────────┐
│                        Browser Client (frontend/)                          │
│  React 19 + Vite 7 + Tailwind CSS v4 + React Router v7                     │
│  Monaco Editor (local workers) ──► Yjs CRDT (y-monaco / y-socket.io)       │
│  WebRTC P2P (Audio/Video/Screen) + Browser Web Speech API (Host Notes)     │
└──────────────┬───────────────────────────────────────────┬─────────────────┘
               │ HTTPS REST + httpOnly Cookies + CSRF      │ Socket.IO (Main + /yjs)
               ▼                                           ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                       Node.js 22+ Server (backend/)                        │
│  Express 5 API + Zod Socket Validation (safeOn) + Proxy-Aware Rate Limits  │
│  SQLite (better-sqlite3 WAL + FTS5) ◄──► Local Yjs Docs + Snapshots        │
│  Document Extractor (mammoth + pdftotext) │ Mailer (nodemailer SMTP)       │
│  AI Service: Multi-provider LLM + @huggingface/transformers Local RAG      │
└──────────────────────────────────────┬─────────────────────────────────────┘
                                       │ Authenticated HTTP (RUNNER_URL) or Local Docker
                                       ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                 Isolated Code Sandbox (backend/runner/server.js)           │
│  Disposable Containers (--network none, --read-only, UID 65534, CPU/Mem)   │
│  Supports: JavaScript, TypeScript, Python, C, C++ (no shell execution)     │
└────────────────────────────────────────────────────────────────────────────┘
```

---

## Complete Tech Stack — What Was Used, Why & What For

### 1. Frontend (`frontend/`)

| Technology / Library | Version | Why It Was Chosen | What It Powers in CollabOS |
|---|---|---|---|
| **React & React DOM** | `19.1.1` | Component model with concurrent rendering and clean lazy-loading (`React.lazy` / `Suspense`). | All workspaces, dashboards, panels, modals, context providers (`AuthContext`, `RoomContext`), and `ErrorBoundary`. |
| **Vite** + `@vitejs/plugin-react` | `7.1.7` | Sub-second HMR during development and Rollup-powered manual chunk splitting in production. | Builds `frontend/dist` and splits heavy `monaco-editor` languages/workers into separate chunks (`vite.config.js`). |
| **Tailwind CSS** + `@tailwindcss/vite` | `4.3.2` | Zero-runtime CSS utility generation with CSS custom properties (`design-tokens.css`). | Responsive layout across mobile phones, tablets, and desktop IDE split panes. |
| **React Router DOM** | `7.18.1` | Declarative SPA routing with guarded role routes and fallback error/404 handling. | Public pages (`/`, `/modes`, `/ai-security`, `/architecture`, `/privacy`), auth routes (`/auth`, `/login`, `/teacher/login`, `/admin/login`, `/verify-email`, `/reset-password`), role portals (`/student`, `/teacher`, `/friends`, `/admin`), IDE (`/room/:roomId`), public embed (`/embed/:roomId`), and 404 fallback. |
| **Monaco Editor** (`monaco-editor`, `@monaco-editor/react`, `@monaco-editor/loader`) | `4.7.0` | Industry-standard VS Code editing experience with syntax highlighting, multi-file tabs, and diagnostics. | Bundled locally in `src/utils/monacoSetup.js` (no external CDN requests) with dedicated Vite web workers (`editor`, `json`, `css`, `html`, `ts`) so restricted campus/enterprise networks never stall on `"Loading..."`. |
| **Yjs** + **`y-monaco`** + **`y-socket.io`** | `13.6.31` | Mathematical CRDT convergence guarantees conflict-free concurrent edits even under packet reorder or reconnects. | Real-time code collaboration (`Y.Text` per file), virtual file tree sync (`y-monaco`), and live multi-cursor awareness indicators. |
| **Socket.IO Client** | `4.8.3` | Reliable WebSocket/long-polling transport with room multiplexing and clean disconnect semantics. | Room lifecycle, chat, teaching broadcasts/spotlights, live exam timers, AI response streaming, WebRTC signaling, and multi-tab session eviction notices. |
| **WebRTC (`RTCPeerConnection`)** | Browser API | Direct peer-to-peer media avoids routing high-bandwidth audio/video through the Node server. | Live audio/video/screen-sharing in Interview and Teaching rooms using STUN ICE servers + Socket.IO SDP/ICE signaling. |
| **Web Speech API (`SpeechRecognition`)** | Browser API | Zero-cost live browser transcription on the host's device because WebRTC media stays P2P. | Optional live lecture voice transcription for approved Teaching hosts into pending Class Memory review items. |
| **JSZip** + **FileSaver** | `3.10.1` / `2.0.5` | Pure client-side archive creation without extra server roundtrips. | Downloading multi-file room workspaces as `.zip` bundles or single files (`ExportMenu`). |
| **Prettier** | `3.9.5` | Deterministic in-browser code formatting without server load. | One-click formatting inside the IDE command palette and editor controls. |
| **Lucide React** | `1.24.0` | Lightweight tree-shakable SVG iconography. | Consistent UI icons across sidebar tools, room controls, panels, and dashboards. |
| **GSAP** + **Lenis** | `3.15.0` / `1.3.25` | GPU-composited animations and smooth scrolling for public showcase pages without weighing down the IDE bundle. | Landing page (`/`) and informative public overview animations (`MagneticButton`). |
| **qrcode.react** + **date-fns** | `4.2.0` / `4.4.0` | Instant client-side QR rendering and reliable date formatting. | Shareable session QR join codes and readable timestamps across submissions/exams/notes. |
| **ESLint** | `9.36.0` | Catches React hook dependency issues, unused symbols, and syntax hazards pre-build. | `npm run lint` verification before builds and commits. |

---

### 2. Backend & Infrastructure (`backend/`)

| Technology / Library | Version | Why It Was Chosen | What It Powers in CollabOS |
|---|---|---|---|
| **Node.js (ESM)** + **Express** | Node `22+` / Express `5.2.1` | Unified JavaScript stack across client/server and modern async route error propagation. | REST API endpoints, cookie/CSRF handling, static frontend serving in production, health checks, and reverse-proxy IP resolution (`TRUST_PROXY` + `proxy-addr`). |
| **Socket.IO** + **`y-socket.io`** + **`y-protocols`** + **`yjs`** | `4.8.3` / `1.1.3` / `1.0.7` / `13.6.31` | Server-authoritative room channels plus CRDT document state caching (`Y.Doc` in RAM persisted as binary snapshots). | Room membership/role enforcement, Yjs frame validation (type, 1 MB size cap, `try/catch` strike disconnects), host read-only enforcement, and periodic + shutdown snapshot persistence. |
| **Zod** | `4.6.7` | Strict runtime schema validation for untrusted client WebSocket payloads. | Every Socket.IO handler wraps payloads through `safeOn()` (`socketValidation.js`), rejecting null/malformed/oversized inputs without crashing Node. |
| **SQLite (`better-sqlite3`) + FTS5** | `12.11.1` | Synchronous, ACID transactional embedded DB in WAL mode—ideal for atomic AI usage reservations, rate checks, and zero-external-DB deployments. | Stores 30+ tables including `users`, `revoked_tokens`, `rooms`, `yjs_snapshots`, `checkpoints`, `room_bans`, `room_member_state`, `exams`, `exam_questions`, `exam_submissions`, `exam_drafts`, `exam_proctor_events`, `assignments`, `assignment_submissions`, `interview_evaluations`, `study_groups`, `grade_change_requests`, `grade_audit_logs`, `ai_usage`, `ai_question_logs`, `kb_items`, `kb_chunks`, and `kb_chunks_fts`. |
| **JSON Web Tokens (`jsonwebtoken`)** + **`bcrypt`** + **`cookie-parser`** | `9.0.3` / `6.0.0` / `1.4.7` | Stateless cryptographic tokens backed by server-side revocation tables + `httpOnly` browser cookies + CSRF tokens prevent XSS token theft. | Password hashing (max 128 chars), email verification & reset tokens, role-scoped `collabos_auth` cookies, short-lived `collabos_guest` tokens, and instant session revocation on logout/suspend/delete. |
| **Express Rate Limit** + **CORS** | `8.6.0` / `2.8.6` | Fine-grained abuse prevention per user/IP/account without blocking an entire school Wi-Fi IP during exams. | Separate JSON `429` limiters for login (account + IP spray), registration, guest issuance, per-email password resets (`RATE_LIMIT_FORGOT_IP_MAX`), token reset submissions, verification resends, account deletion, squad invite codes, and per-user general API limits, plus strict origin allowlisting (`ALLOWED_ORIGINS`). |
| **Isolated Docker Runner (`backend/execution.js` & `backend/runner/server.js`)** | Docker CLI | Untrusted student code must never run inside the app process or container; `/var/run/docker.sock` must never mount into the web app. | Runs JS, TS (`--experimental-transform-types`), Python (binary UTF-8 replacement harness), C, and C++20 (`512m` compile step + `128m` runtime cgroup memory/CPU/PID/timeout caps, explicit exit `137` OOM reporting, `--network none`, `--read-only`, UID `65534`, 4 KB per-test stdout truncation). Supports remote authenticated `RUNNER_URL` or disables cleanly when unavailable. |
| **Anthropic SDK** (`@anthropic-ai/sdk`) + **Fetch (OpenRouter / OpenAI-Compat / Groq)** | `1.23.0` | Multi-provider abstraction avoids vendor lock-in while supporting streaming responses and provider-agnostic cost caps. | Powers **AI Help** (`coding` & `class` modes) with `AbortController` timeouts, character/line hints-only limits, atomic `ai_usage` pre-reservations, prompt delimiter randomization, and provider error redaction. |
| **`@huggingface/transformers`** | `4.3.2` | Local `Xenova/all-MiniLM-L6-v2` feature-extraction runs inside Node with zero per-embedding API cost and offline caching in Docker builds. | Converts Class Memory chunks and student queries into `Float32` dense embeddings (`kb_chunks`), combined with SQLite **FTS5** keyword matching via **Reciprocal Rank Fusion (RRF)**. |
| **Multer** + **Mammoth** + **`poppler-utils` (`pdftotext`)** | `2.5.0` / `1.13.1` | Magic-byte verified uploads + battle-tested native PDF/DOCX extractors avoid vulnerable pure-JS PDF parsers. | Parses `.pdf`, `.docx`, `.txt`, `.md`, `.csv`, `.json` (5 MB max, 5s timeout) for Notes Hub or question-paper import into Exams (strictly excluded from Class Memory). |
| **Nodemailer** | `11.1.0` | Standard SMTP transport compatible with any school mail relay or transactional email provider. | Sends scanner-safe verification links (confirmed via `POST /api/auth/verify-email`, never consumed by `GET` scanners) and non-blocking 30-minute one-time password reset links (`POST /api/auth/forgot`, `POST /api/auth/reset`; gracefully returns `503` if SMTP is not configured). |
| **UUID** + **Dotenv** | `14.0.1` / `17.4.2` | Cryptographically strong unique IDs and local `.env` loading. | Generates room/item/request/audit IDs and loads environment configuration outside production containers. |
| **Node Test Runner (`node:test`)** + **`socket.io-client`** | Built-in / `4.8.4` | Built directly into Node with fast parallel execution, isolated temp SQLite files (`DB_PATH`), and real WebSocket/HTTP integration testing. | 33 test files (132 tests in `tests/*.test.js`) verifying RBAC, exam anti-leak rules, Socket/Yjs fuzzing resilience, AI rate/token limits, RAG safety, execution sandboxing, backup/restore permissions, privacy/deletion flows, and dependency completeness (`tests/deps.test.js`). |
| **Docker** + **Docker Compose** + **PM2** | Multi-stage / `ecosystem.config.cjs` | Reproducible production packaging (`node:22-bookworm-slim`) pre-downloading the local ML model during build (`PRELOAD_MODEL=1`). | Runs production builds under non-root `USER node` with persistent `/data` storage and `restart: unless-stopped`. |

---

## Core Features & Room Modes

Rooms are created explicitly via `POST /api/rooms` or Study Squad creation (`join-room` never auto-creates rooms) and enforce `deleted_at IS NULL` across HTTP, Socket.IO, Yjs, and fork endpoints:

1. **Pairing**: Collaborative multi-file IDE workspace supporting both registered accounts and signed guest sessions.
2. **Teaching Broadcast**: Host-controlled live classroom with cursor spotlighting (`host:force-spotlight`), global read-only toggle (`host:set-readonly`), per-student temporary write grants (`host:grant-write`), Notes Hub, and live lecture capture.
3. **Interview**: Authenticated host + candidate workspace with peer-to-peer WebRTC audio/video/screen sharing, private interviewer rubric & notes, host-pushed prompts (with hidden test cases stripped from candidates), rate-limited prompt test execution (`1 per 5s`), and sanitized paste activity alerts.
4. **Exam**: Timed coding + MCQ assessments with isolated per-student Yjs drafts and submissions, server-enforced durations & `attempt_limit` (default `1` MCQ / `3` coding), scores & hidden test results withheld until host releases results, sanitized proctor activity signals, and formula-safe CSV gradebook export.
5. **Friends Squads**: Private peer groups using `crypto.randomBytes` invite codes linked to collaborative coding rooms and problem checklists (keyed by `user_id`).
6. **AI Help & Class Memory (RAG)**:
   - Disabled server-side in `exam` and `interview` rooms and unavailable to guests.
   - Supports **Coding Help** (server-read active editor context, optional `hintsOnly` mode) and **Ask the Class** (hybrid FTS5 + embedding retrieval strictly scoped to host-published notes, docs, code snapshots, assignment descriptions, and voice transcripts).
   - Enforces versioned DPDP privacy consent before first use, per-user hourly/daily question limits, and per-user/room/global daily token caps.
   - **Data Rights & Account Deletion**: Complete inventory mapped in [docs/data-map.md](docs/data-map.md). Students can download a full JSON export (`GET /api/student/export-data` including profile, sessions, AI questions, grades, chat messages, checkpoints, personal notes, and submission answers), delete their AI history, or delete their account with current-password confirmation (`DELETE /api/account`). Account deletion scrubs or anonymizes all personal references (respecting per-room `keep_records`), retires the deleted username in `retired_usernames`, and blocks teachers who still host active classrooms (`409`) until they transfer rooms (`POST /api/teacher/transfer-rooms`) or purge rooms + Class Memory (`DELETE /api/teacher/rooms`).

---

## Roles & Governance (RBAC)

- **`student`**: Joins classes/pairing/squads, submits timed exams and assignments (enforced against `due_at` & `allowLate`), exports personal data, and views released results.
- **`teacher`**: Signs up into `pending` approval state until activated by Admin. Can host all room modes, build exams/assignments, import documents, push interview prompts, request grade changes, and curate Class Memory items. Cannot overwrite already-graded marks directly.
- **`admin`**: Dedicated `/admin/login` -> `/admin` portal to approve/suspend/manage users (protected against self-demotion/self-suspension and deleting the last active admin), manage rooms, approve/override marks (recorded in `grade_audit_logs`), and trigger embedding re-indexing.
- **`guest`**: Short-lived `collabos_guest` identity limited strictly to **Pairing** and **Friends Squad** rooms; cannot impersonate registered usernames or access AI Help.

---

## Repository Layout

```text
Collab_OS/
├── Dockerfile                # Multi-stage frontend build + non-root runtime + optional model preload
├── docker-compose.yml        # Single-instance compose deployment with persistent /data volume
├── ecosystem.config.cjs      # PM2 process config (backend + preview frontend)
├── .env.example              # Full environment variable template & defaults
├── docs/
│   └── data-map.md           # Full table/column inventory and retention rules for account deletion
├── sandbox/
│   └── cpp/Dockerfile        # Sandbox runtime image (Node 22 Alpine + gcc/g++/musl-dev C++20)
├── backend/
│   ├── server.js             # Express 5 REST routes, Socket.IO handlers, Yjs namespace & graceful shutdown
│   ├── socketValidation.js   # Zod schemas & safeOn wrapper for all WebSocket events
│   ├── execution.js          # Disposable Docker container runner (512m compile / 128m runtime) + test harness
│   ├── extractor.js          # Magic-byte validated PDF/DOCX/text extraction (pdftotext + mammoth)
│   ├── mailer.js             # Nodemailer SMTP helper for verification & password reset emails
│   ├── runner/server.js      # Standalone authenticated remote execution runner service
│   ├── scripts/
│   │   ├── download-model.js # Preloads @huggingface/transformers model into TRANSFORMERS_CACHE
│   │   └── restore-backup.js # Offline SQLite integrity-checked restore CLI with live-server lock guard
│   ├── ai/
│   │   ├── llm.js            # Anthropic / OpenRouter / OpenAI-compat / Groq streaming + timeouts
│   │   ├── embed.js          # Local transformers embedding loader + cosine similarity utilities
│   │   └── kb.js             # Chunking, FTS5 + vector RRF hybrid search & prompt sanitizer
│   ├── db/
│   │   ├── index.js          # SQLite schema initialization, WAL setup, indexes & migrations
│   │   ├── users.js          # User auth, JWT/guest signing, revocations, retired usernames, verification & reset tokens
│   │   ├── rooms.js          # Room CRUD, bans, member state & soft deletes
│   │   ├── yjs.js            # Binary CRDT snapshot storage & checkpoint history (max 50 auto)
│   │   ├── exam.js           # Exam timers, isolated per-student drafts/attempts & gradebook CSV
│   │   ├── assignments.js    # Assignments, due dates, late toggle & grading state
│   │   ├── interview.js      # Interview prompts, hidden tests, rubric & candidate notes
│   │   ├── groups.js         # Friends Squads CRUD & invite codes
│   │   ├── governance.js     # Teacher/Student/Admin overviews, grade requests & complete data export
│   │   ├── backup.js         # VACUUM INTO snapshots (0700/0600), off-disk copy, pruning & server lock guard
│   │   └── ai.js             # Usage reservations, daily rollups, question logs & 90-day purge
│   └── tests/                # 33 Node test files (RBAC, fuzzing, execution, AI/RAG, deletion, auth & backup suites)
└── frontend/
    ├── vite.config.js        # Tailwind v4 plugin + Monaco worker & chunk configuration
    └── src/
        ├── app/              # Router setup (App.jsx) & root styles
        ├── context/          # AuthContext (cookies/CSRF) & RoomContext (Socket.IO + Yjs bindings)
        ├── utils/            # Local Monaco worker setup (monacoSetup.js) & helpers
        ├── components/       # IDE panes (EditorPane, OutputConsole, ChatPanel, AIHelpPanel, ExamPanel,
        │                     # InterviewPanel, AssignmentsPanel, NotesHubPanel, WhiteboardPanel, etc.)
        └── pages/            # Public pages, role panels, Auth, VerifyEmail, ResetPassword & Embed
```

---

## Prerequisites & Setup

### First-time setup (System & Sandbox Dependencies)
- **Node.js `20+`** (Docker runtime uses **Node `22-bookworm-slim`**) and **npm**
- **`poppler-utils` (`pdftotext`)** for PDF document extraction:
  - Debian / Ubuntu: `sudo apt-get install -y poppler-utils`
  - macOS: `brew install poppler`
- **Docker Engine & Sandbox Images** (optional locally; required on whichever machine runs code execution):
  ```bash
  docker pull node:22-alpine
  docker pull python:3.12-slim
  cd backend && npm run build:sandbox
  ```
  - `npm run build:sandbox` builds `collabos-sandbox-cpp:latest` from [sandbox/cpp/Dockerfile](sandbox/cpp/Dockerfile) (Node 22 + GCC/G++ supporting **C++20** with `-std=c++20`, two-step `512m` compile / `128m` runtime).
  - **Supported execution languages**: `javascript` (includes browser-style `prompt()` / `alert()` / `confirm()` + `prompt-sync` stdin shims), `typescript` (types stripped/transformed at runtime via `--experimental-transform-types`, supporting `enum`/`namespace`/parameter properties without static type-checking), `python` (binary test-runner output handling), `c`, and `cpp` (`-std=c++20`; clean compile warnings suppressed on success). Java, Go, Rust, PHP, and Ruby are not executed.
  - Or point `RUNNER_URL` to a dedicated sandbox VM running `backend/runner/server.js`. **Never mount `/var/run/docker.sock` inside the CollabOS web container.**

### Environment Variables

Copy `.env.example` to `backend/.env` before starting locally:

| Variable | Description |
|---|---|
| `PORT` / `NODE_ENV` / `DB_PATH` | Backend port (`5000`), mode (`development`/`test`/`production`), and SQLite file path (`./collabos.db` or `/data/collabos.db`). |
| `DB_BACKUP_DIR` / `BACKUP_COPY_DIR` / `DB_BACKUP_KEEP` | Primary backup directory (`/data/backups`), optional secondary off-disk backup directory, and retained snapshot count (`14`). |
| `JWT_SECRET` / `ADMIN_PASSWORD` / `APP_BASE_URL` | Required in `production`: strong `JWT_SECRET` (32+ chars), `ADMIN_PASSWORD` (no default admin password), and valid `http(s)://` `APP_BASE_URL`. |
| `ALLOWED_ORIGINS` / `TRUST_PROXY` | Strict comma-separated CORS & Socket.IO allowlist and reverse-proxy hop count (default `0`). |
| `EDGE_SHARED_SECRET` | Shared secret between Cloudflare Pages `_worker.js` and the backend (`x-collabos-edge`). When set, real client IPs come from `x-real-ip` only when `x-collabos-edge` matches (ignoring spoofed forwarding headers), and in `production` direct `/api` & `/socket.io` traffic without it returns `403`. Set the exact same secret in `backend/.env` and as a Cloudflare Pages secret (`EDGE_SHARED_SECRET`). |
| `RUNNER_URL` / `RUNNER_SECRET` | Optional remote sandbox runner endpoint (`https://` required off-localhost) and Bearer secret. `RUNNER_HOST`, `RUNNER_MAX_CONCURRENT`, `RUNNER_REQUIRE_HEALTH_AUTH` configure the runner process. |
| `RATE_LIMIT_API_MAX` / `RATE_LIMIT_LOGIN_IP_MAX` / `RATE_LIMIT_FORGOT_IP_MAX` | General per-user API limit (`600/min`), per-IP login spray cap (`50/15m`), and per-IP forgot-password ceiling (`30/hr`; paired with `5/hr` per email). |
| `EXEC_IMAGE_NODE` / `EXEC_IMAGE_PYTHON` / `EXEC_IMAGE_CPP` / `EXEC_MEMORY_LIMIT` / `EXEC_CPU_LIMIT` / `EXEC_PIDS_LIMIT` | Sandbox container images (`node:22-alpine`, `python:3.12-slim`, `collabos-sandbox-cpp:latest`) and cgroup resource limits (`128m`, `0.5`, `64`). |
| `AI_PROVIDER` / `OPENROUTER_API_KEY` / `AI_API_KEY` / `AI_BASE_URL` / `ANTHROPIC_API_KEY` / `AI_MODEL` | Enables AI Help using OpenRouter, OpenAI-compatible/Groq endpoints, or Anthropic Claude. Leave `AI_MODEL` empty to use each provider's built-in default. |
| `AI_EMBED_MODEL` / `AI_EMBED_PROVIDER` / `TRANSFORMERS_CACHE` | Embedding model (`Xenova/all-MiniLM-L6-v2`) or `local-hash` for tests, plus local HuggingFace cache folder. |
| `AI_DAILY_TOKEN_CAP` / `AI_USER_DAILY_TOKENS` / `AI_ROOM_DAILY_TOKENS` / `AI_HOURLY_LIMIT` / `AI_DAILY_LIMIT` / `AI_NOTICE_VERSION` | Global, room, and user token/question budgets plus privacy notice version tracking. |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` | Optional SMTP configuration for scanner-safe email verification and password reset emails (`503` if unconfigured). |
| `VITE_BACKEND_URL` | Frontend build/dev API URL configured in `frontend/.env` (default `http://localhost:5000`; warns in production if unset on separate frontend hosting). |

### Running Locally

```bash
# 1. Backend
cd backend
npm install
npm run dev

# 2. Frontend (separate terminal)
cd frontend
npm install
npm run dev
```

### Verification Commands (Tests, Lint, Build)

```bash
# Backend integration, RBAC, AI, RAG & dependency suite (skips Docker execution tests if Docker is absent)
cd backend && npm test

# Frontend lint & production bundle
cd frontend && npm run lint && npm run build
```

---

## Production Deployment & Architectural Boundaries

### Docker Compose Deployment

```bash
docker compose up -d --build
```

- Uses `Dockerfile` (`PRELOAD_MODEL=1` by default so `@huggingface/transformers` caches `Xenova/all-MiniLM-L6-v2` into `/app/.transformers-cache` during build and runs offline as non-root `USER node`).
- Pass `--build-arg PRELOAD_MODEL=0` for lightweight builds when Class Memory AI is disabled.
- Configures `restart: unless-stopped` and mounts persistent storage at `/data` for SQLite.

### Running code execution safely

1. **Dedicated Runner Host (Recommended)**: Deploy `node backend/runner/server.js` on a separate VM with Docker installed and a private network route, setting `RUNNER_URL` and matching `RUNNER_SECRET`.
2. **Execution Disabled**: Omit Docker and `RUNNER_URL` — `GET /api/capabilities` reports `executionAvailable: false` and the UI displays **"Code execution is not available"**.

### Database Backups (`VACUUM INTO`) & Offsite Recovery

- CollabOS runs an automated **nightly SQLite backup** using SQLite `VACUUM INTO` (producing a clean, self-contained snapshot rather than copying live database/WAL files) stored at `/data/backups/collabos-YYYY-MM-DD.db` (`0700` directory, `0600` files, configurable via `DB_BACKUP_DIR`), keeping the **14 most recent** snapshots (`DB_BACKUP_KEEP`).
- Set `BACKUP_COPY_DIR` to replicate snapshots automatically to a separate mounted disk/volume. Restores can be run offline using `node backend/scripts/restore-backup.js <backup-file.db>` (which refuses to run while a live server lock is active).
- Administrators can also trigger an on-demand snapshot from the Admin Portal using the **"Backup now"** button (`POST /api/admin/backup`).
- **Copy backups off the server!** Storing backups on the same disk is not enough — if the host disk fails or the container volume is corrupted, both the database and `/data/backups` are lost together. Regularly replicate `/data/backups/*.db` off-server (for example via encrypted `rsync`/`scp` over SSH or syncing to S3/Backblaze B2 object storage):
  ```bash
  rsync -avz /var/lib/docker/volumes/collabos_data/_data/backups/ backup-user@offsite-host:/backups/collabos/
  ```
- **Restore**: stop the CollabOS server, remove stale `-wal`/`-shm` sidecars, copy the chosen `collabos-YYYY-MM-DD.db` snapshot over `DB_PATH`, and restart.

### Current Scaling Boundaries

- **Single-Instance Stateful Node Process**: Active `Y.Doc` memory rooms, Socket.IO room/call maps, execution semaphores, and default rate-limit counters live in process memory alongside local WAL SQLite. Do **not** scale across multiple load-balanced replicas without externalizing session/CRDT pub-sub state and database storage.
- **WebRTC NAT Traversal**: Live calls configure public STUN servers (`iceServers`), so restrictive symmetric corporate/campus firewalls require adding a TURN relay in production.

---

## Contributing & Open Source Governance

Contributions are welcome! Before opening an issue or pull request, please review:

- [Contributing Guide](CONTRIBUTING.md) — Local setup, coding & security invariants (`canAccessRoom`, `safeOn`, AI/exam protections), and required checks (`npm test`, ESLint, Vite build)
- [Code of Conduct](CODE_OF_CONDUCT.md) — Community standards for respectful collaboration
- [Security Policy](SECURITY.md) — Private responsible disclosure instructions for security vulnerabilities

---

## License

CollabOS is open-source software licensed under the [MIT License](LICENSE).

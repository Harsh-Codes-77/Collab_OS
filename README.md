# CollabOS — Collaborative IDE, Teaching, Interview & Assessment Platform

CollabOS is a real-time collaborative coding environment built with **React + Vite + Monaco Editor**, **Node.js + Express**, **Socket.IO**, **Yjs CRDTs**, and **SQLite (`better-sqlite3`)**.

---

## Roles, Accounts & Access Control

All identities, permissions, and room state transitions are verified on the server:

- **Authentication**: Signed JWTs stored in `httpOnly` cookies (`collabos_auth`) with double-submit CSRF protection (`X-CSRF-Token` matching `collabos_csrf`), email/password validation (passwords up to 128 chars, hashed with bcrypt), generic duplicate-account responses, and server-side revocation on logout, suspension, or user deletion (disconnecting both main and Yjs sockets immediately).
- **Roles**:
  - `student`: Can join classrooms, pairing rooms, and Friends Squads; take timed exams with private per-student drafts/answers; submit assignments (enforced against `due_at` and `allowLate`); view unreleased-safe results in Student Overview. Cannot create Teaching/Interview/Exam rooms or alter marks.
  - `teacher`: Registrations enter `pending` status and require Administrator approval before sign-in. Approved teachers can host Pairing, Teaching, Interview, and Exam rooms, manage questions/assignments, upload/extract documents, and submit **Grade Review Requests** to Admin (existing graded exam/assignment marks cannot be overwritten directly by teachers).
  - `admin`: Dedicated Admin portal (`/admin/login` -> `/admin`) to approve/suspend/manage users (with self-demote/self-suspend and last-active-admin protections), manage active/archived rooms, resolve grade requests, and override marks with immutable audit logging (`grade_audit_logs`).
  - `guest`: Signed short-lived guest tokens (`collabos_guest`) restricted strictly to **Pairing** and **Friends Squad** sessions. Guest names cannot impersonate registered usernames, and kicked guests are persisted in `room_bans` by user ID and IP + User-Agent hash.

---

## Room Modes

Rooms are created via `POST /api/rooms` or Study Squad creation (`join-room` never auto-creates rooms) and enforce `deleted_at IS NULL` across Socket.IO, Yjs, fork, and HTTP endpoints:

1. **Pairing**: Open collaborative editing for registered users and guests.
2. **Teaching**: Broadcast mode where the host controls write access (`host:grant-write`), read-only state (`host:set-readonly`), and viewport spotlighting (`host:force-spotlight`).
3. **Interview**: Authenticated candidate + host sessions with WebRTC audio/video/screen signaling, private interviewer rubric/notes, host-pushed prompts (with hidden test cases redacted for candidates), and rate-limited (`1 per 5s`) prompt test execution + paste activity alerts.
4. **Exam**: Timed coding + MCQ exams with private per-student drafts and answer isolation, server-side timer & auto-expiry enforcement, configurable `attempt_limit` (default `1` MCQ / `3` coding), withheld scores until host `release-results`, rate-limited/sanitized activity signals, and CSV gradebook export (formula-injection sanitized).
5. **Friends Squads**: Authenticated study groups (`crypto.randomBytes` invite codes) tied to shared `friends` coding rooms and problem checklists; membership is keyed by `user_id` and cleaned up on user deletion.

---

## Code Execution Sandbox

- There is **no public `/api/execute` endpoint**, and `'shell'` execution is removed.
- Supported languages: `javascript`, `typescript`, `python`, `c`, `cpp`.
- All user runs (`execute`, `exam:run-sample`, `exam:submit`, `interview:run-prompt-tests`) enforce global and per-user concurrency/rate limits and execute inside disposable Docker containers with `--network none`, `--read-only`, `--user 65534:65534`, `--cap-drop ALL`, `--security-opt no-new-privileges`, memory/CPU/PIDs/output/timeout caps, and 4KB per-test stdout truncation inside test harnesses. If Docker / remote runner is unavailable, execution is refused cleanly (never falling back to the host).

### Running code execution safely

Never mount `/var/run/docker.sock` into the CollabOS web application container — container escape from an app container with Docker socket access compromises the entire host.

CollabOS supports two safe production setups:
1. **Isolated Runner Host (Recommended)**: Run `backend/runner/server.js` on a dedicated sandbox host/VM with Docker installed, expose it privately with `RUNNER_SECRET` (16+ chars), and configure `RUNNER_URL` + `RUNNER_SECRET` on the CollabOS web app.
2. **Execution Disabled**: If neither `RUNNER_URL` nor local Docker is available, the server starts with `GET /api/capabilities` returning `executionAvailable: false` and the editor displays **"Code execution is not available"**.

---

## Prerequisites & Local Setup

- **Node.js 20+** and npm
- **`pdftotext` (`poppler-utils`)** for PDF document extraction (Notes Hub & Document Question Importer):
  - Debian / Ubuntu: `sudo apt-get install -y poppler-utils`
  - macOS: `brew install poppler`
- **Docker** (optional for local development execution; pull/build images):
  ```bash
  docker pull node:22-alpine
  docker pull python:3.12-slim
  docker build -t collabos-sandbox-cpp:latest -f backend/docker/Dockerfile.cpp backend/docker
  ```

### Environment Variables

Copy `.env.example` to `backend/.env` before running:

| Variable | Description |
|---|---|
| `PORT` | HTTP/Socket.IO server port (default `5000`) |
| `NODE_ENV` | `development`, `test`, or `production` |
| `DB_PATH` | SQLite database file path (keep outside git; default `./collabos.db`) |
| `JWT_SECRET` | Signing secret for user/guest JWTs (**required 32+ chars in production**) |
| `ADMIN_PASSWORD` | Seed password for initial `Admin` account (**required in production** if no admin exists) |
| `ADMIN_EMAIL` | Optional email for initial seeded Admin (default `admin@collabos.local`) |
| `ALLOWED_ORIGINS` | Comma-separated origin allowlist for HTTP CORS and Socket.IO |
| `TRUST_PROXY` | Proxy hop count passed to Express `trust proxy` for rate limiting (default `0`) |
| `RUNNER_URL` | Optional URL of isolated `backend/runner/server.js` sandbox host (`http://` allowed only for localhost/private IPs; otherwise `https://` required) |
| `RUNNER_SECRET` | Shared Bearer secret for authenticating requests to `RUNNER_URL` |
| `RUNNER_HOST` / `RUNNER_MAX_CONCURRENT` / `RUNNER_REQUIRE_HEALTH_AUTH` | Runner bind host (default `127.0.0.1`), parallel execution cap (default `4`), and optional `/health` auth (`1`) |
| `RATE_LIMIT_API_MAX` / `RATE_LIMIT_LOGIN_IP_MAX` | General per-user API limit (default `600/min`, warns if `<100`) and per-IP login spray limit (default `50/15m`) |
| `EXEC_IMAGE_NODE` / `EXEC_IMAGE_PYTHON` / `EXEC_IMAGE_CPP` | Override Docker sandbox images |
| `EXEC_MEMORY_LIMIT` / `EXEC_CPU_LIMIT` / `EXEC_PIDS_LIMIT` | Per-container resource caps (defaults `128m`, `0.5`, `64`) |
| `VITE_BACKEND_URL` | Frontend build-time API origin (in `frontend/.env`) |

### Running Locally

```bash
# Terminal 1: Backend
cd backend
npm install
npm run dev

# Terminal 2: Frontend
cd frontend
npm install
npm run dev
```

### Tests, Linting & Production Build

```bash
cd backend && npm test          # Skips Docker container tests automatically if docker info fails
cd frontend && npm run lint
cd frontend && npm run build
```

---

## Deployment & Architecture Notes

### Docker Build & Deploy

A `docker-compose.yml` is included at the repository root configured with `restart: unless-stopped` and persistent `/data` storage (and no `/var/run/docker.sock` mount):

```bash
docker compose up -d --build
```

Or run the container directly with `--restart unless-stopped`:

```bash
docker build -t collabos .
docker run -d \
  --restart unless-stopped \
  -p 5000:5000 \
  -v collabos_data:/data \
  -e NODE_ENV=production \
  -e JWT_SECRET="replace-with-32-plus-char-random-secret" \
  -e ADMIN_PASSWORD="replace-with-strong-admin-password" \
  -e ALLOWED_ORIGINS="https://your-domain.example" \
  -e TRUST_PROXY=1 \
  -e RUNNER_URL="http://private-runner-host:5050" \
  -e RUNNER_SECRET="replace-with-runner-secret" \
  collabos
```

### Single-Instance Architecture Limit

CollabOS currently runs as a **single-instance stateful Node.js process**:
- Active Yjs `Y.Doc` CRDT instances (`activeRooms`), active Socket.IO room/call maps, execution concurrency counters, and express rate-limit stores reside in local process memory.
- Persistence (`rooms`, `room_member_state`, `room_bans`, `snapshots`, `exams`, `assignments`, `study_groups`) uses local SQLite with WAL mode and is flushed cleanly on `SIGTERM` / `SIGINT`.
- Do **not** scale horizontally behind round-robin load balancing across multiple replicas without migrating rate-limit/socket state to Redis/pub-sub and replacing embedded SQLite with a shared database.

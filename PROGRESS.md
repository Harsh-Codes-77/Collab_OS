# CollabOS — Engineering Progress & Current Architecture

This log tracks completed engineering milestones and the verified production design of CollabOS.

## Core Workspace & Real-Time Collaboration
- Multi-file tree workspace (`Y.Map` files + `Y.Array` file tree + `Y.Text` buffers) bound to **local bundled Monaco Editor** (`@monaco-editor/loader`, lazy-loaded chunks via Vite `manualChunks`, zero public CDN dependency).
- Inline Yjs blame annotations, "While you were away" diffs, follow-me spotlight, raise-hand/pings (rate-limited), private local scratchpad, session Markdown/PR export (GitHub PAT kept strictly in memory), and room forking with server access & password enforcement.
- Public read-only iframe embeds (`/embed/:roomId`) with Yjs write & awareness drops and separate rate limiting.
- Graceful `SIGTERM` / `SIGINT` shutdown + `uncaughtException` / `unhandledRejection` safety handlers that emit `server-restarting`, flush all active Yjs snapshots, close connections, and close SQLite within 10 seconds.

## Authentication, Roles & Governance
- Signed JWT `httpOnly` cookie auth (`collabos_auth`) + `X-CSRF-Token` validation, strict email/password checks (max 128 chars), generic duplicate errors, and server-side token revocation (`revoked_tokens` / `revoked_users`) on logout, suspend, or user deletion (disconnecting main and Yjs sockets).
- Pending Teacher approval workflow (`status = 'pending'`) managed from the Admin Portal.
- Admin protections preventing self role/status mutation and preventing demotion, suspension, or deletion of the last active admin.
- Signed guest tokens (`collabos_guest`) restricted to `pairing` and `friends` modes, blocking registered-username impersonation, and enforcing IP + User-Agent hash bans in SQLite `room_bans`.
- Persistent room security state (`room_member_state` table for kicked, read-only, teaching write grants, and password authorization TTL) and explicit room creation (`join-room` rejects unknown or soft-deleted rooms).

## Teaching, Interview, Exam & Friends Modes
- Unified server-side authorization (`canAccessRoom(identity, roomId, action)`) gating Socket.IO, Yjs namespaces, fork, checkpoints, notes upload, and document extraction (`pdftotext` + Mammoth DOCX).
- **Exams**: Server-enforced lifecycle (`draft` / `active` / `paused` / `ended`), live duration updates adjusting `paused_remaining_ms`, isolated per-student private drafts & submissions keyed by `user_id`, configurable `attempt_limit` (default 1 MCQ / 3 coding), withheld MCQ/hidden-test scores until `results_released = 1` across both Exam Panel and Student Dashboard Overview, sanitized rate-limited proctor activity signals, decimal score support clamped to `0..max`, immutable admin grade overrides, and formula-safe CSV export.
- **Assignments**: ISO 8601 `due_at` validation at upsert, late submission blocking unless `allowLate` is enabled, grade lock after initial grading until host reopens, and decimal scoring.
- **Interviews**: Authenticated host/candidate rooms with redacted hidden test cases, `1 per 5s` rate limit on `interview:run-prompt-tests` restricted to host/candidate, and rate-limited sanitized `interview:paste-attempt` alerts.
- **Friends Squads**: `crypto.randomBytes` invite codes (legacy codes preserved), `user_id` membership tracking with automatic cleanup on user deletion, and `RATE_LIMIT`-protected `/api/groups/join`.

## Sandboxed Code Execution (Local Docker or Isolated Runner)
- Public `/api/execute` and `shell` execution are removed. All runs execute inside network-isolated, read-only, unprivileged Docker containers (`--network none`, `--read-only`, `--user 65534:65534`, `--cap-drop ALL`, memory/CPU/PID limits) or via an authenticated isolated runner service (`RUNNER_URL` + `RUNNER_SECRET`) without mounting `/var/run/docker.sock`.
- When neither Docker nor `RUNNER_URL` is configured, execution disables cleanly (`GET /api/capabilities` -> `executionAvailable: false`) and UI displays `"Code execution is not available"`.
- Per-test stdout truncated to 4KB inside Node/Python test harnesses with output buffer limits scaled dynamically by test count.

## Rate Limiting, Proxy & Hardening
- `TRUST_PROXY` env configuration for deployments behind reverse proxies.
- Split JSON (`{ error, retryAfterSeconds }`) rate limiters: login (`10/15m` per IP+identifier), register (`5/hr` per IP), guest auth + guest room creation (`10/10m` per IP), groups/join (`10/15m` per user), and general API (`600+/min` keyed by `userId` when authenticated so classroom traffic behind shared NAT/Wi-Fi is not penalized).
- Strict CORS and Socket.IO origin allowlisting via `ALLOWED_ORIGINS`.

## Known Architecture Constraint
- **Single-Instance Only**: Active CRDT documents, Socket.IO room memberships, run concurrency counters, and rate-limit buckets are stored in-memory within one Node process backed by local SQLite. Scaling across multiple backend instances requires external state/pub-sub stores.

# Contributing to CollabOS

Thank you for considering contributing to **CollabOS**! We welcome bug fixes, automated tests, security improvements, accessibility and UI polish, documentation updates, and well-scoped feature enhancements.

Please review our [Code of Conduct](CODE_OF_CONDUCT.md) and [Security Policy](SECURITY.md) before opening issues or pull requests.

---

## Table of Contents

1. [Getting Started](#getting-started)
2. [Project Structure](#project-structure)
3. [Development Workflow](#development-workflow)
4. [Engineering & Security Standards](#engineering--security-standards)
5. [Testing Requirements](#testing-requirements)
6. [Pull Request Process](#pull-request-process)

---

## Getting Started

### Prerequisites

- **Node.js `22+`** and **npm**
- **`poppler-utils` (`pdftotext`)** for PDF text extraction:
  - Debian / Ubuntu: `sudo apt-get install -y poppler-utils`
  - macOS: `brew install poppler`
- **Docker Engine** *(optional for local development — required only if testing sandboxed code execution; Docker-dependent backend tests automatically skip when Docker is absent)*:
  ```bash
  docker pull node:22-alpine
  docker pull python:3.12-slim
  cd backend && npm run build:sandbox
  ```

### Local Setup

1. **Fork and clone** the repository:
   ```bash
   git clone https://github.com/<your-username>/Collab_OS.git
   cd Collab_OS
   ```

2. **Install dependencies**:
   ```bash
   cd backend && npm install && cd ..
   cd frontend && npm install && cd ..
   ```

3. **Configure environment variables**:
   ```bash
   cp .env.example backend/.env
   ```
   Review `backend/.env` and customize any local settings you need. Never commit `.env` files, API keys, or SQLite database files (`*.db`, `*.db-wal`, `*.db-shm`).

4. **Start the backend & frontend dev servers** (in two terminals):
   ```bash
   # Terminal 1 — Backend (http://localhost:5000)
   cd backend && npm run dev

   # Terminal 2 — Frontend (http://localhost:5173)
   cd frontend && npm run dev
   ```

---

## Project Structure

- `backend/` — Express 5 REST API, Socket.IO + `/yjs` real-time collaboration server, SQLite (`better-sqlite3` + FTS5) storage layer (`backend/db/`), sandbox execution (`backend/execution.js`, `backend/runner/`), AI Help & Class Memory RAG (`backend/ai/`), and integration test suite (`backend/tests/`).
- `frontend/` — React 19 + Vite 7 + Tailwind CSS v4 SPA (`frontend/src/`), local Monaco Editor worker setup (`frontend/src/utils/monacoSetup.js`), Cloudflare Pages Worker proxy (`frontend/worker/index.js`), and CSP headers (`frontend/public/_headers`).
- `sandbox/cpp/` — Minimal Alpine container image (`node:22` + C++20 `g++`) used by the isolated code runner.
- `docs/` — Architecture, retention, and deletion inventories (`docs/data-map.md`).

---

## Development Workflow

1. Create a descriptive branch from `main`:
   ```bash
   git checkout -b fix/short-description
   # or: git checkout -b feat/short-description
   ```
2. For non-trivial changes or new capabilities, open an issue first to discuss scope and design before investing significant implementation time.
3. Write small, focused commits with clear messages explaining **why** the change is made.
4. Keep documentation accurate: if you add environment variables, routes, or architectural boundaries, update [.env.example](.env.example), [README.md](README.md), or [docs/data-map.md](docs/data-map.md) accordingly.

---

## Engineering & Security Standards

CollabOS enforces security, exam integrity, and tenancy rules **on the server**—never in UI visibility alone. Every contribution must uphold these invariants:

1. **Server-Authoritative Identity & Permissions**:
   - Always resolve identity from server-verified cookies/tokens (`resolveHttpIdentity`, `getIdentityFromSocket`) and authorize actions via `canAccessRoom(identity, roomId, action)`.
   - Never trust client-supplied `username`, `role`, `isHost`, user code context, or raw Yjs awareness/metadata fields.
2. **Input Validation & Resilience**:
   - Validate all new REST inputs and wrap every Socket.IO handler with Zod schemas via `safeOn()` (`backend/socketValidation.js`).
   - Treat malformed frames (including `/yjs` updates) safely inside `try/catch` so a single bad client payload can never crash the Node process.
3. **Code Execution & File Uploads**:
   - Never execute untrusted user code on the host process, and never mount `/var/run/docker.sock` inside the app container.
   - Preserve magic-byte validation, file-size limits, and native extraction safeguards in `backend/extractor.js`.
4. **AI & Exam Integrity**:
   - Keep AI endpoints and Class Memory indexing strictly disabled in `exam` and `interview` rooms.
   - Never index exam questions, answer keys, hidden test cases, or student submissions into Class Memory (`kb_items` / `kb_chunks`).
   - Strip/redact secrets, tokens, passwords, code, and chat text from error logs and webhook error payloads.
5. **Dependencies**:
   - Avoid adding unnecessary dependencies. Whenever you import a package in `backend/`, ensure it is pinned/listed in `backend/package.json` (`backend/tests/deps.test.js` checks all imports automatically).

---

## Testing Requirements

Every bug fix and feature must be accompanied by automated tests:

- **Write a regression test first** (`node:test` + `socket.io-client` with isolated temporary SQLite databases via `createTempDbPath` / `cleanupDbFiles` in `backend/tests/helpers/testServer.js`).
- **Mock external AI/SMTP calls cleanly** in tests; tests must never depend on live internet APIs or fail when Docker is absent (use clear test skips for Docker-only execution tests).
- Run all verification checks before opening a PR:

```bash
# 1. Full backend test suite
cd backend && npm test

# 2. Frontend ESLint & production bundle (including _worker.js)
cd frontend && npm run lint && npm run build

# 3. Vulnerability audit
cd backend && npm audit
cd ../frontend && npm audit
```

---

## Pull Request Process

1. Ensure your branch is rebased or merged cleanly with the latest `main`.
2. Verify all backend tests, frontend lint, and frontend build checks pass with zero failures or warnings.
3. Fill out the Pull Request template completely, linking any related issue and including screenshots/recordings for frontend changes.
4. Maintainers will review code quality, security boundaries, and test coverage before merging.

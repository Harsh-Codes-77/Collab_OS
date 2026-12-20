# CollabOS - Real-Time Collaborative Code Editor

CollabOS is a powerful, real-time collaborative code editor built for developers to write, share, and collaborate on code seamlessly. It features a premium, glassmorphism-inspired UI with smooth animations and robust conflict-free synchronization.

Whether you are conducting a technical interview, pair programming with a colleague, or teaching a class, CollabOS provides an instant, setup-free environment to code together at light speed.

## ✨ Differentiator Features

CollabOS goes beyond a simple synced text box. It includes a suite of differentiated features designed for real-world collaboration scenarios:

- **Multi-File Workspace & Persistence**: Create, rename, and manage files in a virtual tree that instantly syncs. All rooms and document states are persisted via SQLite — jump back in anytime from your personal **Sessions Dashboard**.
- **Live Inline Blame & Activity Diffs**: See exactly who wrote which line in real-time. If you step away, a "While you were away" diff summary shows you exactly what changed across all files.
- **Room Modes (Pairing, Teaching, Interview)**: Instantly configure a room for equal access, broadcast-only teaching, or candidate interviews (featuring paste-blocking and hidden host notes).
- **Spotlight & Presence**: Force-spotlight yourself so all participants' viewports automatically follow your cursor across files, or "ping" a user to grab their attention.
- **Code Execution**: Run JavaScript, TypeScript, and Python code directly in the browser with a live terminal output, powered by a secure execution proxy.
- **Inline Comments & Chat**: Drop threaded comments directly on lines of code. Export the entire session summary as a **Markdown PR** ready for GitHub.
- **Version History & Forks**: Auto-checkpoints every 5 minutes with manual saves. Need to experiment? Fork any live session into a clean new room instantly.
- **Public Embeds**: Generate read-only, responsive iframe embeds of your live code to share publicly, which can be revoked by the host at any time.
- **Private Scratchpad**: A purely local, unsynced Monaco editor panel for drafting logic before bringing it into the collaborative space.

## 🛠️ Technology Stack

**Frontend:**
- **React & Vite**: Fast, modern frontend framework and build tool.
- **Monaco Editor**: The core editor engine that powers VS Code, providing a familiar and powerful typing experience.
- **Tailwind CSS**: Utility-first CSS framework used for the glassmorphism styling and responsive design.
- **GSAP**: Industry-standard animation library for smooth UI entrance transitions.
- **Lucide React**: Beautiful, consistent iconography.

**Backend & Synchronization:**
- **Node.js & Express**: Lightweight backend server.
- **Socket.IO**: Enables real-time, bidirectional WebSocket communication.
- **Yjs & y-socket.io**: Handles the heavy lifting of conflict-free replicated data types (CRDTs) to ensure all clients stay perfectly in sync without data loss.
- **y-monaco**: Binds the Yjs document state directly to the Monaco Editor instance.

## 🚀 Getting Started

### Prerequisites

- **Node.js 20+** and npm
- **`pdftotext` (`poppler-utils`)** for PDF document extraction (Notes / Exam Auto-Importer):
  - Ubuntu / Debian: `sudo apt-get install -y poppler-utils`
  - macOS (Homebrew): `brew install poppler`
  - Windows: install Poppler for Windows and ensure `pdftotext` is on your `PATH`
- **Docker** (required for server-side code execution, sample tests, exam grading, and interview tests). Pull/build sandbox images:
  ```bash
  docker pull node:22-alpine
  docker pull python:3.12-slim
  docker build -t collabos-sandbox-cpp:latest -f backend/docker/Dockerfile.cpp backend/docker
  ```

### Environment Variables

Copy `.env.example` to `backend/.env` and set strong values before running in production:
- `JWT_SECRET` (required in production, minimum 32 characters)
- `ADMIN_PASSWORD` (required in production for seeding/bootstrapping the admin user)
- `ALLOWED_ORIGINS` (comma-separated frontend origins allowed by CORS and Socket.IO)
- `DB_PATH` (optional SQLite file path; keep outside git)

### 1. Start the Backend

Open a terminal and navigate to the backend directory:
```bash
cd backend
npm install
npm run dev
```
The backend server will start running on `http://localhost:5000`.

### 2. Start the Frontend

Open a second, separate terminal and navigate to the frontend directory:
```bash
cd frontend
npm install
npm run dev
```
The frontend application will start running on `http://localhost:5173`.

### 3. Docker Setup

Build the production image from the repository root:
```bash
docker build -t collabos .
```
Mount a persistent volume for `/data` and pass `JWT_SECRET`, `ADMIN_PASSWORD`, and `ALLOWED_ORIGINS`.

### Running code execution safely

Never mount `/var/run/docker.sock` into the CollabOS web application container — container escape from an app with socket access compromises the entire host.

CollabOS supports two safe production modes:
1. **Isolated Runner Host (Recommended)**: Deploy `backend/runner/server.js` on a dedicated sandbox host/VM with Docker installed, expose it over a private network with `RUNNER_SECRET`, and configure `RUNNER_URL` + `RUNNER_SECRET` on the CollabOS app container.
2. **Execution Disabled**: If neither `RUNNER_URL` nor local Docker is available, the app starts cleanly with `GET /api/capabilities` reporting `executionAvailable: false` and the UI showing **"Code execution is not available"**.

### 4. Tests & Linting

```bash
cd backend && npm test
cd frontend && npm run lint && npm run build
```

## 💡 How It Works

CollabOS relies on **CRDTs (Conflict-free Replicated Data Types)** via Yjs to manage state. Instead of constantly overwriting the entire document on the server, every keystroke is treated as a mathematical operation that is broadcasted via Socket.IO. The Yjs engine on each connected client merges these operations in real-time, ensuring that even if two people type on the same line at the exact same millisecond, the document remains perfectly consistent across all screens.

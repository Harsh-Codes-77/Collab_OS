# CollabOS - Real-Time Collaborative Code Editor

CollabOS is a powerful, real-time collaborative code editor built for developers to write, share, and collaborate on code seamlessly. It features a premium, glassmorphism-inspired UI with smooth animations and robust conflict-free synchronization.

Whether you are conducting a technical interview, pair programming with a colleague, or teaching a class, CollabOS provides an instant, setup-free environment to code together at light speed.

## ✨ Features

- **Real-Time Collaboration**: Powered by Yjs (CRDTs), multiple users can type in the same document simultaneously with zero conflicts.
- **Premium User Interface**: A stunning dark-mode aesthetic with glassmorphism sidebar, glowing accents, and smooth GSAP entrance animations.
- **Dynamic Rooms**: Create instant coding sessions. Share the URL with anyone to have them join your exact workspace.
- **Multi-Language Support**: Choose from JavaScript, TypeScript, Python, HTML, CSS, JSON, and Markdown. The selected language synchronizes across all users in the room instantly.
- **Active User Presence**: See exactly who is in the room with you via the active users list with online status indicators.
- **Export & Save**: One-click download of the current editor contents. Automatically detects and applies the correct file extension based on the active language.
- **Global Clear**: Instantly wipe the editor clean for everyone in the room when starting a new problem.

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

To run CollabOS locally, you will need to start both the backend server and the frontend development server.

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

### 3. Collaborate!

- Open your browser and go to `http://localhost:5173`.
- Enter your name and optionally specify a Room ID (if left blank, a random one will be generated).
- Share the URL from your browser's address bar with a friend or colleague.
- Start coding together!

## 💡 How It Works

CollabOS relies on **CRDTs (Conflict-free Replicated Data Types)** via Yjs to manage state. Instead of constantly overwriting the entire document on the server, every keystroke is treated as a mathematical operation that is broadcasted via Socket.IO. The Yjs engine on each connected client merges these operations in real-time, ensuring that even if two people type on the same line at the exact same millisecond, the document remains perfectly consistent across all screens.

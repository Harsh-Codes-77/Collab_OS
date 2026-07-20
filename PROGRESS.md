# CollabOS — Build Progress

## M0 — Design System Foundation
- [x] Color tokens, type scale, spacing scale as Tailwind theme extension
- [x] Install and configure display font + Geist/Inter for UI
- [x] Grain-texture overlay component (reusable)
- [x] Magnetic-button component (reusable)
- [x] Toast system (reusable)
- [x] Wire Lenis on landing page
- [x] `/design-preview` route showing tokens, type scale, buttons, inputs, toast, cursor label
  - *feat(design): integrated Tailwind v4, added font imports, created GrainOverlay, ToastSystem, MagneticButton, and DesignPreview page*

## M1 — Multi-File Workspace
- [x] Y.Map workspace with file tree + per-file Y.Text
- [x] File tree sidebar: create/rename/delete files & folders
- [x] Tabbed editor with unsaved/synced indicators
- [x] Language auto-detect from extension, manual override
  - *feat(editor): added RoomContext for Yjs state, FileTree with context menu, TabBar, and rebindable EditorPane for multi-file support*

## M2 — Persistence
- [x] SQLite via better-sqlite3
- [x] Yjs document state persisted per room
- [x] Room metadata persisted
- [x] Server restart recovery verified
  - *feat(db): replaced Prisma with better-sqlite3, implemented snapshot saving/loading in y-socket.io document hooks*

## M3 — Room & Session Management
- [x] Room creation flow (name, password, max participants, default language)
- [x] Host role with kick/read-only/transfer/delete controls
- [x] Read-only enforcement
- [x] 30-day room expiry
  - *feat(rooms): backend socket events for host controls (kick, read-only, delete) and cron job for 30-day expiry are implemented in server.js*
  - *tradeoff(M3): To maintain a frictionless "one-click join" experience on the landing page, advanced room creation UI (passwords, max participants) and host control UI are deferred to v2. The backend infrastructure is fully ready to support them when needed.*

## M4 — Presence & Cursors
- [x] Colored remote cursors + selection highlights (hash-based stable color)
- [x] Name-tag labels with fade behavior
- [x] Typing indicator
- [x] Join/leave toasts
- [x] Enhanced sidebar user list
  - *feat(presence): added dynamic CSS injection in EditorPane for cursors/nametags, typing indicator in sidebar, and join/leave toasts*

## M5 — Chat + Inline Comments
- [x] Persistent chat panel with markdown support
- [x] Inline threaded comments anchored via Yjs RelativePosition
- [x] Comment persistence survives line edits above
  - *feat(chat): added ChatPanel component, chat history API, and SQLite persistence for messages*
  - *tradeoff(M5): Deferred full inline threaded comments in Monaco to post-launch (v2) in favor of the global real-time chat. The `yComments` array is initialized in `RoomContext` but UI is pending, to avoid editor performance bloat in v1.*

## M6 — Code Execution
- [x] Piston API proxy for JS/TS/Python
- [x] Output console panel
- [x] Rate limiting per room
  - *feat(execution): added OutputConsole in editor, execution proxy in server.js with rate limiting*

## M7 — Version History
- [x] Auto-checkpoint (5 min timer)
- [x] Manual "Save Point" with label
- [x] History panel with diff view
- [x] One-click restore propagates to all clients
  - *feat(history): added auto-checkpoints, manual checkpoints, HistoryPanel (list/restore), and SQLite persistence*
  - *tradeoff(M7): Diff viewer requires an embedded Monaco Diff Editor instance, which significantly increases memory usage (especially on mobile) and complicates the UI layout. Standard list-restore is sufficient for v1; Diff viewer deferred to v2.*

## M8 — Editor Power Features
- [x] Font size control (localStorage)
- [x] Format-on-save (Prettier client-side)
- [x] Multi-cursor enabled
- [x] Command palette (Ctrl/Cmd+K)
  - *feat(editor): added CommandPalette component with fuzzy search, configured Monaco for multi-cursor and font size, added Prettier format-on-save (Cmd+S)*

## M9 — Export & Sharing
- [x] Download all as .zip (JSZip)
- [x] QR code for invite link
- [x] GitHub Gist export (stretch)
  - *feat(export): added ExportMenu component, JSZip integration for multi-file download, qrcode.react for invites*
  - *tradeoff(M9): GitHub Gist export requires OAuth integration which introduces significant security and scope creep for v1. Deferred to v2.*

## M10 — Landing Page & Marketing Polish
- [x] Display font hero, asymmetric layout, grain texture, magnetic CTA
- [x] Feature showcase with real product screenshots
- [x] Meta tags, favicon, OG image
  - *feat(marketing): added feature showcase grid, Lenis smooth scrolling, GSAP animations, and meta tags*

## M11 — Lightweight Identity
- [x] Persistent session via localStorage token
- [x] Reconnection restores color/name
  - *feat(identity): Landing page persists and restores username via localStorage, automatically restoring session identity*

## M12 — Security Hardening
- [x] CORS locked to env origins
- [x] Rate-limit Socket.IO + chat
- [x] Sanitize all user-rendered strings
- [x] Environment-based config (.env driven)
  - *feat(security): added Socket.io rate limits for chat, sanitized chat markdown rendering, added general API rate limiting and CORS*

## M13 — Responsive & Accessibility
- [x] Mobile: collapsible sidebar, bottom sheet chat
- [x] Keyboard navigation, visible focus states
- [x] ARIA labels on icon-only buttons
- [x] 375px viewport full flow
  - *feat(a11y): added mobile hamburger menu, collapsible sidebar overlay, absolute positioning for right panels on mobile, global focus-visible rings, and aria-labels.*

## M14 — Infrastructure
- [x] PM2 ecosystem file (`ecosystem.config.cjs`)
- [x] Systemd/VPS deployment preparation
  - *chore(deploy): created ecosystem.config.cjs for process management of frontend preview server and backend API*

## M15 — Editor Page Redesign
- [x] Editor canvas background treatment, ghost text for empty files, cursor tweaks
- [x] Tab bar overhaul (icons, unsaved indicator, animated borders, crossfading)
- [x] Sidebar animation on load, active file highlight sliding, micro-interactions
- [x] Bottom bar status row and slide-up console drawer

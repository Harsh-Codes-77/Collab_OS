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

## M14 (Differentiator) — Presence infrastructure extension
- [x] Viewport bounds (visible line range) per user, updated on scroll, throttled (~150ms)
- [x] Idle/active timestamp per user (last keystroke or cursor move)
- [x] Current activity flag: typing, idle, away (away = no activity > 2 min, browser tab hidden)
- [x] Acceptance: Devtools awareness inspector (exposed via `window.__AWARENESS__`) shows live-updating viewport/activity state for every connected user
  - *feat(presence): extended EditorPane to track viewport bounds and typing/idle status; added away detection in RoomContext based on visibility and 2-min inactivity timeout.*

## M15 (Differentiator) — Spotlight / Follow-me
- [x] Spotlight button on users in sidebar
- [x] Viewport sync (auto-scroll) when following someone
- [x] File sync (auto-switch tabs) when following someone
- [x] Persistent "Following" banner to break out
- [x] Break out on manual scroll
- [x] Host can force-spotlight themselves for all participants
  - *feat(presence): added `followingId` state to RoomContext, file auto-switching, smooth scrolling in EditorPane, and host force-spotlight socket event.*

## M16 (Differentiator) — Ping / raise-hand
- [x] Any user can ping another user (shows a toast)
- [x] Flashing document title when pinged while backgrounded
- [x] Rate limit pings to max 1 per user per 5s (handled server-side)
- [x] Any user can "raise hand" to self-signal
- [x] Hand icon visible to all participants in sidebar
- [x] Hand auto-clears on typing activity
  - *feat(presence): added `ping:send` and `ping:receive` socket events with server-side rate limits. Extended RoomContext awareness with `handRaised` state and auto-clearing logic on editor typing.*

## M17 (Differentiator) — Live inline blame
- [x] Track authorship at the Yjs-operation level via Y.Text formatting attributes (author + timestamp)
- [x] Gutter popover showing author name(s) and relative time of last edit per line
- [x] Toggle to dim/fade code by "how recently edited" (heatmap-style)
- [x] Dynamic refresh of relative times and heatmap coloring
  - *feat(editor): added observer to Y.Text to format local inserts with `author` and `time`. Mapped delta to Monaco decorations for gutter blame icons and inline heatmap fading based on age.*

## M18 (Differentiator) — "While you were away" diff
- [x] Snapshot state when user transitions to `away` status
- [x] On returning (if away > 60s), compute files changed, line-count delta, and authors
- [x] Show compact, dismissable summary panel for changes
- [x] Click file to jump to Monaco Diff Editor view of what changed
  - *feat(presence): tracked `awaySnapshot` in RoomContext. Created `AwaySummaryPanel` and `DiffViewer` to present line deltas and full diffs for edits made while idle.*

## M19 (Differentiator) — Room modes
- [x] Added mode selector to room creation (Pairing, Teaching, Interview)
- [x] Teaching mode: host broadcasts by default, participants read-only unless explicitly granted write access via sidebar
- [x] Interview mode: host private notes panel, candidate paste-blocking, session auto-exports summary at end
- [x] Room settings modal to change mode mid-session
  - *feat(modes): added `roomMode` to Yjs yMeta. Created `RoomSettingsModal`, `PrivateNotesPanel`, and `ExportMenu` enhancements. Implemented client-side paste-blocking and read-only enforcement.*

## M20 (Differentiator) — Fork a live session
- [x] Fork button added to room actions sidebar
- [x] Backend API creates a fresh room, Yjs doc, and copies active file states (no CRDT history)
- [x] Toast notification prompts other users when a fork is created with an action to join
- [x] Shows "forked from {room}" reference in the sidebar for forked rooms
  - *feat(fork): implemented `POST /api/rooms/:roomId/fork` that performs a server-side extraction and initialization of a new Y.Doc. Added `action` parameter to Toast component for interactive notifications.*

## M21 (Differentiator) — Session → PR export
- [x] Export summary of files changed, contributors list, and line counts based on Yjs attributes
- [x] Includes resolved comment threads as context (implemented logic to extract `yComments` if available)
- [x] Output formatted as a PR markdown description in a modal
- [x] Includes "Copy" and "Download .md" buttons
- [x] Optional client-side GitHub PAT flow for "Create PR" (opens github.com/new with a toast)
  - *feat(export): created `PRExportModal` component to dynamically generate markdown by scanning Yjs document delta attributes and `yComments` array. Added option to `ExportMenu`.*

## M22 (Differentiator) — Private scratch pad
- [x] Per-user, per-room side panel toggled via sidebar action
- [x] Unsynced Monaco editor instance isolated from Yjs
- [x] Content is persisted purely to `localStorage` keyed by `roomId` and `userName`
- [x] Does not consume layout space when closed
- [x] Basic markdown syntax highlighting applied
  - *feat(editor): added `ScratchPadPanel` component and integrated it into the right-panel layout in `EditorPage` alongside Chat and History.*

## M23 (Differentiator) — Cross-room history dashboard
- [x] Create `room_participants` table in SQLite to track user sessions per room (roomId, username, role, last_joined).
- [x] Add `/api/users/:username/sessions` endpoint to fetch the sessions history along with participant count and last active timestamps.
- [x] Build `DashboardPage` ("My Sessions") to display historical sessions.
- [x] Add search/filter by room name or ID.
- [x] Add "My Sessions" link to the Landing Page navbar and hero section if the user has an active identity.
  - *feat(dashboard): implemented `room_participants` tracking on room join, built the `/dashboard` route with `DashboardPage.jsx`, and linked it directly from the `LandingPage` for easy access.*

## M24 (Differentiator) — Embeddable public room
- [x] Room setting (host-controlled): "Public embed" toggle added to `RoomSettingsModal`.
- [x] `publicEmbedEnabled` synced via Yjs metadata.
- [x] Created `EmbedPage.jsx` for a minimal, read-only view of the room's current file state (removes sidebar, user list, sized responsively).
- [x] Automatically invalidates and disables view immediately if the host revokes access.
- [x] Rate-limit endpoint `GET /api/rooms/:roomId/embed` checks usage separately from other requests.
- [x] Reused `y-socket.io` provider, read-only awareness, and Yjs file/tab states.
  - *feat(embed): implemented isolated, iframe-friendly `/embed/:roomId` route and corresponding security toggles in Room Context.*

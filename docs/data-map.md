# CollabOS User Data Map

Inventory of every SQLite table and column referencing a user (by `user_id`, `owner_user_id`, `username`, `author`, `created_by`, or actor fields), how **account deletion** handles each table, and future schema hardening plans.

| Table | User-Referencing Column(s) | Link Type | Action on Account Delete | Why / Retention Rule |
|---|---|---|---|---|
| `users` | `id`, `username`, `email` | Primary identity | **Delete** row | Removes credentials, email, and profile. |
| `retired_usernames` | `username_lower` | Retired identifier | **Insert** `lower(username)` | Prevents a new signup from re-using a deleted username and inheriting legacy references. |
| `revoked_users` | `user_id` | Session revocation | **Delete** row | `users` row is gone so auth already rejects tokens; removes orphan `user_id`. |
| `rooms` | `owner_user_id`, `host_session_id` | Room owner | **Block (`409`) for Teachers** until transferred/deleted; `NULL` for soft-deleted/student rooms | Prevents orphan live classrooms/Class Memory (`kb_items`). Teachers explicitly transfer rooms to another teacher or purge rooms + Class Memory first. |
| `room_participants` | `user_id`, `username` | Room membership | **Delete** rows | Removes user session participation links. |
| `room_member_state` | `user_id` | Per-room kick/RO/write flags | **Delete** rows | Removes user access control state. |
| `room_bans` | `user_id`, `banned_by` | Room ban & issuer | **Delete** where `user_id` matches; **Anonymize** `banned_by` -> `'Deleted user'` | Removes banned target ID while keeping host-ban records attributable without PII. |
| `sessions` | `username`, `token` | Legacy session table | **Delete** rows matching username | Removes saved legacy session identity. |
| `chat_messages` | `username` | Chat message author | **Anonymize** `username` -> `'Deleted user'` | Preserves shared classroom conversation flow without exposing deleted student identity. |
| `checkpoints` | `author` | Snapshot creator | **Delete** rows where `lower(author)` matches | Removes personal checkpoint author attributions. |
| `room_notes` | `owner_user_id`, `owner_username`, `updated_by` | Note author / owner | **Delete** `personal` notes; **Anonymize** shared notes -> `'Deleted user'` | Deletes private notes while keeping shared class notes readable. |
| `exam_drafts` | `user_id`, `username` | Auto-saved exam draft | **Delete** rows | Removes in-progress student code drafts. |
| `exam_submissions` | `user_id`, `username`, `session_token` | Graded exam attempt | If room `keep_records = 1`: **Anonymize** (`user_id = NULL`, `username = 'Deleted user'`); else **Delete** | Respects school academic record retention (`keep_records`) while removing PII elsewhere. |
| `exam_proctor_events` | `user_id`, `username` | Activity signal log | If room `keep_records = 1`: **Anonymize** (`user_id = NULL`, `username = 'Deleted user'`); else **Delete** | Aligned with exam submission record retention per room. |
| `assignments` | `created_by` | Assignment creator | **Anonymize** `created_by` -> `'Deleted user'` | Preserves active room assignment definitions without deleted teacher name. |
| `assignment_submissions` | `user_id`, `username`, `graded_by` | Assignment submission & grader | If `keep_records = 1`: **Anonymize** student (`user_id = NULL`, `username = 'Deleted user'`); else **Delete**. **Anonymize** `graded_by` -> `'Deleted user'` | Respects `keep_records` per room for student work and strips deleted teacher names. |
| `grade_change_requests` | `student_username`, `requested_by`, `resolved_by` | Grade review request | If `keep_records = 1`: **Anonymize** matching usernames -> `'Deleted user'`; else **Delete** student requests | Keeps grade review audit trail intact only when academic records are kept. |
| `grade_audit_logs` | `student_username`, `actor_username` | Grade override audit log | If `keep_records = 1`: **Anonymize** matching usernames -> `'Deleted user'`; else **Delete** student rows | Balances immutable mark-change auditability with student deletion in standard rooms. |
| `study_groups` | `created_by` | Squad creator | **Anonymize** `created_by` -> `'Deleted user'` | Avoids breaking study squads shared with other members. |
| `study_group_members` | `user_id`, `username` | Squad membership | **Delete** rows | Removes deleted user from all squads. |
| `study_group_problems` | `assigned_to`, `added_by` | Squad problem tracker | **Clear** `assigned_to` -> `''`; **Anonymize** `added_by` -> `'Deleted user'` | Keeps shared problem list usable without retaining deleted username. |
| `ai_usage` | `user_id` | AI token reservation / billing log | **Delete** rows | Removes per-user AI usage logs (anonymous aggregate totals remain in `ai_usage_daily`). |
| `ai_question_logs` | `user_id`, `username` | AI question history | **Delete** rows | Permanently deletes prompt history linked to the user. |
| `kb_items` | `created_by` | Class Memory contributor | **Transfer** to target teacher or **Delete** (`kb_items`, `kb_chunks`, `kb_chunks_fts`) on room purge; fallback **Anonymize** `created_by` -> `'Deleted user'` | Prevents orphaned Class Memory entries when a teacher deletes their account. |
| `admin_audit_logs` | `who`, `actor_user_id`, `target`, `details` | Security & admin audit log | **Anonymize / redact** (`who` -> `'Deleted user'`, `actor_user_id` -> `''`, replace old `user_id`/`username` in `target`/`details`) | Preserves administrative event sequence while scrubbing the deleted account's PII. |

## Backup Retention Caveat

SQLite backups (`VACUUM INTO` snapshots stored in `DB_BACKUP_DIR`, default 14 backups configurable via `DB_BACKUP_KEEP`) are point-in-time snapshots and therefore still contain deleted user records until older backup files age out and are pruned.

## Long-Term Schema Follow-Up

- **Migrate remaining username text columns to `user_id` foreign keys** (`chat_messages`, `checkpoints`, `sessions`, `assignments.created_by`, `grade_change_requests`, `grade_audit_logs`, `study_groups.created_by`, `kb_items.created_by`) with `ON DELETE CASCADE` / `ON DELETE SET NULL` enforcement.
- **Unify `rooms.owner_user_id` / `host_session_id`**: eliminate legacy `host_session_id` username/token assumptions completely from schema.

# My AI Assistant — Security Audit Report (Pre-Deployment Hardened)

**Date:** 2026-12-20  
**Scope:** 8 SQL migrations, 3 Supabase Edge Functions (`gemini-proxy`, `web-search`, `assistant-tools`) + shared CORS module (`_shared/cors.ts`), private Storage bucket, Web client, Android client.

---

## 1. Security Control Verification

| Control | Status | Verification Evidence |
|---|---|---|
| Row Level Security (RLS) on all 8 user tables | **VERIFIED** | `profiles`, `conversations`, `messages`, `memories`, `user_preferences`, `attachments`, `notes`, `tasks` all enforce `REVOKE ALL FROM anon, PUBLIC`, `ENABLE + FORCE RLS`, and 4 owner-only CRUD policies (`auth.uid() = user_id`). |
| Parent conversation ownership on `messages` & `attachments` | **VERIFIED** | All `SELECT`, `INSERT`, `UPDATE`, `DELETE` policies verify parent conversation ownership via `EXISTS`. |
| Private Storage bucket (`user-attachments`) | **VERIFIED** | `public = false`, `5 MB` cap, folder-owner RLS `(storage.foldername(name))[1] = auth.uid()::text`. |
| Explicit Edge Function CORS Allowlist (SEC-02) | **VERIFIED** | Zero `Access-Control-Allow-Origin: *` across all Edge Functions. Enforces `ALLOWED_ORIGINS` (production) and separate `ALLOW_LOCAL_DEV_ORIGINS` toggle; rejects unexpected browser origins with HTTP `403`, handles `OPTIONS` preflight, keeps Android/non-browser requests working, and never treats CORS as authentication. |
| Server-side JWT Auth & User-Scoped Clients | **VERIFIED** | All 3 Edge Functions require `Authorization: Bearer <jwt>`, verify via `supabase.auth.getUser()`, and never use `service_role`. |
| Rate Limiting & RPC Hardening | **VERIFIED** | `ai_rate_limits` locked down; `SECURITY DEFINER` RPC clamps parameters and sets `search_path = pg_catalog, public`. |
| Android Reboot & Timezone Reminder Persistence (SEC-01) | **VERIFIED** | Added `RECEIVE_BOOT_COMPLETED` and `TaskReminderBootReceiver` (`BOOT_COMPLETED`, `TIMEZONE_CHANGED`, `TIME_SET`) backed by non-sensitive `ReminderRegistryStore` and deduplicating `ReminderReschedulePlanner`. |
| Secret Isolation, Injection & Prompt-Injection Defense | **VERIFIED** | `0` real secrets in repo, `0` `eval()`/`new Function()`/`dangerouslySetInnerHTML`, strict URL validator, untrusted search snippet boundary, attachment MIME/size/PDF-header checks, and confirmation gate before mutating/deleting user data. |

---

## 2. Findings Status (After Pre-Deployment Hardening)

| ID | Severity | Area | Resolution |
|---|---|---|---|
| SEC-01 | **Low** | Android Local Reminders | **RESOLVED (Code + Unit Tests; real-device test PENDING):** Added `TaskReminderBootReceiver`, `ReminderRegistryStore`, `ReminderReschedulePlanner` (deduplication, completed/disabled filtering, UTC trigger preservation), and unit tests in `Milestone8ToolsTest.kt`. |
| SEC-02 | **Low** | Edge Function CORS | **RESOLVED & TESTED (`PASSED`):** Removed all `Access-Control-Allow-Origin: *`; implemented `_shared/cors.ts` with explicit allowlist, local dev separation, `403` rejection of untrusted origins, and automated tests in `tests/cors-security.test.mjs`. |
| SEC-03 | **Info** | Live RLS Verification | **PREPARED (`PENDING` live credentials):** Expanded `tests/live-supabase.test.mjs` to test two-account isolation across all 8 user-owned tables and private Storage using synthetic data only (never `service_role`). |

**Open Critical / High / Medium / Low Code Findings:** **0**

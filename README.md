# Supabase Backend — My AI Assistant

This directory contains the PostgreSQL database migrations, Row Level Security (RLS) policies, local configuration, and Edge Function scaffolds for **My AI Assistant**.

## Free-First & Security Rules

- Uses the **Supabase Free** tier (PostgreSQL + Auth + Edge Functions). No paid add-ons or billing are required.
- **`SUPABASE_SERVICE_ROLE_KEY` and `GEMINI_API_KEY` must NEVER be placed in Android or Web clients.**
- All 5 user-owned tables revoke `anon` and `PUBLIC` privileges and enforce `ENABLE` + `FORCE ROW LEVEL SECURITY`.
- Do not deploy migrations or Edge Functions until you explicitly review and approve them in your own Supabase project.

## Directory Contents

- `migrations/202612200001_initial_schema.sql` — Creates `profiles`, `conversations`, `messages`, `memories`, `user_preferences`, indexes, `updated_at` triggers, and the `handle_new_user` signup trigger.
- `migrations/202612200002_rls_policies.sql` — Revokes `anon`/`PUBLIC` access, grants `authenticated` access, and enforces per-user RLS on all 5 tables.
- `functions/gemini-proxy/index.ts` — Server-only Edge Function scaffold (Gemini integration deferred to a later milestone).
- `config.toml` — Local Supabase CLI configuration.
- `.env.example` — Server-only secret template.

## Setup Instructions (Free Supabase Project)

1. **Create a free Supabase project** at [supabase.com](https://supabase.com/) (separate from any other project such as MyChat).
2. **Apply SQL migrations** (choose one method):
   - **Supabase CLI**:
     ```bash
     supabase link --project-ref <your-project-ref>
     supabase db push
     ```
   - **Supabase Dashboard SQL Editor**: Run `migrations/202612200001_initial_schema.sql` first, then `migrations/202612200002_rls_policies.sql`.
3. **Configure Email OTP in Supabase Dashboard**:
   - Navigate to **Authentication → Providers → Email** and ensure **Email** provider is enabled.
   - Navigate to **Authentication → Email Templates → Magic Link** and include `{{ .Token }}` in the email body so users receive a 6-digit OTP code they can enter on both Android and Web.
4. **Configure client environment files (public anon key only)**:
   - **Web**: Copy `web/.env.example` → `web/.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
   - **Android**: Copy `android/local.properties.example` → `android/local.properties` and set `SUPABASE_URL` and `SUPABASE_ANON_KEY`.

## Documentation

- Database tables, indexes, and RLS matrix: [`../docs/database-schema.md`](../docs/database-schema.md)
- Email OTP authentication flow: [`../docs/authentication-flow.md`](../docs/authentication-flow.md)

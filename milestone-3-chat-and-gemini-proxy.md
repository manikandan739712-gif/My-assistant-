# Milestone 3 — Conversations, Messages & Gemini AI Proxy

## Architecture

Both the **Android** and **Web** clients read and write the same Supabase PostgreSQL tables (`public.conversations` and `public.messages`) using the authenticated user's JWT and Row Level Security (RLS), and invoke the same `gemini-proxy` Supabase Edge Function for AI replies.

```text
Android / Web Client (User JWT + Public Anon Key)
  ├── Direct RLS-protected PostgREST calls:
  │     • conversations: create, list, rename, delete
  │     • messages: load chronological history
  └── POST /functions/v1/gemini-proxy
        ├── Verifies user JWT (supabase.auth.getUser())
        ├── Validates UUID + message length (1..4000 chars)
        ├── Verifies conversation ownership under RLS
        ├── Enforces per-user rate limit (check_and_increment_ai_rate_limit RPC)
        ├── Saves user message -> calls Gemini API using server-only GEMINI_API_KEY
        ├── Streams SSE deltas (stream: true) or returns JSON (stream: false)
        └── Saves assistant message -> triggers conversations.updated_at refresh
```

## Security Properties

- **No `service_role` key in clients or Edge Function**: `gemini-proxy` operates with the caller's verified JWT + `SUPABASE_ANON_KEY`, so PostgreSQL RLS remains enforced end-to-end.
- **Server-only `GEMINI_API_KEY`**: Passed to Google's Gemini API via the `x-goog-api-key` header inside the Edge Function (never in URLs, logs, or client bundles).
- **Rate Limiting**: Default `20` requests per `60` seconds per authenticated user via `public.ai_rate_limits` and `public.check_and_increment_ai_rate_limit`, overridable with `AI_RATE_LIMIT_MAX` and `AI_RATE_LIMIT_WINDOW_SEC` server secrets.

## Edge Function Request & Response Contract

### Request (`POST /functions/v1/gemini-proxy`)

Headers:
- `Authorization: Bearer <user_access_token>`
- `apikey: <supabase_anon_key>`
- `Content-Type: application/json`

Body:
```json
{
  "conversationId": "<uuid>",
  "message": "Hello!",
  "stream": true
}
```

### Responses

- **Streaming (`stream: true`)** — `text/event-stream` lines:
  - `data: {"type":"user_message","userMessage":{...}}`
  - `data: {"type":"delta","delta":"..."}`
  - `data: {"type":"done","userMessage":{...},"assistantMessage":{...}}`
  - `data: {"type":"error","error":"..."}`
- **Standard JSON (`stream: false`)** — `200 OK`:
  - `{"userMessage":{...},"assistantMessage":{...}}`
- **Error Statuses**: `400` (invalid input), `401` (unauthorized), `404` (conversation not owned/not found), `429` (rate limit with `Retry-After`), `502` (upstream Gemini error), `503` (`GEMINI_API_KEY` not configured).

## Setup (Do Not Deploy Without Reviewing First)

1. Apply migration `supabase/migrations/202612200003_chat_and_rate_limits.sql` after migrations `0001` and `0002`.
2. Set your verified Gemini API key as a Supabase secret:
   ```bash
   supabase secrets set GEMINI_API_KEY="your_verified_key"
   ```
3. When ready to deploy:
   ```bash
   supabase functions deploy gemini-proxy
   ```

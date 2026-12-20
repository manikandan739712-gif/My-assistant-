# My AI Assistant — Manual Deployment Guide (Pre-Deployment Hardened)

> **IMPORTANT:** Do **not** run any command in this guide until you have reviewed `FINAL_QA_REPORT.md` and `SECURITY_AUDIT.md` and explicitly decided to deploy. Nothing has been deployed automatically.

---

## 1. Required Environment Variables & Where to Configure Them

### A. Supabase Edge Function Secrets (Server-Only — NEVER put in Web or Android)
- `GEMINI_API_KEY` — Google AI Studio API key (free tier available, no card required).
- `GEMINI_MODEL` — Optional (defaults to `gemini-2.5-flash`).
- `SEARCH_PROVIDER` — `tavily` (recommended free-first default, 1,000 credits/month, no card required) or `brave` (optional, requires card).
- `TAVILY_API_KEY` — Free Tavily Researcher API key (when `SEARCH_PROVIDER=tavily`).
- `ALLOWED_ORIGINS` — Comma-separated production Web origins (e.g., `https://assistant.yourdomain.com`). Never use `*`.
- `ALLOW_LOCAL_DEV_ORIGINS` — Set to `false` in production (`true` only for local dev with `http://localhost:*`).
- `AI_RATE_LIMIT_MAX` (default `20`/`30`) and `AI_RATE_LIMIT_WINDOW_SEC` (default `60`).

### B. Web App (`web/.env.local` or Hosting Provider Env Vars — Public Client Only)
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

### C. Android App (`android/local.properties` — Public Client Only)
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`

---

## 2. Step-by-Step Manual Deployment Commands

### Step 1 — Link Supabase Project & Apply Migrations (M1–M8)
```bash
supabase login
supabase link --project-ref <YOUR_PROJECT_REF>
supabase db push
```

### Step 2 — Configure Server Secrets & Deploy Edge Functions
```bash
supabase secrets set \
  GEMINI_API_KEY="<YOUR_GEMINI_API_KEY>" \
  GEMINI_MODEL="gemini-2.5-flash" \
  SEARCH_PROVIDER="tavily" \
  TAVILY_API_KEY="<YOUR_TAVILY_API_KEY>" \
  ALLOWED_ORIGINS="https://<YOUR_WEB_DOMAIN>" \
  ALLOW_LOCAL_DEV_ORIGINS="false"

supabase functions deploy gemini-proxy --no-verify-jwt=false
supabase functions deploy web-search --no-verify-jwt=false
supabase functions deploy assistant-tools --no-verify-jwt=false
```

### Step 3 — Run Live Two-Account RLS & Storage Tests
```bash
SUPABASE_URL="https://<YOUR_PROJECT_REF>.supabase.co" \
SUPABASE_ANON_KEY="<YOUR_SUPABASE_ANON_KEY>" \
TEST_USER_A_JWT="<USER_A_ACCESS_TOKEN>" \
TEST_USER_B_JWT="<USER_B_ACCESS_TOKEN>" \
node --test tests/live-supabase.test.mjs
```

### Step 4 — Build & Deploy Web App
```bash
cd web
cp .env.example .env.local
npm ci
npm run build
# Deploy web/dist/ to your chosen static host (ensure its URL matches ALLOWED_ORIGINS)
```

### Step 5 — Build & Test Android App (Local Android Studio/SDK or GitHub Actions CI)
- **GitHub Actions CI:** Push `android/**` or trigger `.github/workflows/android-apk.yml` (`workflow_dispatch`) to run `gradle testDebugUnitTest assembleDebug` and download the `my-ai-assistant-debug-apk` artifact (`android/app/build/outputs/apk/debug/app-debug.apk`).
- **Local Machine with Android SDK + Gradle 8.9:**
```bash
cd android
cp local.properties.example local.properties
gradle testDebugUnitTest assembleDebug --no-daemon
```

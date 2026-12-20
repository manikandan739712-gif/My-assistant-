import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const migrationsDir = path.resolve("supabase/migrations");
const m1 = fs.readFileSync(path.join(migrationsDir, "202612200001_initial_schema.sql"), "utf8");
const m2 = fs.readFileSync(path.join(migrationsDir, "202612200002_rls_policies.sql"), "utf8");
const m3 = fs.readFileSync(path.join(migrationsDir, "202612200003_chat_and_rate_limits.sql"), "utf8");
const m4 = fs.readFileSync(path.join(migrationsDir, "202612200004_security_hardening_and_idempotency.sql"), "utf8");
const m5 = fs.readFileSync(path.join(migrationsDir, "202612200005_personal_memory_system.sql"), "utf8");
const m6 = fs.readFileSync(path.join(migrationsDir, "202612200006_attachments_and_storage.sql"), "utf8");
const m7 = fs.readFileSync(path.join(migrationsDir, "202612200007_search_sources.sql"), "utf8");

test("all 5 core user-owned tables enforce REVOKE anon/PUBLIC, ENABLE+FORCE RLS, and 4 CRUD policies", () => {
  const tables = ["profiles", "conversations", "messages", "memories", "user_preferences"];
  for (const table of tables) {
    assert.ok(m1.includes(`CREATE TABLE IF NOT EXISTS public.${table}`), `Missing table ${table}`);
    assert.ok(m2.includes(`REVOKE ALL ON TABLE public.${table} FROM PUBLIC, anon;`), `Missing REVOKE on ${table}`);
    assert.ok(m2.includes(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`), `Missing ENABLE RLS on ${table}`);
    assert.ok(m2.includes(`ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY;`), `Missing FORCE RLS on ${table}`);
    for (const op of ["select", "insert", "update", "delete"]) {
      assert.ok(m2.includes(`CREATE POLICY "${table}_${op}_own"`), `Missing ${op} policy on ${table}`);
    }
  }
});

test("messages RLS policies enforce parent conversation ownership via EXISTS (SELECT, INSERT, UPDATE USING+WITH CHECK, DELETE)", () => {
  const existsMatches = m2.match(/FROM public\.conversations c/g) ?? [];
  assert.equal(existsMatches.length, 5, "Expected 5 EXISTS conversation ownership checks across all messages policies");
});

test("ai_rate_limits is completely locked down and RPC clamps caller parameters", () => {
  assert.ok(m3.includes("REVOKE ALL ON TABLE public.ai_rate_limits FROM PUBLIC, anon, authenticated;"));
  assert.ok(m3.includes("ALTER TABLE public.ai_rate_limits ENABLE ROW LEVEL SECURITY;"));
  assert.ok(m3.includes("ALTER TABLE public.ai_rate_limits FORCE ROW LEVEL SECURITY;"));
  assert.ok(m4.includes("LEAST(GREATEST(COALESCE(p_max_requests, 20), 1), 60)"));
  assert.ok(m4.includes("LEAST(GREATEST(COALESCE(p_window_seconds, 60), 10), 3600)"));
  assert.ok(m4.includes("SET search_path = pg_catalog, public"));
});

test("duplicate message prevention idempotency index exists", () => {
  assert.ok(m4.includes("ADD COLUMN IF NOT EXISTS client_message_id uuid;"));
  assert.ok(m4.includes("CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_idempotency"));
});

test("Milestone 5 memories migration enforces user approval, category constraints, duplicate index, and privacy flags", () => {
  assert.ok(m5.includes("CHECK (source IN ('manual', 'conversation_approved'))"));
  assert.ok(m5.includes("CHECK (user_approved = true)"));
  assert.ok(m5.includes("CHECK (category IN ('preferences', 'projects', 'goals', 'routine', 'general'))"));
  assert.ok(m5.includes("CREATE UNIQUE INDEX IF NOT EXISTS idx_memories_user_normalized_unique"));
  assert.ok(m5.includes("ADD COLUMN IF NOT EXISTS memory_enabled boolean NOT NULL DEFAULT true"));
  assert.ok(m5.includes("ADD COLUMN IF NOT EXISTS memory_suggestions_enabled boolean NOT NULL DEFAULT true"));
});

test("Milestone 6 storage bucket is private with folder-owner RLS and public.attachments enforces strict RLS", () => {
  assert.ok(m6.includes("'user-attachments'"));
  assert.ok(m6.includes("public = false"));
  assert.ok(m6.includes("file_size_limit = 5242880"));
  assert.ok(m6.includes("(storage.foldername(name))[1] = auth.uid()::text"));
  assert.ok(m6.includes("REVOKE ALL ON TABLE public.attachments FROM PUBLIC, anon;"));
  assert.ok(m6.includes("ALTER TABLE public.attachments ENABLE ROW LEVEL SECURITY;"));
  assert.ok(m6.includes("ALTER TABLE public.attachments FORCE ROW LEVEL SECURITY;"));
  for (const op of ["select", "insert", "update", "delete"]) {
    assert.ok(m6.includes(`CREATE POLICY "attachments_${op}_own"`), `Missing ${op} policy on attachments`);
  }
  const attExistsMatches = m6.match(/FROM public\.conversations c/g) ?? [];
  assert.equal(attExistsMatches.length, 5, "Expected 5 EXISTS conversation ownership checks on attachments policies");
});

test("Milestone 7 messages sources column enforces bounded JSON array constraint", () => {
  assert.ok(m7.includes("ADD COLUMN IF NOT EXISTS sources jsonb NOT NULL DEFAULT '[]'::jsonb;"));
  assert.ok(m7.includes("jsonb_typeof(sources) = 'array'"));
  assert.ok(m7.includes("octet_length(sources::text) <= 16384"));
});

test("Milestone 8 notes and tasks migrations enforce REVOKE anon/PUBLIC, ENABLE+FORCE RLS, 4 CRUD policies, and validation constraints", () => {
  const sql = fs.readFileSync(
    path.join(migrationsDir, "202612200008_assistant_tools.sql"),
    "utf8",
  );

  for (const table of ["notes", "tasks"]) {
    assert.match(sql, new RegExp(`revoke\\s+all\\s+on\\s+public\\.${table}\\s+from\\s+anon,\\s*public`, "i"));
    assert.match(sql, new RegExp(`alter\\s+table\\s+public\\.${table}\\s+enable\\s+row\\s+level\\s+security`, "i"));
    assert.match(sql, new RegExp(`alter\\s+table\\s+public\\.${table}\\s+force\\s+row\\s+level\\s+security`, "i"));
    assert.match(sql, new RegExp(`"${table}_select_own"`, "i"));
    assert.match(sql, new RegExp(`"${table}_insert_own"`, "i"));
    assert.match(sql, new RegExp(`"${table}_update_own"`, "i"));
    assert.match(sql, new RegExp(`"${table}_delete_own"`, "i"));
  }
  assert.match(sql, /tasks_reminder_requires_due_date/i);
  assert.match(sql, /idx_notes_search_tsv/i);
  assert.match(sql, /idx_tasks_user_status_due/i);
});

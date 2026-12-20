// SEC-03: Safe Two-Account Live Supabase RLS & Storage Verification Suite
// - Uses ONLY public SUPABASE_ANON_KEY + two test user JWTs (NEVER service_role, NEVER bypasses RLS).
// - Uses strictly synthetic non-personal test records and cleans up created test records.
// - Skips cleanly as PENDING when live credentials are not configured in the environment.
//
// Run locally once deployed and approved:
//   SUPABASE_URL=... SUPABASE_ANON_KEY=... TEST_USER_A_JWT=... TEST_USER_B_JWT=... node --test tests/live-supabase.test.mjs

import test from "node:test";
import assert from "node:assert/strict";

const SUPABASE_URL = process.env.SUPABASE_URL?.trim();
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY?.trim();
const USER_A_JWT = process.env.TEST_USER_A_JWT?.trim();
const USER_B_JWT = process.env.TEST_USER_B_JWT?.trim();

const hasLiveConfig = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY && USER_A_JWT && USER_B_JWT);
const skipReason = hasLiveConfig
  ? false
  : "PENDING: Requires live SUPABASE_URL, SUPABASE_ANON_KEY, TEST_USER_A_JWT, and TEST_USER_B_JWT";

function authHeaders(jwt, extra = {}) {
  return {
    "Content-Type": "application/json",
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${jwt}`,
    ...extra,
  };
}

async function getUserIdFromJwt(jwt) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${jwt}` },
  });
  assert.equal(res.status, 200, "Failed to resolve authenticated test user");
  const data = await res.json();
  assert.ok(data?.id, "Missing test user id");
  return data.id;
}

test("live: unauthenticated requests to gemini-proxy and assistant-tools return 401", { skip: skipReason }, async () => {
  for (const fn of ["gemini-proxy", "assistant-tools"]) {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/${fn}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 401, `${fn} must reject unauthenticated callers with 401`);
  }
});

test("live: two-user RLS isolation on profiles and user_preferences", { skip: skipReason }, async () => {
  const userAId = await getUserIdFromJwt(USER_A_JWT);

  for (const table of ["profiles", "user_preferences"]) {
    const col = table === "profiles" ? "id" : "user_id";
    const readAsB = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${col}=eq.${userAId}`, {
      headers: authHeaders(USER_B_JWT),
    });
    assert.equal(readAsB.status, 200);
    const rows = await readAsB.json();
    assert.equal(rows.length, 0, `User B must not read User A's ${table} row`);
  }
});

test("live: two-user RLS isolation on conversations, messages, memories, notes, and tasks", { skip: skipReason }, async () => {
  const userAId = await getUserIdFromJwt(USER_A_JWT);

  // 1. Conversation + Message
  const convRes = await fetch(`${SUPABASE_URL}/rest/v1/conversations`, {
    method: "POST",
    headers: authHeaders(USER_A_JWT, { Prefer: "return=representation" }),
    body: JSON.stringify({ user_id: userAId, title: "Synthetic RLS Conv" }),
  });
  assert.equal(convRes.status, 201);
  const [conv] = await convRes.json();

  const msgRes = await fetch(`${SUPABASE_URL}/rest/v1/messages`, {
    method: "POST",
    headers: authHeaders(USER_A_JWT, { Prefer: "return=representation" }),
    body: JSON.stringify({
      conversation_id: conv.id,
      user_id: userAId,
      role: "user",
      content: "Synthetic RLS test message",
    }),
  });
  assert.equal(msgRes.status, 201);
  const [msg] = await msgRes.json();

  // 2. Memory
  const memRes = await fetch(`${SUPABASE_URL}/rest/v1/memories`, {
    method: "POST",
    headers: authHeaders(USER_A_JWT, { Prefer: "return=representation" }),
    body: JSON.stringify({
      user_id: userAId,
      memory_content: "Synthetic test preference: dark mode",
      category: "preferences",
      source: "manual",
      user_approved: true,
    }),
  });
  assert.equal(memRes.status, 201);
  const [mem] = await memRes.json();

  // 3. Note
  const noteRes = await fetch(`${SUPABASE_URL}/rest/v1/notes`, {
    method: "POST",
    headers: authHeaders(USER_A_JWT, { Prefer: "return=representation" }),
    body: JSON.stringify({
      user_id: userAId,
      title: "Synthetic RLS Note",
      content: "Synthetic note body",
      language: "en",
    }),
  });
  assert.equal(noteRes.status, 201);
  const [note] = await noteRes.json();

  // 4. Task
  const taskRes = await fetch(`${SUPABASE_URL}/rest/v1/tasks`, {
    method: "POST",
    headers: authHeaders(USER_A_JWT, { Prefer: "return=representation" }),
    body: JSON.stringify({
      user_id: userAId,
      title: "Synthetic RLS Task",
      details: "Synthetic task details",
      reminder_enabled: false,
    }),
  });
  assert.equal(taskRes.status, 201);
  const [task] = await taskRes.json();

  try {
    // Verify User B gets 0 rows on every table
    const checks = [
      ["conversations", conv.id],
      ["messages", msg.id],
      ["memories", mem.id],
      ["notes", note.id],
      ["tasks", task.id],
    ];
    for (const [table, id] of checks) {
      const resB = await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${id}`, {
        headers: authHeaders(USER_B_JWT),
      });
      assert.equal(resB.status, 200);
      const rows = await resB.json();
      assert.equal(rows.length, 0, `User B must not read User A's ${table}`);
    }
  } finally {
    // Clean up synthetic test records as User A
    await fetch(`${SUPABASE_URL}/rest/v1/tasks?id=eq.${task.id}`, { method: "DELETE", headers: authHeaders(USER_A_JWT) });
    await fetch(`${SUPABASE_URL}/rest/v1/notes?id=eq.${note.id}`, { method: "DELETE", headers: authHeaders(USER_A_JWT) });
    await fetch(`${SUPABASE_URL}/rest/v1/memories?id=eq.${mem.id}`, { method: "DELETE", headers: authHeaders(USER_A_JWT) });
    await fetch(`${SUPABASE_URL}/rest/v1/conversations?id=eq.${conv.id}`, { method: "DELETE", headers: authHeaders(USER_A_JWT) });
  }
});

test("live: two-user Storage RLS isolation on private user-attachments bucket", { skip: skipReason }, async () => {
  const userAId = await getUserIdFromJwt(USER_A_JWT);
  const objectPath = `${userAId}/synthetic-rls-test-${Date.now()}.txt`;

  const uploadRes = await fetch(`${SUPABASE_URL}/storage/v1/object/user-attachments/${objectPath}`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${USER_A_JWT}`,
      "Content-Type": "text/plain",
    },
    body: "Synthetic non-personal storage test payload",
  });
  assert.ok(uploadRes.status === 200 || uploadRes.status === 201, "User A should upload to own folder");

  try {
    // User B must be blocked from downloading User A's private file
    const downloadAsB = await fetch(`${SUPABASE_URL}/storage/v1/object/user-attachments/${objectPath}`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${USER_B_JWT}` },
    });
    assert.ok(
      downloadAsB.status === 400 || downloadAsB.status === 403 || downloadAsB.status === 404,
      `User B must not download User A's private object (got ${downloadAsB.status})`,
    );
  } finally {
    await fetch(`${SUPABASE_URL}/storage/v1/object/user-attachments/${objectPath}`, {
      method: "DELETE",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${USER_A_JWT}` },
    });
  }
});

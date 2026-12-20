import test from "node:test";
import assert from "node:assert/strict";

import {
  addDaysToDate,
  calculateDateDifference,
  calculatePercentage,
  convertUnit,
  evaluateArithmetic,
  runSmartCalculator,
} from "../.test-build/calculator.js";
import {
  handleAssistantToolsRequest,
  validateToolCall,
} from "../.test-build/registry.js";
import {
  computeReminderTriggerMs,
  getDueActiveReminders,
} from "../.test-build/toolsService.js";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const CONV_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NOTE_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TASK_A = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function createMockToolsStore() {
  const notes = [
    {
      id: NOTE_A,
      user_id: USER_A,
      title: "தமிழ் குறிப்பு",
      content: "நாளை காலை 9 மணிக்கு சந்திப்பு",
      language: "ta",
      created_at: "2026-12-20T08:00:00Z",
      updated_at: "2026-12-20T08:00:00Z",
    },
  ];
  const tasks = [
    {
      id: TASK_A,
      user_id: USER_A,
      title: "Submit project review",
      details: "Check RLS migrations",
      due_at: "2026-12-21T10:00:00Z",
      reminder_enabled: true,
      reminder_offset_minutes: 15,
      is_completed: false,
      completed_at: null,
      created_at: "2026-12-20T08:00:00Z",
      updated_at: "2026-12-20T08:00:00Z",
    },
  ];
  let rateCount = 0;

  return {
    notes,
    tasks,
    createAdapter(authHeader) {
      const token = authHeader.replace(/^Bearer\s+/i, "");
      const userId =
        token === "valid-jwt-user-a-token-12345"
          ? USER_A
          : token === "valid-jwt-user-b-token-12345"
            ? USER_B
            : null;

      return {
        async getAuthenticatedUser() {
          if (!userId) return { user: null, error: "Invalid token" };
          return { user: { id: userId }, error: null };
        },
        async checkRateLimit(maxReq) {
          rateCount++;
          if (rateCount > maxReq) {
            return { result: { allowed: false, retry_after_seconds: 42 }, error: null };
          }
          return { result: { allowed: true, retry_after_seconds: 0 }, error: null };
        },
        async searchNotes(uid, query) {
          const q = query.toLowerCase();
          return {
            notes: notes.filter(
              (n) =>
                n.user_id === uid &&
                (!q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q)),
            ),
            error: null,
          };
        },
        async createNote(params) {
          const created = {
            id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
            ...params,
            created_at: "2026-12-20T09:00:00Z",
            updated_at: "2026-12-20T09:00:00Z",
          };
          notes.push(created);
          return { note: created, error: null };
        },
        async deleteNote(uid, noteId) {
          const idx = notes.findIndex((n) => n.id === noteId && n.user_id === uid);
          if (idx === -1) return { deleted: false, error: null };
          notes.splice(idx, 1);
          return { deleted: true, error: null };
        },
        async listTasks(uid, includeCompleted) {
          return {
            tasks: tasks.filter((t) => t.user_id === uid && (includeCompleted || !t.is_completed)),
            error: null,
          };
        },
        async createTask(params) {
          const created = {
            id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
            ...params,
            is_completed: false,
            completed_at: null,
            created_at: "2026-12-20T09:00:00Z",
            updated_at: "2026-12-20T09:00:00Z",
          };
          tasks.push(created);
          return { task: created, error: null };
        },
        async completeTask(uid, taskId, completed) {
          const item = tasks.find((t) => t.id === taskId && t.user_id === uid);
          if (!item) return { task: null, error: null };
          item.is_completed = completed;
          item.completed_at = completed ? "2026-12-20T10:00:00Z" : null;
          return { task: item, error: null };
        },
        async deleteTask(uid, taskId) {
          const idx = tasks.findIndex((t) => t.id === taskId && t.user_id === uid);
          if (idx === -1) return { deleted: false, error: null };
          tasks.splice(idx, 1);
          return { deleted: true, error: null };
        },
        async verifyConversationOwner(conversationId, uid) {
          return { owned: conversationId === CONV_A && uid === USER_A, error: null };
        },
        async getConversationMessages(conversationId) {
          if (conversationId !== CONV_A) return { messages: [], error: null };
          return {
            messages: [
              { role: "user", content: "Let's plan the app release for Friday.", created_at: "2026-12-20T08:00:00Z" },
              { role: "assistant", content: "Agreed. We should run tests and review security first.", created_at: "2026-12-20T08:01:00Z" },
            ],
            error: null,
          };
        },
        async getMemoryPrivacyEnabled() {
          return false; // Privacy disabled -> must be respected
        },
      };
    },
  };
}

test("Smart Calculator evaluates arithmetic, percentages, unit conversions, and date math deterministically", () => {
  const arith = evaluateArithmetic("(1250 * 0.18) + sqrt(144) - 2^3");
  assert.equal(arith.ok, true);
  assert.equal(arith.formattedResult, "229");

  const pct = calculatePercentage("percent_of", 15, 2400);
  assert.equal(pct.ok, true);
  assert.equal(pct.formattedResult, "360");

  const pctChange = calculatePercentage("percent_change", 200, 250);
  assert.equal(pctChange.ok, true);
  assert.equal(pctChange.formattedResult, "+25%");

  const temp = convertUnit(100, "C", "F");
  assert.equal(temp.ok, true);
  assert.equal(temp.formattedResult, "212 °F");

  const len = convertUnit(5, "km", "m");
  assert.equal(len.ok, true);
  assert.equal(len.formattedResult, "5000 m");

  const diff = calculateDateDifference("2026-12-20", "2027-01-01");
  assert.equal(diff.ok, true);
  assert.equal(diff.formattedResult, "12 days");

  const add = addDaysToDate("2026-12-20", 12);
  assert.equal(add.ok, true);
  assert.ok(add.formattedResult.startsWith("2027-01-01"));

  const natural = runSmartCalculator({ expression: "20% of 500" });
  assert.equal(natural.ok, true);
  assert.equal(natural.formattedResult, "100");
});

test("Smart Calculator safely rejects invalid expressions, division by zero, bad dates, and code injection", () => {
  assert.equal(evaluateArithmetic("10 / 0").ok, false);
  assert.equal(evaluateArithmetic("process.exit(1)").ok, false);
  assert.equal(evaluateArithmetic("(() => 1)()").ok, false);
  assert.equal(evaluateArithmetic("1 + (2 * 3").ok, false);
  assert.equal(convertUnit(10, "kg", "km").ok, false);
  assert.equal(calculateDateDifference("2026-02-30", "2026-03-01").ok, false);
});

test("Reminder scheduling computes trigger times and surfaces only due, active, uncompleted tasks", () => {
  const dueIso = "2026-12-20T15:00:00.000Z";
  const taskDueSoon = {
    id: "t1",
    user_id: USER_A,
    title: "Call client",
    details: "",
    due_at: dueIso,
    reminder_enabled: true,
    reminder_offset_minutes: 15,
    is_completed: false,
    completed_at: null,
    created_at: "",
    updated_at: "",
  };
  const taskCompleted = { ...taskDueSoon, id: "t2", is_completed: true };
  const taskNoReminder = { ...taskDueSoon, id: "t3", reminder_enabled: false };

  const triggerMs = computeReminderTriggerMs(taskDueSoon);
  assert.equal(triggerMs, Date.parse("2026-12-20T14:45:00.000Z"));
  assert.equal(computeReminderTriggerMs(taskCompleted), null);
  assert.equal(computeReminderTriggerMs(taskNoReminder), null);

  // Before trigger time -> 0 active reminders
  assert.equal(
    getDueActiveReminders([taskDueSoon, taskCompleted, taskNoReminder], Date.parse("2026-12-20T14:30:00.000Z")).length,
    0,
  );
  // At/after trigger time -> only t1 fires
  const dueAlerts = getDueActiveReminders(
    [taskDueSoon, taskCompleted, taskNoReminder],
    Date.parse("2026-12-20T14:46:00.000Z"),
  );
  assert.equal(dueAlerts.length, 1);
  assert.equal(dueAlerts[0].taskId, "t1");
});

test("Notes & Tasks CRUD enforce user isolation and require explicit confirmation before mutations/deletions", async () => {
  const store = createMockToolsStore();

  // 1. User A searches Tamil notes -> finds NOTE_A
  const searchA = await handleAssistantToolsRequest(
    new Request("https://example.test/functions/v1/assistant-tools", {
      method: "POST",
      headers: { Authorization: "Bearer valid-jwt-user-a-token-12345", "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "search_notes", args: { query: "தமிழ்" } }),
    }),
    { geminiApiKey: "secret-key-xyz", createAdapter: store.createAdapter },
  );
  assert.equal(searchA.status, 200);
  const searchDataA = await searchA.json();
  assert.equal(searchDataA.result.notes.length, 1);

  // 2. User B tries to delete User A's note (even with confirmed: true) -> 404 isolation
  const delB = await handleAssistantToolsRequest(
    new Request("https://example.test/functions/v1/assistant-tools", {
      method: "POST",
      headers: { Authorization: "Bearer valid-jwt-user-b-token-12345", "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "delete_note", args: { noteId: NOTE_A }, confirmed: true }),
    }),
    { geminiApiKey: "secret-key-xyz", createAdapter: store.createAdapter },
  );
  assert.equal(delB.status, 404);
  assert.equal(store.notes.length, 1);

  // 3. User A tries to delete note WITHOUT confirmation -> returns confirmation_required, does NOT delete
  const delUnconfirmed = await handleAssistantToolsRequest(
    new Request("https://example.test/functions/v1/assistant-tools", {
      method: "POST",
      headers: { Authorization: "Bearer valid-jwt-user-a-token-12345", "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "delete_note", args: { noteId: NOTE_A } }),
    }),
    { geminiApiKey: "secret-key-xyz", createAdapter: store.createAdapter },
  );
  assert.equal(delUnconfirmed.status, 200);
  const unconfirmedJson = await delUnconfirmed.json();
  assert.equal(unconfirmedJson.status, "confirmation_required");
  assert.equal(store.notes.length, 1);

  // 4. User A confirms deletion -> succeeds
  const delConfirmed = await handleAssistantToolsRequest(
    new Request("https://example.test/functions/v1/assistant-tools", {
      method: "POST",
      headers: { Authorization: "Bearer valid-jwt-user-a-token-12345", "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "delete_note", args: { noteId: NOTE_A }, confirmed: true }),
    }),
    { geminiApiKey: "secret-key-xyz", createAdapter: store.createAdapter },
  );
  assert.equal(delConfirmed.status, 200);
  assert.equal(store.notes.length, 0);

  // 5. User B cannot complete or delete User A's task
  const taskDelB = await handleAssistantToolsRequest(
    new Request("https://example.test/functions/v1/assistant-tools", {
      method: "POST",
      headers: { Authorization: "Bearer valid-jwt-user-b-token-12345", "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "delete_task", args: { taskId: TASK_A }, confirmed: true }),
    }),
    { geminiApiKey: "secret-key-xyz", createAdapter: store.createAdapter },
  );
  assert.equal(taskDelB.status, 404);
  assert.equal(store.tasks.length, 1);
});

test("Smart Text Tools (Tamil & English) and Conversation Tools enforce ownership, privacy, and secret safety", async () => {
  const store = createMockToolsStore();
  let capturedPrompt = "";
  const mockFetch = async (_url, init) => {
    capturedPrompt = String(init?.body ?? "");
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: "வணக்கம் — சுருக்கம் தயார்." }] } }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  // Tamil translation text tool
  const textRes = await handleAssistantToolsRequest(
    new Request("https://example.test/functions/v1/assistant-tools", {
      method: "POST",
      headers: { Authorization: "Bearer valid-jwt-user-a-token-12345", "Content-Type": "application/json" },
      body: JSON.stringify({
        tool: "smart_text_tool",
        args: { action: "translate_en_to_ta", text: "Hello, the summary is ready.", outputLanguage: "ta" },
      }),
    }),
    { geminiApiKey: "top-secret-gemini-key", createAdapter: store.createAdapter, fetchImpl: mockFetch },
  );
  assert.equal(textRes.status, 200);
  const textJson = await textRes.json();
  assert.ok(textJson.result.output.includes("வணக்கம்"));
  assert.equal(JSON.stringify(textJson).includes("top-secret-gemini-key"), false);

  // Conversation tool: User B denied access to User A's conversation (404)
  const convB = await handleAssistantToolsRequest(
    new Request("https://example.test/functions/v1/assistant-tools", {
      method: "POST",
      headers: { Authorization: "Bearer valid-jwt-user-b-token-12345", "Content-Type": "application/json" },
      body: JSON.stringify({
        tool: "conversation_tool",
        args: { action: "extract_action_items", conversationId: CONV_A, outputLanguage: "en" },
      }),
    }),
    { geminiApiKey: "top-secret-gemini-key", createAdapter: store.createAdapter, fetchImpl: mockFetch },
  );
  assert.equal(convB.status, 404);

  // Conversation tool: User A succeeds & respects memory privacy disabled flag
  const convA = await handleAssistantToolsRequest(
    new Request("https://example.test/functions/v1/assistant-tools", {
      method: "POST",
      headers: { Authorization: "Bearer valid-jwt-user-a-token-12345", "Content-Type": "application/json" },
      body: JSON.stringify({
        tool: "conversation_tool",
        args: { action: "summarize_conversation", conversationId: CONV_A, outputLanguage: "ta" },
      }),
    }),
    { geminiApiKey: "top-secret-gemini-key", createAdapter: store.createAdapter, fetchImpl: mockFetch },
  );
  assert.equal(convA.status, 200);
  const convJson = await convA.json();
  assert.equal(convJson.result.memoryPrivacyRespected, true);
  assert.ok(capturedPrompt.includes("Memory privacy is enabled"));
});

test("Tool registry rejects unknown tools, invalid arguments, unauthenticated callers (401), and rate-limited callers (429)", async () => {
  // Argument validation
  assert.equal(validateToolCall("drop_table_sql", {}).ok, false);
  assert.equal(validateToolCall("delete_note", { noteId: "not-a-uuid" }).ok, false);
  assert.equal(validateToolCall("create_task", { title: "Test", reminderEnabled: true }).ok, false);
  assert.equal(validateToolCall("create_note", { title: "", content: "abc" }).ok, false);

  const store = createMockToolsStore();

  // Missing JWT -> 401
  const noAuth = await handleAssistantToolsRequest(
    new Request("https://example.test/functions/v1/assistant-tools", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "smart_calculator", args: { expression: "2+2" } }),
    }),
    { geminiApiKey: "secret", createAdapter: store.createAdapter },
  );
  assert.equal(noAuth.status, 401);

  // Rate limit exceeded -> 429 with Retry-After
  const okReq = await handleAssistantToolsRequest(
    new Request("https://example.test/functions/v1/assistant-tools", {
      method: "POST",
      headers: { Authorization: "Bearer valid-jwt-user-a-token-12345", "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "smart_calculator", args: { expression: "2+2" } }),
    }),
    { geminiApiKey: "secret", maxRequests: 1, createAdapter: store.createAdapter },
  );
  assert.equal(okReq.status, 200);

  const limitedReq = await handleAssistantToolsRequest(
    new Request("https://example.test/functions/v1/assistant-tools", {
      method: "POST",
      headers: { Authorization: "Bearer valid-jwt-user-a-token-12345", "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "smart_calculator", args: { expression: "3+3" } }),
    }),
    { geminiApiKey: "secret", maxRequests: 1, createAdapter: store.createAdapter },
  );
  assert.equal(limitedReq.status, 429);
  assert.equal(limitedReq.headers.get("Retry-After"), "42");
});

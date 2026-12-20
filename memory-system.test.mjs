import test from "node:test";
import assert from "node:assert/strict";
import { handleGeminiProxyRequest } from "../.test-build/handler.js";
import {
  MAX_MEMORY_CONTEXT_CHARS,
  MAX_MEMORY_CONTEXT_ITEMS,
  buildMemorySystemInstruction,
  containsSensitiveOrSecretContent,
  extractMemorySuggestion,
  isDuplicateMemory,
  selectRelevantMemories,
} from "../.test-build/memory.js";
import { validateMemoryInput } from "../.test-build/memoryService.js";

const CONV_A = "550e8400-e29b-41d4-a716-446655440011";
const CONV_B = "550e8400-e29b-41d4-a716-446655440022";
const FAKE_GEMINI_KEY = "TEST_SERVER_ONLY_GEMINI_SECRET";

function createMemoryAwareBackend() {
  const conversations = new Map([
    [CONV_A, { id: CONV_A, user_id: "user-a" }],
    [CONV_B, { id: CONV_B, user_id: "user-b" }],
  ]);
  const messages = [];
  const memories = [
    {
      id: "mem-a-1",
      user_id: "user-a",
      memory_content: "I prefer concise Tamil and English explanations",
      category: "preferences",
      created_at: "2026-12-20T00:00:00Z",
      updated_at: "2026-12-20T00:00:00Z",
    },
    {
      id: "mem-a-2",
      user_id: "user-a",
      memory_content: "I am building a Kotlin Android AI assistant app",
      category: "projects",
      created_at: "2026-12-20T00:01:00Z",
      updated_at: "2026-12-20T00:01:00Z",
    },
    {
      id: "mem-b-1",
      user_id: "user-b",
      memory_content: "I prefer Python data science tutorials",
      category: "preferences",
      created_at: "2026-12-20T00:02:00Z",
      updated_at: "2026-12-20T00:02:00Z",
    },
  ];
  const privacyByUser = new Map([
    ["user-a", { memory_enabled: true, memory_suggestions_enabled: true }],
    ["user-b", { memory_enabled: true, memory_suggestions_enabled: true }],
  ]);
  let seq = 0;

  const validTokens = {
    "Bearer token-user-a": { id: "user-a" },
    "Bearer token-user-b": { id: "user-b" },
  };

  return {
    memories,
    privacyByUser,
    createAdapter(authHeader) {
      const user = validTokens[authHeader] ?? null;
      return {
        async getAuthenticatedUser() {
          if (!user) return { user: null, error: "Invalid JWT" };
          return { user, error: null };
        },
        async verifyConversationOwner(conversationId, userId) {
          const conv = conversations.get(conversationId);
          return { owned: Boolean(conv && conv.user_id === userId), error: null };
        },
        async checkRateLimit(maxRequests) {
          return { result: { allowed: true, remaining: maxRequests - 1, retry_after_seconds: 0 }, error: null };
        },
        async findExistingByClientMessageId() {
          return { userMessage: null, error: null };
        },
        async insertMessage(params) {
          const msg = {
            id: `msg-${++seq}`,
            created_at: new Date(1700000000000 + seq * 1000).toISOString(),
            ...params,
          };
          messages.push(msg);
          return { message: msg, error: null };
        },
        async getRecentMessages(conversationId, limit) {
          return {
            messages: messages.filter((m) => m.conversation_id === conversationId).slice(-limit),
            error: null,
          };
        },
        async getUserMemories(userId) {
          // Simulates RLS: only returns rows owned by the authenticated user
          return {
            memories: memories.filter((m) => m.user_id === userId),
            error: null,
          };
        },
        async getMemoryPrivacyFlags(userId) {
          return {
            flags: privacyByUser.get(userId) ?? { memory_enabled: true, memory_suggestions_enabled: true },
            error: null,
          };
        },
      };
    },
  };
}

test("memory safety filter blocks passwords, API keys, JWTs, card numbers, IDs, and medical records", () => {
  const blockedSamples = [
    "My password is MySecretPass123",
    "Store my API key AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz",
    "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ",
    "My credit card is 4111-2222-3333-4444",
    "My passport number is K1234567",
    "My doctor gave me a new prescription for anxiety",
  ];
  for (const sample of blockedSamples) {
    assert.equal(containsSensitiveOrSecretContent(sample), true, `Should block: ${sample}`);
    assert.equal(extractMemorySuggestion(sample, []), null, `Should never suggest: ${sample}`);
    assert.ok(validateMemoryInput(sample, []), `Client validator should reject: ${sample}`);
  }
});

test("duplicate detection rejects case and whitespace variations on both backend and client", () => {
  const existing = [
    { id: "m1", memory_content: "I prefer concise Tamil explanations" },
  ];
  assert.equal(isDuplicateMemory("  i PREFER   concise tamil explanations ", existing), true);
  assert.equal(extractMemorySuggestion("I prefer concise Tamil explanations", existing), null);
  assert.match(
    validateMemoryInput("i prefer   concise tamil explanations", existing) ?? "",
    /already saved/i,
  );
  // Editing the same item (excludeId = "m1") is allowed
  assert.equal(validateMemoryInput("I prefer concise Tamil explanations", existing, "m1"), null);
});

test("bounded relevant memory retrieval omits unrelated memories and enforces context limits", () => {
  const pool = [
    { id: "1", user_id: "u1", memory_content: "I am building an Android Kotlin assistant", category: "projects", created_at: "", updated_at: "" },
    { id: "2", user_id: "u1", memory_content: "My goal is to ship Kotlin Compose voice features", category: "goals", created_at: "", updated_at: "" },
    { id: "3", user_id: "u1", memory_content: "I enjoy weekend gardening and tomato recipes", category: "general", created_at: "", updated_at: "" },
  ];

  const selected = selectRelevantMemories("Help me debug my Android Kotlin Compose screen", pool);
  assert.equal(selected.length, 2);
  assert.ok(selected.every((m) => m.id !== "3"), "Irrelevant gardening memory must not be sent");

  // Enforce strict item and character caps
  const hugePool = Array.from({ length: 12 }, (_, idx) => ({
    id: `m-${idx}`,
    user_id: "u1",
    memory_content: `Kotlin project architecture note number ${idx} with repeated details `.repeat(3),
    category: "projects",
    created_at: "",
    updated_at: "",
  }));
  const bounded = selectRelevantMemories("Kotlin project architecture", hugePool);
  assert.ok(bounded.length <= MAX_MEMORY_CONTEXT_ITEMS);
  const instruction = buildMemorySystemInstruction(bounded) ?? "";
  assert.ok(instruction.length <= MAX_MEMORY_CONTEXT_CHARS + 120);
});

test("gemini-proxy enforces two-user memory isolation and passes only relevant memories", async () => {
  const backend = createMemoryAwareBackend();
  const capturedBodies = [];

  const mockFetch = async (_url, init) => {
    capturedBodies.push(JSON.parse(init.body));
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: "Happy to help!" }] } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  // User B asks about Python tutorials -> must ONLY see User B's Python memory, NEVER User A's Kotlin/Tamil memories
  const resB = await handleGeminiProxyRequest(
    new Request("https://local.test/functions/v1/gemini-proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer token-user-b" },
      body: JSON.stringify({ conversationId: CONV_B, message: "Recommend Python tutorials for Kotlin and Android", stream: false }),
    }),
    { geminiApiKey: FAKE_GEMINI_KEY, createAdapter: backend.createAdapter, fetchImpl: mockFetch },
  );
  assert.equal(resB.status, 200);
  const sysTextB = capturedBodies[0]?.systemInstruction?.parts?.[0]?.text ?? "";
  assert.match(sysTextB, /Python data science tutorials/);
  assert.doesNotMatch(sysTextB, /Tamil/);
  assert.doesNotMatch(sysTextB, /Kotlin Android/);
});

test("gemini-proxy never auto-saves memories, returns consent suggestion, and respects privacy toggles", async () => {
  const backend = createMemoryAwareBackend();
  const initialCount = backend.memories.length;
  const capturedBodies = [];

  const mockFetch = async (_url, init) => {
    capturedBodies.push(JSON.parse(init.body));
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: "Noted!" }] } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  // 1. User A states a new preference -> suggestion returned, NOT auto-saved
  const res1 = await handleGeminiProxyRequest(
    new Request("https://local.test/functions/v1/gemini-proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer token-user-a" },
      body: JSON.stringify({ conversationId: CONV_A, message: "I prefer dark mode for late night coding", stream: false }),
    }),
    { geminiApiKey: FAKE_GEMINI_KEY, createAdapter: backend.createAdapter, fetchImpl: mockFetch },
  );
  assert.equal(res1.status, 200);
  const data1 = await res1.json();
  assert.equal(backend.memories.length, initialCount, "Must never auto-save memories");
  assert.deepEqual(data1.memorySuggestion, {
    content: "I prefer dark mode for late night coding",
    category: "preferences",
  });

  // 2. When memory_enabled=false and memory_suggestions_enabled=false -> no systemInstruction and no suggestion
  backend.privacyByUser.set("user-a", { memory_enabled: false, memory_suggestions_enabled: false });
  const res2 = await handleGeminiProxyRequest(
    new Request("https://local.test/functions/v1/gemini-proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer token-user-a" },
      body: JSON.stringify({ conversationId: CONV_A, message: "I prefer Tamil voice replies for Kotlin", stream: false }),
    }),
    { geminiApiKey: FAKE_GEMINI_KEY, createAdapter: backend.createAdapter, fetchImpl: mockFetch },
  );
  assert.equal(res2.status, 200);
  const data2 = await res2.json();
  assert.equal(data2.memorySuggestion, null);
  assert.equal(capturedBodies[1]?.systemInstruction, undefined);
});

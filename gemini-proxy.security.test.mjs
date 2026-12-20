import test from "node:test";
import assert from "node:assert/strict";
import { handleGeminiProxyRequest } from "../.test-build/handler.js";

const CONV_A = "550e8400-e29b-41d4-a716-446655440001";
const CLIENT_MSG_1 = "550e8400-e29b-41d4-a716-446655440099";
const FAKE_GEMINI_KEY = "TEST_SERVER_ONLY_GEMINI_SECRET_DO_NOT_LEAK";

function createInMemoryBackend(options = {}) {
  const conversations = new Map([[CONV_A, { id: CONV_A, user_id: "user-a" }]]);
  const messages = [];
  const rateCounts = new Map();
  let seq = 0;

  const validTokens = {
    "Bearer token-user-a": { id: "user-a" },
    "Bearer token-user-b": { id: "user-b" },
  };

  return {
    conversations,
    messages,
    createAdapter(authHeader) {
      const user = validTokens[authHeader] ?? null;
      return {
        async getAuthenticatedUser() {
          if (authHeader === "Bearer expired-jwt-token") {
            return { user: null, error: "JWT expired" };
          }
          if (!user) return { user: null, error: "Invalid JWT" };
          return { user, error: null };
        },
        async verifyConversationOwner(conversationId, userId) {
          const conv = conversations.get(conversationId);
          return { owned: Boolean(conv && conv.user_id === userId), error: null };
        },
        async checkRateLimit(maxRequests, windowSeconds) {
          const key = user?.id ?? "anon";
          const next = (rateCounts.get(key) ?? 0) + 1;
          rateCounts.set(key, next);
          if (next > maxRequests) {
            return {
              result: { allowed: false, remaining: 0, retry_after_seconds: windowSeconds },
              error: null,
            };
          }
          return {
            result: { allowed: true, remaining: maxRequests - next, retry_after_seconds: 0 },
            error: null,
          };
        },
        async findExistingByClientMessageId(conversationId, userId, clientMessageId) {
          const found = messages.find(
            (m) =>
              m.conversation_id === conversationId &&
              m.user_id === userId &&
              m.client_message_id === clientMessageId,
          );
          return { userMessage: found ?? null, error: null };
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
          const rows = messages
            .filter((m) => m.conversation_id === conversationId)
            .slice(-limit);
          return { messages: rows, error: null };
        },
      };
    },
    ...options,
  };
}

function makeRequest(body, headers = {}) {
  return new Request("https://local.test/functions/v1/gemini-proxy", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

test("rejects unauthorized request with missing Authorization header (401)", async () => {
  const backend = createInMemoryBackend();
  const res = await handleGeminiProxyRequest(
    makeRequest({ conversationId: CONV_A, message: "Hi" }),
    { geminiApiKey: FAKE_GEMINI_KEY, createAdapter: backend.createAdapter },
  );
  assert.equal(res.status, 401);
});

test("rejects expired JWT with 401", async () => {
  const backend = createInMemoryBackend();
  const res = await handleGeminiProxyRequest(
    makeRequest(
      { conversationId: CONV_A, message: "Hi" },
      { Authorization: "Bearer expired-jwt-token" },
    ),
    { geminiApiKey: FAKE_GEMINI_KEY, createAdapter: backend.createAdapter },
  );
  assert.equal(res.status, 401);
  const body = await res.json();
  assert.match(body.error, /expired|unauthorized/i);
});

test("enforces two-user isolation and conversation ownership (User B cannot access User A's chat)", async () => {
  const backend = createInMemoryBackend();
  const res = await handleGeminiProxyRequest(
    makeRequest(
      { conversationId: CONV_A, message: "Stealing access" },
      { Authorization: "Bearer token-user-b" },
    ),
    { geminiApiKey: FAKE_GEMINI_KEY, createAdapter: backend.createAdapter },
  );
  assert.equal(res.status, 404);
  assert.equal(backend.messages.length, 0);
});

test("enforces per-user rate limit and returns 429 with Retry-After", async () => {
  const backend = createInMemoryBackend();
  const mockFetch = async () =>
    new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: "OK" }] } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );

  for (let i = 0; i < 2; i++) {
    const ok = await handleGeminiProxyRequest(
      makeRequest(
        { conversationId: CONV_A, message: `Ping ${i}` },
        { Authorization: "Bearer token-user-a" },
      ),
      {
        geminiApiKey: FAKE_GEMINI_KEY,
        maxRequests: 2,
        windowSeconds: 60,
        createAdapter: backend.createAdapter,
        fetchImpl: mockFetch,
      },
    );
    assert.equal(ok.status, 200);
  }

  const limited = await handleGeminiProxyRequest(
    makeRequest(
      { conversationId: CONV_A, message: "Ping 3" },
      { Authorization: "Bearer token-user-a" },
    ),
    {
      geminiApiKey: FAKE_GEMINI_KEY,
      maxRequests: 2,
      windowSeconds: 60,
      createAdapter: backend.createAdapter,
      fetchImpl: mockFetch,
    },
  );
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
});

test("persists user and assistant messages chronologically and prevents duplicate user messages via clientMessageId", async () => {
  const backend = createInMemoryBackend();
  const mockFetch = async (_url, init) => {
    // Verify API key is passed only in header, never in URL
    assert.equal(String(_url).includes(FAKE_GEMINI_KEY), false);
    assert.equal(init.headers["x-goog-api-key"], FAKE_GEMINI_KEY);
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: "Hello User A" }] } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const first = await handleGeminiProxyRequest(
    makeRequest(
      { conversationId: CONV_A, message: "Hello", clientMessageId: CLIENT_MSG_1 },
      { Authorization: "Bearer token-user-a" },
    ),
    { geminiApiKey: FAKE_GEMINI_KEY, createAdapter: backend.createAdapter, fetchImpl: mockFetch },
  );
  assert.equal(first.status, 200);
  const firstBody = await first.json();
  assert.equal(firstBody.userMessage.role, "user");
  assert.equal(firstBody.assistantMessage.role, "assistant");

  // Simulate retry with the same clientMessageId
  const retry = await handleGeminiProxyRequest(
    makeRequest(
      { conversationId: CONV_A, message: "Hello", clientMessageId: CLIENT_MSG_1 },
      { Authorization: "Bearer token-user-a" },
    ),
    { geminiApiKey: FAKE_GEMINI_KEY, createAdapter: backend.createAdapter, fetchImpl: mockFetch },
  );
  assert.equal(retry.status, 200);
  const userMessages = backend.messages.filter((m) => m.role === "user");
  assert.equal(userMessages.length, 1, "User message must not be duplicated on retry");
});

test("handles SSE streaming interruption cleanly and aborts upstream on client disconnect", async () => {
  const backend = createInMemoryBackend();
  let aborted = false;

  const failingStreamFetch = async (_url, init) => {
    init.signal.addEventListener("abort", () => {
      aborted = true;
    });
    const encoder = new TextEncoder();
    let sent = false;
    const stream = new ReadableStream({
      pull(controller) {
        if (!sent) {
          sent = true;
          controller.enqueue(
            encoder.encode(
              'data: {"candidates":[{"content":{"parts":[{"text":"Partial "}]}}]}\n\n',
            ),
          );
        } else {
          controller.error(new Error("Upstream connection reset"));
        }
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    });
  };

  const res = await handleGeminiProxyRequest(
    makeRequest(
      { conversationId: CONV_A, message: "Stream test", stream: true },
      { Authorization: "Bearer token-user-a" },
    ),
    {
      geminiApiKey: FAKE_GEMINI_KEY,
      createAdapter: backend.createAdapter,
      fetchImpl: failingStreamFetch,
    },
  );
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.match(text, /"type":"delta","delta":"Partial "/);
  assert.match(text, /"type":"error","error":"Streaming interrupted before completion."/);

  // Test explicit client cancel() aborts upstream fetch
  const hangingStreamFetch = async (_url, init) => {
    init.signal.addEventListener("abort", () => {
      aborted = true;
    });
    const stream = new ReadableStream({
      start() {
        // stays open until cancelled
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    });
  };

  const res2 = await handleGeminiProxyRequest(
    makeRequest(
      { conversationId: CONV_A, message: "Cancel test", stream: true },
      { Authorization: "Bearer token-user-a" },
    ),
    {
      geminiApiKey: FAKE_GEMINI_KEY,
      createAdapter: backend.createAdapter,
      fetchImpl: hangingStreamFetch,
    },
  );
  const reader = res2.body.getReader();
  await reader.cancel();
  assert.equal(aborted, true, "Client disconnect must abort upstream Gemini fetch");
});

test("validates payloads and never leaks GEMINI_API_KEY on upstream errors", async () => {
  const backend = createInMemoryBackend();

  const badUuid = await handleGeminiProxyRequest(
    makeRequest(
      { conversationId: "not-a-uuid", message: "Hi" },
      { Authorization: "Bearer token-user-a" },
    ),
    { geminiApiKey: FAKE_GEMINI_KEY, createAdapter: backend.createAdapter },
  );
  assert.equal(badUuid.status, 400);

  const oversized = await handleGeminiProxyRequest(
    makeRequest(
      { conversationId: CONV_A, message: "x".repeat(4001) },
      { Authorization: "Bearer token-user-a" },
    ),
    { geminiApiKey: FAKE_GEMINI_KEY, createAdapter: backend.createAdapter },
  );
  assert.equal(oversized.status, 400);

  const upstreamForbidden = await handleGeminiProxyRequest(
    makeRequest(
      { conversationId: CONV_A, message: "Hi" },
      { Authorization: "Bearer token-user-a" },
    ),
    {
      geminiApiKey: FAKE_GEMINI_KEY,
      createAdapter: backend.createAdapter,
      fetchImpl: async () => new Response(`Forbidden key=${FAKE_GEMINI_KEY}`, { status: 403 }),
    },
  );
  assert.equal(upstreamForbidden.status, 502);
  const errText = await upstreamForbidden.text();
  assert.equal(errText.includes(FAKE_GEMINI_KEY), false, "API key must never leak in error responses");
});

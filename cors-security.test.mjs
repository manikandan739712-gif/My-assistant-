import test from "node:test";
import assert from "node:assert/strict";

import {
  evaluateCors,
  handleCorsPreflightOrReject,
  parseCorsConfigFromEnv,
} from "../.test-build/cors.js";
import { handleAssistantToolsRequest } from "../.test-build/registry.js";
import { handleGeminiProxyRequest } from "../.test-build/handler.js";

test("SEC-02: parses ALLOWED_ORIGINS safely, ignores wildcard '*', and separates local dev origins", () => {
  const prodConfig = parseCorsConfigFromEnv({
    allowedOrigins: "https://assistant.example.com, *, https://staging.example.com/",
    allowLocalDevOrigins: "false",
  });
  assert.deepEqual(prodConfig.allowedOrigins, [
    "https://assistant.example.com",
    "https://staging.example.com",
  ]);
  assert.equal(prodConfig.allowLocalDevOrigins, false);

  // Local dev rejected when allowLocalDevOrigins is false
  const localDenied = evaluateCors(
    new Request("https://edge.test/fn", {
      method: "POST",
      headers: { Origin: "http://localhost:5173" },
    }),
    prodConfig,
  );
  assert.equal(localDenied.allowed, false);

  // Local dev allowed when explicitly enabled
  const devConfig = parseCorsConfigFromEnv({
    allowedOrigins: "https://assistant.example.com",
    allowLocalDevOrigins: "true",
  });
  const localAllowed = evaluateCors(
    new Request("https://edge.test/fn", {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:5173" },
    }),
    devConfig,
  );
  assert.equal(localAllowed.allowed, true);
  assert.equal(localAllowed.headers["Access-Control-Allow-Origin"], "http://localhost:5173");
});

test("SEC-02: allows explicit production origin on OPTIONS preflight and rejects unexpected browser origin with 403", async () => {
  const corsConfig = {
    allowedOrigins: ["https://assistant.example.com"],
    allowLocalDevOrigins: false,
  };

  // Allowed preflight
  const preflightOk = handleCorsPreflightOrReject(
    new Request("https://edge.test/fn", {
      method: "OPTIONS",
      headers: { Origin: "https://assistant.example.com" },
    }),
    corsConfig,
  );
  assert.ok(preflightOk.response);
  assert.equal(preflightOk.response.status, 204);
  assert.equal(
    preflightOk.response.headers.get("Access-Control-Allow-Origin"),
    "https://assistant.example.com",
  );
  assert.equal(preflightOk.response.headers.get("Vary"), "Origin");

  // Unexpected origin on OPTIONS -> 403, no ACAO header
  const preflightBad = handleCorsPreflightOrReject(
    new Request("https://edge.test/fn", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example.net" },
    }),
    corsConfig,
  );
  assert.ok(preflightBad.response);
  assert.equal(preflightBad.response.status, 403);
  assert.equal(preflightBad.response.headers.get("Access-Control-Allow-Origin"), null);
});

test("SEC-02: Edge Functions reject unexpected browser origins (403), allow Android/non-browser requests, and never treat CORS as auth", async () => {
  const corsConfig = {
    allowedOrigins: ["https://assistant.example.com"],
    allowLocalDevOrigins: false,
  };

  const mockAdapter = () => ({
    async getAuthenticatedUser() {
      return { user: null, error: "Invalid token" };
    },
    async checkRateLimit() {
      return { result: { allowed: true, retry_after_seconds: 0, remaining: 19 }, error: null };
    },
    async verifyConversationOwner() {
      return { owned: false, error: null };
    },
    async findExistingByClientMessageId() {
      return { userMessage: null, error: null };
    },
    async insertMessage() {
      return { message: null, error: null };
    },
    async getRecentMessages() {
      return { messages: [], error: null };
    },
    async searchNotes() {
      return { notes: [], error: null };
    },
    async createNote() {
      return { note: null, error: null };
    },
    async deleteNote() {
      return { deleted: false, error: null };
    },
    async listTasks() {
      return { tasks: [], error: null };
    },
    async createTask() {
      return { task: null, error: null };
    },
    async completeTask() {
      return { task: null, error: null };
    },
    async deleteTask() {
      return { deleted: false, error: null };
    },
    async getConversationMessages() {
      return { messages: [], error: null };
    },
    async getMemoryPrivacyEnabled() {
      return true;
    },
  });

  // 1. Unexpected browser origin -> 403 on gemini-proxy & assistant-tools
  const badGemini = await handleGeminiProxyRequest(
    new Request("https://edge.test/functions/v1/gemini-proxy", {
      method: "POST",
      headers: { Origin: "https://untrusted.attacker.test", "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    { geminiApiKey: "secret", createAdapter: mockAdapter, corsConfig },
  );
  assert.equal(badGemini.status, 403);
  assert.equal(badGemini.headers.get("Access-Control-Allow-Origin"), null);

  const badTools = await handleAssistantToolsRequest(
    new Request("https://edge.test/functions/v1/assistant-tools", {
      method: "POST",
      headers: { Origin: "https://untrusted.attacker.test", "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    { geminiApiKey: "secret", createAdapter: mockAdapter, corsConfig },
  );
  assert.equal(badTools.status, 403);

  // 2. Allowed browser origin WITHOUT JWT -> still fails with 401 (CORS is never auth)
  const allowedNoAuth = await handleAssistantToolsRequest(
    new Request("https://edge.test/functions/v1/assistant-tools", {
      method: "POST",
      headers: { Origin: "https://assistant.example.com", "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "smart_calculator", args: { expression: "2+2" } }),
    }),
    { geminiApiKey: "secret", createAdapter: mockAdapter, corsConfig },
  );
  assert.equal(allowedNoAuth.status, 401);
  assert.equal(
    allowedNoAuth.headers.get("Access-Control-Allow-Origin"),
    "https://assistant.example.com",
  );

  // 3. Android / non-browser request (no Origin header) -> passes CORS and reaches JWT check (401)
  const androidNoOrigin = await handleGeminiProxyRequest(
    new Request("https://edge.test/functions/v1/gemini-proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    { geminiApiKey: "secret", createAdapter: mockAdapter, corsConfig },
  );
  assert.equal(androidNoOrigin.status, 401);
  assert.equal(androidNoOrigin.headers.get("Access-Control-Allow-Origin"), null);
});

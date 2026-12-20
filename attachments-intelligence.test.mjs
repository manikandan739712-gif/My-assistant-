import test from "node:test";
import assert from "node:assert/strict";
import { handleGeminiProxyRequest } from "../.test-build/handler.js";
import {
  MAX_IMAGE_BYTES,
  MAX_PDF_BYTES,
  MAX_PDF_CONTEXT_CHARS,
  selectRelevantDocumentExcerpts,
  validateAttachmentOwnershipAndLimits,
} from "../.test-build/attachments.js";
import {
  hasPdfMagicHeader,
  validateAttachmentCandidate,
} from "../.test-build/attachmentTypes.js";
import { extractTextFromPdfBytes } from "../.test-build/attachmentService.js";

const CONV_A = "550e8400-e29b-41d4-a716-446655440111";
const CONV_B = "550e8400-e29b-41d4-a716-446655440222";
const ATT_IMG_A = "550e8400-e29b-41d4-a716-446655440333";
const ATT_PDF_A = "550e8400-e29b-41d4-a716-446655440444";
const FAKE_GEMINI_KEY = "TEST_SERVER_ONLY_GEMINI_SECRET";

function createMultimodalBackend() {
  const conversations = new Map([
    [CONV_A, { id: CONV_A, user_id: "user-a" }],
    [CONV_B, { id: CONV_B, user_id: "user-b" }],
  ]);
  const messages = [];
  const attachments = new Map([
    [
      ATT_IMG_A,
      {
        id: ATT_IMG_A,
        user_id: "user-a",
        conversation_id: CONV_A,
        message_id: null,
        file_name: "receipt.jpg",
        mime_type: "image/jpeg",
        file_size_bytes: 1200,
        storage_path: `user-a/${CONV_A}/${ATT_IMG_A}-receipt.jpg`,
        extracted_text: null,
        created_at: "2026-12-20T00:00:00Z",
      },
    ],
    [
      ATT_PDF_A,
      {
        id: ATT_PDF_A,
        user_id: "user-a",
        conversation_id: CONV_A,
        message_id: null,
        file_name: "solar-guide.pdf",
        mime_type: "application/pdf",
        file_size_bytes: 45000,
        storage_path: `user-a/${CONV_A}/${ATT_PDF_A}-solar-guide.pdf`,
        extracted_text:
          "Section 1: Solar panel efficiency in Tamil Nadu averages 20 percent.\n\n" +
          "Section 2: Unrelated historical appendix about ancient maritime routes. ".repeat(140) +
          "\n\nSection 3: Battery inverter maintenance schedule recommends cleaning every 30 days.",
        created_at: "2026-12-20T00:01:00Z",
      },
    ],
  ]);

  const storageBlobs = new Map([
    [`user-a/${CONV_A}/${ATT_IMG_A}-receipt.jpg`, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])],
  ]);

  let seq = 0;
  const validTokens = {
    "Bearer token-user-a": { id: "user-a" },
    "Bearer token-user-b": { id: "user-b" },
  };

  return {
    attachments,
    messages,
    createAdapter(authHeader) {
      const user = validTokens[authHeader] ?? null;
      return {
        async getAuthenticatedUser() {
          if (!user) return { user: null, error: "Unauthorized" };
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
        async getOwnedAttachments(ids, conversationId, userId) {
          const owned = ids
            .map((id) => attachments.get(id))
            .filter((a) => a && a.user_id === userId && a.conversation_id === conversationId);
          return { attachments: owned, error: null };
        },
        async getRecentConversationAttachments(conversationId, userId, limit) {
          const rows = Array.from(attachments.values())
            .filter((a) => a.conversation_id === conversationId && a.user_id === userId && a.message_id !== null)
            .slice(-limit);
          return { attachments: rows, error: null };
        },
        async linkAttachmentsToMessage(ids, messageId) {
          for (const id of ids) {
            const att = attachments.get(id);
            if (att) att.message_id = messageId;
          }
          return { error: null };
        },
        async downloadAttachmentBytes(storagePath) {
          const bytes = storageBlobs.get(storagePath);
          if (!bytes) return { bytes: null, error: "Not found" };
          return { bytes, error: null };
        },
      };
    },
  };
}

test("image and PDF validation enforces allowed MIME types, size limits, and PDF magic header", () => {
  assert.equal(validateAttachmentCandidate({ name: "photo.jpg", mimeType: "image/jpeg", sizeBytes: 500_000, alreadyCompressed: true }), null);
  assert.equal(validateAttachmentCandidate({ name: "doc.pdf", mimeType: "application/pdf", sizeBytes: MAX_PDF_BYTES }), null);

  // Unsupported file types
  assert.match(
    validateAttachmentCandidate({ name: "anim.gif", mimeType: "image/gif", sizeBytes: 1000 }) ?? "",
    /unsupported file type/i,
  );
  assert.match(
    validateAttachmentCandidate({ name: "app.exe", mimeType: "application/octet-stream", sizeBytes: 1000 }) ?? "",
    /unsupported file type/i,
  );

  // Oversized rejections
  assert.match(
    validateAttachmentCandidate({ name: "huge.jpg", mimeType: "image/jpeg", sizeBytes: MAX_IMAGE_BYTES + 1, alreadyCompressed: true }) ?? "",
    /2 MB/i,
  );
  assert.match(
    validateAttachmentCandidate({ name: "huge.pdf", mimeType: "application/pdf", sizeBytes: MAX_PDF_BYTES + 1 }) ?? "",
    /5 MB/i,
  );

  // PDF header & text extraction
  const fakePdf = new TextEncoder().encode("HELLO NOT A PDF");
  assert.equal(hasPdfMagicHeader(fakePdf), false);
  assert.throws(() => extractTextFromPdfBytes(fakePdf), /Invalid PDF/i);

  const validMiniPdf = new TextEncoder().encode("%PDF-1.4\nBT (Solar Guide Summary) Tj ET\n%%EOF");
  assert.equal(hasPdfMagicHeader(validMiniPdf), true);
  assert.match(extractTextFromPdfBytes(validMiniPdf), /Solar Guide Summary/);
});

test("upload ownership rejects cross-user attachment access and unauthorized requests", async () => {
  const backend = createMultimodalBackend();

  // Unauthenticated request -> 401
  const unauthRes = await handleGeminiProxyRequest(
    new Request("https://local.test/functions/v1/gemini-proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId: CONV_A, message: "Describe this", attachmentIds: [ATT_IMG_A] }),
    }),
    { geminiApiKey: FAKE_GEMINI_KEY, createAdapter: backend.createAdapter },
  );
  assert.equal(unauthRes.status, 401);

  // User B trying to attach User A's file into User B's conversation -> 403
  const crossUserRes = await handleGeminiProxyRequest(
    new Request("https://local.test/functions/v1/gemini-proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer token-user-b" },
      body: JSON.stringify({ conversationId: CONV_B, message: "Read User A's image", attachmentIds: [ATT_IMG_A] }),
    }),
    { geminiApiKey: FAKE_GEMINI_KEY, createAdapter: backend.createAdapter },
  );
  assert.equal(crossUserRes.status, 403);

  // Direct ownership helper check
  const err = validateAttachmentOwnershipAndLimits(
    backend.attachments.get(ATT_IMG_A),
    "user-b",
    CONV_A,
  );
  assert.match(err ?? "", /does not belong/i);
});

test("sends compressed image inlineData to Gemini and supports Tamil & English follow-up responses", async () => {
  const backend = createMultimodalBackend();
  const capturedBodies = [];

  const mockFetch = async (_url, init) => {
    capturedBodies.push(JSON.parse(init.body));
    return new Response(
      JSON.stringify({
        candidates: [
          { content: { parts: [{ text: "இந்த படத்தில் உள்ள ரசீது தெளிவாக உள்ளது. Total is ₹450." }] } },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const res = await handleGeminiProxyRequest(
    new Request("https://local.test/functions/v1/gemini-proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer token-user-a" },
      body: JSON.stringify({
        conversationId: CONV_A,
        message: "இந்த படத்தில் என்ன உள்ளது? Explain in Tamil and English.",
        attachmentIds: [ATT_IMG_A],
        stream: false,
      }),
    }),
    { geminiApiKey: FAKE_GEMINI_KEY, createAdapter: backend.createAdapter, fetchImpl: mockFetch },
  );

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.match(data.assistantMessage.content, /ரசீது/);

  const userParts = capturedBodies[0].contents[0].parts;
  const inlinePart = userParts.find((p) => p.inlineData);
  assert.ok(inlinePart, "Expected inlineData image part sent to Gemini");
  assert.equal(inlinePart.inlineData.mimeType, "image/jpeg");
  assert.ok(inlinePart.inlineData.data.length > 0);
  assert.equal(backend.attachments.get(ATT_IMG_A).message_id, data.userMessage.id);
});

test("selects bounded relevant PDF excerpts for Q&A and supports Tamil/English summaries", async () => {
  const backend = createMultimodalBackend();
  const capturedBodies = [];

  const mockFetch = async (_url, init) => {
    capturedBodies.push(JSON.parse(init.body));
    return new Response(
      JSON.stringify({
        candidates: [
          { content: { parts: [{ text: "Summary: Clean inverter every 30 days. சுருக்கம் தயார்." }] } },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  // Targeted Q&A should select the inverter maintenance section without sending the full 10k+ irrelevant appendix
  const pdfText = backend.attachments.get(ATT_PDF_A).extracted_text;
  const targeted = selectRelevantDocumentExcerpts("What is the inverter maintenance schedule?", pdfText, 1200);
  assert.ok(targeted.length <= 1200);
  assert.match(targeted, /cleaning every 30 days/i);

  // Summary via gemini-proxy
  const res = await handleGeminiProxyRequest(
    new Request("https://local.test/functions/v1/gemini-proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer token-user-a" },
      body: JSON.stringify({
        conversationId: CONV_A,
        message: "Summarize this PDF document in Tamil and English (சுருக்கம்).",
        attachmentIds: [ATT_PDF_A],
        stream: false,
      }),
    }),
    { geminiApiKey: FAKE_GEMINI_KEY, createAdapter: backend.createAdapter, fetchImpl: mockFetch },
  );

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.match(data.assistantMessage.content, /சுருக்கம்/);

  const pdfPart = capturedBodies[0].contents[0].parts.find((p) => typeof p.text === "string" && p.text.includes("[Attached PDF Document: solar-guide.pdf]"));
  assert.ok(pdfPart, "Expected bounded PDF context part sent to Gemini");
  assert.ok(pdfPart.text.length <= MAX_PDF_CONTEXT_CHARS + 100);
});

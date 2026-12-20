import test from "node:test";
import assert from "node:assert/strict";
import {
  createSpeechRecognitionSession,
  getVoiceSupport,
  mapRecognitionError,
  pickVoiceForLanguage,
  requestMicrophonePermission,
  speakText,
  stopSpeaking,
} from "../.test-build/web/services/voiceService.js";

test("detects unsupported browser cleanly for fallback to text chat", () => {
  const support = getVoiceSupport({});
  assert.deepEqual(support, { speechRecognition: false, speechSynthesis: false });
  const session = createSpeechRecognitionSession("en-US", {}, {});
  assert.equal(session, null);
});

test("handles microphone permission denial and releases stream immediately when granted", async () => {
  const deniedEnv = {
    mediaDevices: {
      async getUserMedia() {
        const err = new Error("Permission denied");
        err.name = "NotAllowedError";
        throw err;
      },
    },
  };
  const denied = await requestMicrophonePermission(deniedEnv);
  assert.equal(denied.granted, false);
  assert.match(denied.error, /permission was denied/i);

  let stopped = false;
  const grantedEnv = {
    mediaDevices: {
      async getUserMedia() {
        return { getTracks: () => [{ stop: () => { stopped = true; } }] };
      },
    },
  };
  const granted = await requestMicrophonePermission(grantedEnv);
  assert.equal(granted.granted, true);
  assert.equal(stopped, true, "Audio track must be stopped immediately so no raw audio is recorded");
});

test("maps speech recognition errors to user-friendly messages", () => {
  assert.match(mapRecognitionError("not-allowed"), /permission/i);
  assert.match(mapRecognitionError("no-speech"), /no speech/i);
  assert.match(mapRecognitionError("audio-capture"), /no microphone/i);
  assert.match(mapRecognitionError("network"), /network error/i);
  assert.match(mapRecognitionError("aborted"), /cancelled/i);
});

test("supports Tamil (ta-IN) and English (en-US) recognition and prevents duplicate final callbacks", () => {
  class FakeRecognition {
    constructor() {
      this.lang = "";
      this.continuous = false;
      this.interimResults = false;
      this.maxAlternatives = 1;
    }
    start() { this.onstart?.(); }
    stop() { this.onend?.(); }
    abort() { this.onend?.(); }
  }

  const finals = [];
  const errors = [];
  const session = createSpeechRecognitionSession(
    "ta-IN",
    {
      onFinalResult: (t) => finals.push(t),
      onError: (m) => errors.push(m),
    },
    { webkitSpeechRecognition: FakeRecognition },
  );

  assert.ok(session);
  assert.equal(session.lang, "ta-IN");

  // Emit two final events — only the first should fire to prevent duplicate sends
  session.onresult({
    resultIndex: 0,
    results: { length: 1, 0: { isFinal: true, 0: { transcript: "வணக்கம்" } } },
  });
  session.onresult({
    resultIndex: 0,
    results: { length: 1, 0: { isFinal: true, 0: { transcript: "வணக்கம்" } } },
  });
  assert.deepEqual(finals, ["வணக்கம்"]);

  session.onerror({ error: "network" });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /network/i);
});

test("selects Tamil and English TTS voices, speaks text, and cancels speech cleanly", () => {
  const voices = [{ lang: "en-US" }, { lang: "ta-IN" }, { lang: "fr-FR" }];
  assert.equal(pickVoiceForLanguage(voices, "ta-IN")?.lang, "ta-IN");
  assert.equal(pickVoiceForLanguage(voices, "en-US")?.lang, "en-US");

  let cancelCount = 0;
  let spokenUtterance = null;
  let started = false;
  let ended = false;

  class FakeUtterance {
    constructor(text) {
      this.text = text;
      this.lang = "";
      this.voice = null;
    }
  }

  const env = {
    SpeechSynthesisUtterance: FakeUtterance,
    speechSynthesis: {
      cancel() { cancelCount++; },
      getVoices() { return voices; },
      speak(u) {
        spokenUtterance = u;
        u.onstart?.();
        u.onend?.();
      },
    },
  };

  const ok = speakText(
    "வணக்கம்!",
    "ta-IN",
    {
      onStart: () => { started = true; },
      onEnd: () => { ended = true; },
    },
    env,
  );

  assert.equal(ok, true);
  assert.equal(spokenUtterance.lang, "ta-IN");
  assert.equal(spokenUtterance.voice.lang, "ta-IN");
  assert.equal(started, true);
  assert.equal(ended, true);

  stopSpeaking(env);
  assert.equal(cancelCount, 2);
});

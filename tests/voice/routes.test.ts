import { eq } from "drizzle-orm";
import { conversations, llmUsage, voiceCalls } from "@/lib/db/schema";
import { encrypt } from "@/lib/crypto";
import { computeMetrics, getChat, handleChatMessage } from "@/lib/orchestrator";
import { listTimeline } from "@/lib/timeline";
import { browserCall, reserveTwilio, runCalls, updateTwilio } from "@/lib/voice/calls";
import { voiceDatabase } from "./database";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST as tts } from "@/app/api/voice/tts/route";
import { POST as stt } from "@/app/api/voice/stt/route";
import { encryptedTtsUrl, readTtsToken } from "@/lib/voice/tts-url";

const origin = "https://rescue.example";
const input = { text: "कल + 5? & #1", lang: "hi", conversationId: "id&2" } as const;
const fetchMock = vi.fn<typeof fetch>();
const db = voiceDatabase(input.conversationId, "auth", "retry", "missing-key", "pcm", "webm", "unavailable");

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-secret");
  vi.stubEnv("SARVAM_API_KEY", "test-key");
  vi.stubEnv("GNANI_API_KEY", undefined);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", fetchMock.mockReset());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function postJson(body: unknown) {
  return tts(new Request(`${origin}/api/voice/tts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

function postAudio(conversationId: string, audio: Blob | string) {
  const form = new FormData();
  form.set("conversationId", conversationId);
  form.set("audio", audio);
  return stt(new Request(`${origin}/api/voice/stt`, { method: "POST", body: form }));
}

describe("encrypted TTS URL", () => {
  it("binds all three fields to the session secret, including exact whitespace", () => {
    const token = new URL(encryptedTtsUrl(origin, input)).searchParams.get("t")!;
    expect(readTtsToken(token)).toEqual(input);
    for (const change of [{ text: input.text + " " }, { lang: "hinglish" }, { conversationId: "other" }] as const) {
      const changed = { ...input, ...change };
      const other = new URL(encryptedTtsUrl(origin, changed)).searchParams.get("t");
      expect(readTtsToken(other)).toEqual(changed);
      expect(readTtsToken(token)).not.toEqual(changed);
    }
    expect(readTtsToken("bad")).toBeNull();
    expect(readTtsToken(encrypt(JSON.stringify(input)))).toBeNull();
    expect(readTtsToken(encrypt("{}", "tts"))).toBeNull();
    vi.stubEnv("SESSION_SECRET", "rotated");
    expect(readTtsToken(token)).toBeNull();
    vi.stubEnv("SESSION_SECRET", undefined);
    expect(readTtsToken(token)).toBeNull();
    expect(() => encryptedTtsUrl(origin, input)).toThrow("SESSION_SECRET");
  });

  it("serves binary audio without caching and preserves encrypted Unicode and URL delimiters", async () => {
    const url = new URL(encryptedTtsUrl(origin, input));
    expect(url.pathname).toBe("/api/voice/tts");
    expect([...url.searchParams.keys()]).toEqual(["t"]);
    expect(url.href).not.toBe(encryptedTtsUrl(origin, input));
    expect(decodeURIComponent(url.href)).not.toContain(input.text);
    expect(decodeURIComponent(url.href)).not.toContain(input.conversationId);
    fetchMock.mockResolvedValue(Response.json({ audios: ["AAH/"] }));
    const response = await GET(new Request(url));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/wav");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([0, 1, 255]));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).text).toBe(input.text);
  });

  it("rejects absent and altered tokens before spending budget", async () => {
    const data = { ...input, conversationId: "auth", text: "x".repeat(2000) };
    const url = new URL(encryptedTtsUrl(origin, data));
    const token = url.searchParams.get("t")!;
    const changed = (token[0] === "A" ? "B" : "A") + token.slice(1);
    for (const query of ["", "t=bad", "t=" + changed, "t=" + token + "!", "t=" + token + "&lang=ta"]) {
      url.search = query;
      const result = await GET(new Request(url));
      expect(result.status).toBe(403);
      expect(await result.json()).toEqual({ error: "Invalid signature" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(Response.json({ audios: ["YQ=="] }));
    expect((await postJson(data)).status).toBe(200);
    expect((await GET(new Request(encryptedTtsUrl(origin, data)))).status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// 8 kHz mono 16-bit PCM with a canonical 44-byte header.
function wav(seconds: number) {
  const dataSize = seconds * 16000;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(16000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);
  return new Blob([header, new Uint8Array(dataSize)], { type: "audio/wav" });
}

describe("voice routes", () => {
  it.each([
    "42 MG Road, near CMH Hospital, Bengaluru 560038",
    "Flat 7",
    "புதிய முகவரி: கமலா இல்லம், சென்னை - ௬௦௦௦௦௧",
    "मेरा नंबर ९८७६५४३२१० है",
    "Mail me at test@example.org",
  ])("keeps private read-backs off server speech providers (%s)", async text => {
    const data = { ...input, text };
    const browser = await postJson(data);
    expect(browser.status).toBe(503);
    expect(await browser.json()).toEqual({ fallback: "browser" });
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(Response.json({ audios: ["AAH/"] }));
    const playback = await GET(new Request(encryptedTtsUrl(origin, data)));
    expect(playback.status).toBe(200);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).text).toBe("कृपया चैट में जानकारी देखें।");
  });

  it("can still ask for address details on a call", async () => {
    const text = "Please share your house/flat & street, landmark, 6-digit pincode so we can update your address.";
    fetchMock.mockResolvedValueOnce(Response.json({ audios: ["AAH/"] }));
    expect((await postJson({ ...input, text })).status).toBe(200);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).text).toBe(text);
  });

  it("rejects missing and expired conversations but allows a recent final reply", async () => {
    expect((await postAudio("missing", wav(1))).status).toBe(404);
    expect((await postJson({ ...input, conversationId: "missing" })).status).toBe(404);
    const where = eq(conversations.id, input.conversationId);
    await db.update(conversations).set({ status: "closed", finishedAt: new Date(Date.now() - 610_000) }).where(where);
    expect((await postJson(input)).status).toBe(404);
    expect((await postAudio(input.conversationId, wav(1))).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    await db.update(conversations).set({ finishedAt: new Date(Date.now() - 590_000) }).where(where);
    fetchMock.mockResolvedValueOnce(Response.json({ audios: ["AAH/"] }));
    expect((await postJson(input)).status).toBe(200);
  });

  it("rejects oversized audio and inconsistent or unsupported PCM formats", async () => {
    expect((await postAudio("pcm", new Blob([new Uint8Array(1_500_001)]))).status).toBe(413);
    for (const [offset, value] of [[22, 3], [24, 96000], [24, 7999], [34, 8], [28, 999999], [40, 200]]) {
      const bytes = Buffer.from(await wav(1).arrayBuffer());
      if (offset === 22 || offset === 34) bytes.writeUInt16LE(value, offset);
      else bytes.writeUInt32LE(value, offset);
      if (offset === 24) bytes.writeUInt32LE(2 * value, 28);
      expect((await postAudio("pcm", new Blob([bytes], { type: "audio/wav" }))).status).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("bills successful speech in INR for the measured seconds and characters", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ transcript: "Hello", language_code: "en-IN" }))
      .mockResolvedValueOnce(Response.json({ audios: ["AAH/"] }));
    expect((await postAudio(input.conversationId, wav(30))).status).toBe(200);
    expect((await postJson({ ...input, text: "hello" })).status).toBe(200);
    const costs = await db.select().from(llmUsage).orderBy(llmUsage.id);
    expect(costs).toMatchObject([
      { provider: "sarvam", model: "saaras:v4", costInr: "0.245" },
      { provider: "sarvam", model: "bulbul:v4-flash", costInr: "0.01" },
    ]);
    expect((await computeMetrics()).costPerRescueInr).toBeNull();
    await db.update(conversations).set({ status: "resolved" }).where(eq(conversations.id, input.conversationId));
    expect((await computeMetrics()).costPerRescueInr).toBeCloseTo(0.255);
  });

  it("reserves characters once across a 5xx retry and enforces the remaining allowance", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ audios: ["YQ=="] }));
    const data = { ...input, conversationId: "retry", text: "x".repeat(1001) };
    expect((await postJson(data)).status).toBe(200);
    expect((await postJson(data)).status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await db.select().from(llmUsage)).toHaveLength(1);
  });

  it("uses the last STT and encrypted TTS allowances on failover and bills only Gnani", async () => {
    vi.stubEnv("GNANI_API_KEY", "backup-key");
    const conversationId = "retry";
    const where = eq(conversations.id, conversationId);
    await db.update(conversations).set({
      lang: "hinglish", ttsCalls: 11, ttsCharacters: 1995, sttSeconds: 162,
    }).where(where);
    const audio = wav(1);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ transcript: "Kal morning", request_id: "private" }))
      .mockRejectedValueOnce(new TypeError("Connection lost"))
      .mockResolvedValueOnce(new Response(audio));

    const transcript = await postAudio(conversationId, wav(18));
    expect(await transcript.json()).toEqual({ text: "Kal morning", lang: "hinglish" });
    const forms = fetchMock.mock.calls.slice(0, 2).map(([, init]) => init?.body as FormData);
    expect(forms.map(form => form.get("language_code"))).toEqual(["hi-IN", "hi-IN"]);
    expect(forms[0].get("mode")).toBe("translit");
    expect(forms[1].get("format")).toBe("transliterate");

    const data = { conversationId, text: "Hi 👋!", lang: "hinglish" } as const;
    const reply = await GET(new Request(encryptedTtsUrl(origin, data)));
    expect(reply.headers.get("content-type")).toBe("audio/wav");
    expect(Buffer.from(await reply.arrayBuffer())).toEqual(Buffer.from(await audio.arrayBuffer()));
    expect((await postJson(data)).status).toBe(429);
    expect((await postAudio(conversationId, wav(1))).status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const [row] = await db.select().from(conversations).where(where);
    expect(row).toMatchObject({ ttsCalls: 12, ttsCharacters: 2000, sttSeconds: 180 });
    expect(await db.select().from(llmUsage).orderBy(llmUsage.id)).toMatchObject([
      { provider: "gnani", model: "prisma-v3.0", costInr: "0.1" },
      { provider: "gnani", model: "timbre-v3.0", costInr: "0.009" },
    ]);
  });

  it("shares a conversation budget across providers and skips unsupported clips before reservation", async () => {
    vi.stubEnv("GNANI_API_KEY", "backup-key");
    const conversationId = "pcm";
    const where = eq(conversations.id, conversationId);
    await db.update(conversations).set({ lang: "ta", sttSeconds: 120 }).where(where);
    fetchMock.mockResolvedValueOnce(Response.json({ transcript: "இன்று", language_code: "ta-IN" }))
      .mockResolvedValueOnce(Response.json({ transcript: "நாளை", detected_language_code: "ta-IN" }));
    expect((await postAudio(conversationId, wav(30))).status).toBe(200);
    vi.stubEnv("SARVAM_API_KEY", undefined);
    const unsupported = await postAudio(conversationId, new Blob(["clip"], { type: "audio/webm" }));
    expect(unsupported.status).toBe(503);
    expect(await unsupported.json()).toEqual({ fallback: "browser" });
    expect((await postAudio(conversationId, wav(30))).status).toBe(200);
    expect((await postAudio(conversationId, wav(1))).status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // A customer may answer in another language, so neither provider gets a fixed one.
    const codes = fetchMock.mock.calls.map(([, init]) => (init?.body as FormData).get("language_code"));
    expect(codes).toEqual([null, "indic-auto"]);
    expect(await db.select().from(llmUsage).orderBy(llmUsage.id)).toMatchObject([
      { provider: "sarvam", model: "saaras:v4" }, { provider: "gnani", model: "prisma-v3.0" },
    ]);
  });

  it("returns browser fallback without billing when both providers fail", async () => {
    vi.stubEnv("GNANI_API_KEY", "backup-key");
    fetchMock.mockImplementation(async () => new Response(null, { status: 503 }));
    for (const result of [await postAudio(input.conversationId, wav(2)), await postJson(input)]) {
      expect(result.status).toBe(503);
      expect(await result.json()).toEqual({ fallback: "browser" });
    }
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(await db.select().from(llmUsage)).toEqual([]);
    const [row] = await db.select().from(conversations).where(eq(conversations.id, input.conversationId));
    expect(row).toMatchObject({ ttsCalls: 1, ttsCharacters: [...input.text].length, sttSeconds: 2 });
  });

  it("does not spend budget without an API key", async () => {
    const data = { ...input, conversationId: "missing-key", text: "x".repeat(2000) };
    vi.stubEnv("SARVAM_API_KEY", undefined);
    expect((await postJson(data)).status).toBe(503);
    vi.stubEnv("SARVAM_API_KEY", "test-key");
    fetchMock.mockResolvedValueOnce(Response.json({ audios: ["AAH/"] }));
    expect((await postJson(data)).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns only text and lang and charges measured WAV duration", async () => {
    fetchMock.mockImplementation(async () => Response.json({
      transcript: "Kal", language_code: "hi-IN", request_id: "internal",
    }));
    expect((await postAudio("pcm", wav(31))).status).toBe(400);
    for (let i = 0; i < 9; i++) {
      const response = await postAudio("pcm", wav(20));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ text: "Kal", lang: "hinglish" });
    }
    expect((await postAudio("pcm", wav(1))).status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(9);
  });

  it("charges the REST clip maximum for formats with unknown duration", async () => {
    fetchMock.mockImplementation(async () => Response.json({ transcript: "Hi", language_code: "en-IN" }));
    const clip = new Blob(["clip"], { type: "audio/webm" });
    for (let i = 0; i < 6; i++) expect((await postAudio("webm", clip)).status).toBe(200);
    expect((await postAudio("webm", clip)).status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("returns 503 browser fallback on both routes", async () => {
    // Keep this test's process-wide cooldown in the past.
    vi.spyOn(Date, "now").mockReturnValue(0);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 402 }));
    const speech = await postAudio("unavailable", wav(1));
    vi.stubEnv("SARVAM_API_KEY", undefined);
    const audio = await postJson({ ...input, conversationId: "unavailable" });
    for (const response of [speech, audio]) {
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ fallback: "browser" });
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["5xx", "timeout", "network"])("falls back to browser speech for Sarvam %s", async failure => {
    fetchMock.mockImplementation(async () => {
      if (failure === "5xx") return new Response(null, { status: 503 });
      if (failure === "timeout") throw new DOMException("Timed out", "TimeoutError");
      throw new TypeError("Connection lost");
    });
    const speech = await postAudio(input.conversationId, wav(1));
    const audio = await postJson(input);
    for (const response of [speech, audio]) {
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ fallback: "browser" });
    }
    expect(fetchMock).toHaveBeenCalledTimes(failure === "5xx" ? 4 : 2);
    expect(await db.select().from(llmUsage)).toEqual([]);
  });

  it("rejects invalid input without calling the provider", async () => {
    expect((await postJson({ ...input, lang: "xyz" })).status).toBe(400);
    expect((await postJson({ ...input, text: " " })).status).toBe(400);
    expect((await postJson({ ...input, conversationId: "" })).status).toBe(400);
    expect((await postAudio("", wav(1))).status).toBe(400);
    expect((await postAudio("bad", new Blob())).status).toBe(400);
    expect((await postAudio("bad", "string"))).toMatchObject({ status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("call lifecycle", () => {
  const id = input.conversationId;
  const tick = (ms: number) => runCalls(new Date(ms), Date.now() + 5000);
  const calls = () => db.select().from(voiceCalls).orderBy(voiceCalls.id);

  it.each(["poll", "voice"])("keeps a browser call alive for 60s after a %s heartbeat", async source => {
    const before = Date.now();
    await browserCall(id, "start", new Date(before - 45_000));
    if (source === "poll") {
      expect((await getChat(id)).incomingCall?.status).toBe("active");
    } else {
      vi.stubEnv("TMS_BASE_URL", "https://tms.test");
      vi.stubEnv("GEMINI_API_KEY", undefined);
      vi.stubEnv("GROQ_API_KEY", undefined);
      await db.update(conversations).set({ tmsKeyEnc: encrypt("test") }).where(eq(conversations.id, id));
      await handleChatMessage(id, "Evening", "voice");
    }
    const [call] = await calls();
    expect(call.heartbeatAt?.getTime()).toBeGreaterThanOrEqual(before);
    const heartbeat = call.heartbeatAt!.getTime();
    await tick(heartbeat + 59_999);
    expect((await calls())[0].endedAt).toBeNull();
    await tick(heartbeat + 60_000);
    await tick(heartbeat + 70_000);
    expect(await calls()).toMatchObject([{ status: "ended", endedAt: new Date(heartbeat + 60_000) }]);
    expect((await listTimeline({ conversationId: id })).filter(e => e.type === "voice_call_ended")).toHaveLength(1);
  });

  it("never revives an expired browser call on a late poll or blocks a new call before cleanup", async () => {
    await browserCall(id, "start", new Date(Date.now() - 61_000));
    expect((await getChat(id)).incomingCall).toBeNull();
    await browserCall(id, "start", new Date(Date.now() - 61_000));
    expect(await reserveTwilio(id)).toMatchObject({ kind: "twilio" });
    expect(await calls()).toMatchObject([{ status: "ended" }, { status: "ended" }, { status: "ringing" }]);
  });

  it("expires an active Twilio call at ten minutes even if chat is being polled", async () => {
    const call = await reserveTwilio(id);
    await updateTwilio(id, "CA-demo", "in-progress", call!.id);
    const start = +call!.startedAt;
    await tick(start + 599_999);
    expect((await getChat(id)).incomingCall).toBeNull();
    expect(await calls()).toMatchObject([{ status: "active", endedAt: null }]);
    await tick(start + 600_000);
    expect(await calls()).toMatchObject([{ status: "ended", endedAt: new Date(start + 600_000) }]);
    expect((await browserCall(id, "ring")).incomingCall?.status).toBe("ringing");
    await updateTwilio(id, "CA-demo", "completed", call!.id);
    expect((await calls())[1].status).toBe("ringing");
  });

  it("ignores end while ringing, decline after accept, and accept after hangup", async () => {
    const ring = await browserCall(id, "ring");
    expect(await browserCall(id, "end")).toEqual(ring);
    const tabs = await Promise.all([browserCall(id, "accept"), browserCall(id, "accept")]);
    expect(tabs.filter(result => "greeting" in result)).toHaveLength(1);
    expect(tabs[0].incomingCall).toEqual({ ...ring.incomingCall, status: "active" });
    expect((await browserCall(id, "decline")).incomingCall).toEqual(tabs[0].incomingCall);
    expect(await calls()).toMatchObject([{ status: "active", endedAt: null }]);
    await browserCall(id, "end");
    expect(await browserCall(id, "accept")).toEqual({ incomingCall: null });
    expect(await calls()).toMatchObject([{ status: "ended" }]);
    expect((await listTimeline({ conversationId: id })).map(e => e.type)).toEqual(["voice_call_started", "voice_call_ended"]);
  });
});

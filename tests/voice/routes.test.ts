import { eq } from "drizzle-orm";
import { conversations, llmUsage } from "@/lib/db/schema";
import { computeMetrics } from "@/lib/orchestrator";
import { voiceDatabase } from "./database";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST as tts } from "@/app/api/voice/tts/route";
import { POST as stt } from "@/app/api/voice/stt/route";
import { signedTtsUrl, signTts, verifyTtsSignature } from "@/lib/voice/tts-url";

const origin = "https://rescue.example";
const input = { text: "कल + 5? & #1", lang: "hi", conversationId: "id&2" } as const;
const fetchMock = vi.fn<typeof fetch>();
const db = voiceDatabase(input.conversationId, "auth", "retry", "missing-key", "pcm", "webm", "unavailable");

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-secret");
  vi.stubEnv("SARVAM_API_KEY", "test-key");
  vi.stubGlobal("fetch", fetchMock.mockReset());
});

afterEach(() => {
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

describe("signed TTS URL", () => {
  it("binds all three fields to the session secret, including exact whitespace", () => {
    const sig = signTts(input);
    expect(verifyTtsSignature(input, sig)).toBe(true);
    expect(verifyTtsSignature({ ...input, text: input.text + " " }, sig)).toBe(false);
    expect(verifyTtsSignature({ ...input, lang: "hinglish" }, sig)).toBe(false);
    expect(verifyTtsSignature({ ...input, conversationId: "other" }, sig)).toBe(false);
    expect(verifyTtsSignature(input, "bad")).toBe(false);
    vi.stubEnv("SESSION_SECRET", "rotated");
    expect(verifyTtsSignature(input, sig)).toBe(false);
    vi.stubEnv("SESSION_SECRET", undefined);
    expect(verifyTtsSignature(input, sig)).toBe(false);
    expect(() => signTts(input)).toThrow("SESSION_SECRET");
  });

  it("serves binary audio without caching and preserves signed Unicode and URL delimiters", async () => {
    const url = new URL(signedTtsUrl(origin, input));
    expect(url.pathname).toBe("/api/voice/tts");
    expect(url.searchParams.get("c")).toBe(input.conversationId);
    fetchMock.mockResolvedValue(Response.json({ audios: ["AAH/"] }));
    const response = await GET(new Request(url));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/wav");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([0, 1, 255]));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).text).toBe(input.text);
  });

  it("rejects absent and altered signatures before spending budget", async () => {
    const data = { ...input, conversationId: "auth", text: "x".repeat(2000) };
    const url = new URL(signedTtsUrl(origin, data));
    url.searchParams.set("lang", "ta");
    expect((await GET(new Request(url))).status).toBe(403);
    url.searchParams.delete("sig");
    expect((await GET(new Request(url))).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(Response.json({ audios: ["YQ=="] }));
    expect((await postJson(data)).status).toBe(200);
    expect((await GET(new Request(signedTtsUrl(origin, data)))).status).toBe(429);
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
      { provider: "sarvam", costInr: "0.245" }, { provider: "sarvam", costInr: "0.01" },
    ]);
    expect((await computeMetrics()).costPerRescueInr).toBeNull();
    await db.update(conversations).set({ status: "resolved" }).where(eq(conversations.id, input.conversationId));
    expect((await computeMetrics()).costPerRescueInr).toBeCloseTo(0.255);
  });

  it("checks the remaining character allowance again before a 5xx retry", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    const response = await postJson({ ...input, conversationId: "retry", text: "x".repeat(1001) });
    expect(response.status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(1);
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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST as tts } from "@/app/api/voice/tts/route";
import { POST as stt } from "@/app/api/voice/stt/route";
import { signedTtsUrl, signTts, verifyTtsSignature } from "@/lib/voice/tts-url";

const origin = "https://rescue.example";
const input = { text: "कल + 5? & #1", lang: "hi", conversationId: "id&2" } as const;
const fetchMock = vi.fn<typeof fetch>();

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

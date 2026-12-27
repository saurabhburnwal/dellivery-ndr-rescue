import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { speechKeys } from "@/lib/env";
import { createSpeechClient, synthesize, transcribe, VoiceUnavailableError } from "@/lib/voice/speech";

const fetchMock = vi.fn<typeof fetch>();
const sarvam = "https://api.sarvam.ai/text-to-speech";
const gnani = "https://api.vachana.ai/api/v1/tts/inference";
const audio = new Blob(["RIFF....WAVE\u0000"], { type: "audio/wav" });
const paths = () => fetchMock.mock.calls.map(([url]) => url);
const unavailable = (status: number) => new Response("sensitive error 9876543210", { status });
const pending = () => new Promise<Response>(() => {});
let start = 0;

beforeEach(() => {
  // Each test starts after all previous in-process cooldowns have expired.
  start += 1_000_000;
  vi.useFakeTimers({ now: start });
  vi.stubEnv("SARVAM_API_KEY", "private-sarvam-key");
  vi.stubEnv("GNANI_API_KEY", "private-gnani-key");
  vi.stubGlobal("fetch", fetchMock.mockReset());
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("speech selection", () => {
  it("prefers Sarvam and leaves Gnani idle on success", async () => {
    fetchMock.mockResolvedValue(Response.json({ audios: ["YQ=="] }));
    expect((await synthesize("Hello", "en")).audio.toString()).toBe("a");
    expect(paths()).toEqual([sarvam]);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it.each([401, 402, 403, 429, 500, 502, 503, 504, 599])("fails over immediately on HTTP %i", async status => {
    fetchMock.mockResolvedValueOnce(unavailable(status)).mockResolvedValueOnce(new Response(audio));
    expect((await synthesize("Secret text 9876543210", "en")).mime).toBe("audio/wav");
    expect(paths()).toEqual([sarvam, gnani]);
    expect(vi.mocked(console.warn).mock.calls).toEqual([[`sarvam HTTP ${status} -> gnani`]]);
  });

  it.each([400, 404, 422])("does not fail over on Sarvam input errors (HTTP %i)", async status => {
    fetchMock.mockResolvedValueOnce(unavailable(status));
    await expect(synthesize("Hello", "en")).rejects.toThrow(`HTTP ${status}`);
    expect(paths()).toEqual([sarvam]);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("does not log audio, transcripts, phone numbers, credentials or a network error", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("private-sarvam-key, 9876543210"))
      .mockResolvedValueOnce(Response.json({ transcript: "secret transcript", detected_language_code: "en-IN" }));
    const result = await transcribe(new Blob(["private audio"], { type: "audio/ogg" }));
    expect(result.text).toBe("secret transcript");
    expect(paths()).toEqual(["https://api.sarvam.ai/speech-to-text", "https://api.vachana.ai/stt/v3"]);
    expect(vi.mocked(console.warn).mock.calls).toEqual([["sarvam -> gnani"]]);
  });

  it("works with just Gnani and makes no reservation with neither key", async () => {
    vi.stubEnv("SARVAM_API_KEY", "  ");
    fetchMock.mockResolvedValueOnce(new Response(audio));
    const reserve = vi.fn(async () => {});
    const client = createSpeechClient({ reserve });
    await client.synthesize("Hello", "en");
    vi.stubEnv("GNANI_API_KEY", undefined);
    expect(speechKeys()).toBeUndefined();
    await expect(client.synthesize("Hello", "en")).rejects.toBeInstanceOf(VoiceUnavailableError);
    expect(paths()).toEqual([gnani]);
    expect(reserve).toHaveBeenCalledTimes(1);
  });

  it("returns VoiceUnavailableError when both fail and never bills a failed provider", async () => {
    fetchMock.mockResolvedValueOnce(unavailable(503)).mockResolvedValueOnce(unavailable(422));
    const record = vi.fn();
    const reserve = vi.fn();
    const client = createSpeechClient({ record, reserve });
    await expect(client.synthesize("Hello", "en")).rejects.toBeInstanceOf(VoiceUnavailableError);
    expect(paths()).toEqual([sarvam, gnani]);
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(record).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it("does not send a WebM clip to Gnani after Sarvam fails", async () => {
    fetchMock.mockResolvedValueOnce(unavailable(502));
    const clip = new Blob(["clip"], { type: "audio/webm" });
    await expect(transcribe(clip)).rejects.toBeInstanceOf(VoiceUnavailableError);
    expect(paths()).toEqual(["https://api.sarvam.ai/speech-to-text"]);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("recovers a Hinglish turn when Sarvam ignores the Latin-script request", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ transcript: "कल", language_code: "hi-IN" }))
      .mockResolvedValueOnce(Response.json({ transcript: "Kal", detected_language_code: "en-IN" }));
    const record = vi.fn();
    const client = createSpeechClient({ lang: "hinglish", record });
    await expect(client.transcribe(audio)).resolves.toMatchObject({ text: "Kal", lang: "hinglish" });
    expect(record.mock.calls).toEqual([["gnani"]]);
  });

  it("preserves a no-speech result without billing an empty backup transcript", async () => {
    fetchMock.mockResolvedValueOnce(unavailable(500)).mockResolvedValueOnce(Response.json({ transcript: "" }));
    const record = vi.fn();
    const client = createSpeechClient({ lang: "kn", record });
    await expect(client.transcribe(audio)).resolves.toMatchObject({ text: "", lang: "kn" });
    expect(record).not.toHaveBeenCalled();
  });
});

describe("speech deadlines and cooldowns", () => {
  it.each([[401, 600_000], [402, 600_000], [403, 600_000], [429, 30_000], [500, 0]])(
    "shares the HTTP %i cooldown across TTS and STT for %i ms", async (status, ms) => {
      fetchMock.mockResolvedValueOnce(unavailable(status)).mockResolvedValueOnce(new Response(audio));
      await synthesize("Hello", "en");
      if (ms) {
        await vi.advanceTimersByTimeAsync(ms - 1);
        fetchMock.mockResolvedValueOnce(Response.json({ transcript: "Hello", detected_language_code: "en-IN" }));
        await transcribe(audio);
        expect(paths().at(-1)).toBe("https://api.vachana.ai/stt/v3");
        await vi.advanceTimersByTimeAsync(1);
      }
      fetchMock.mockResolvedValueOnce(Response.json({ audios: ["YQ=="] }));
      await synthesize("Hello", "en");
      expect(paths().at(-1)).toBe(sarvam);
    },
  );

  it("aborts Sarvam at 8s and caps both providers together at 20s even if fetch ignores abort", async () => {
    fetchMock.mockImplementation(pending);
    const failure = expect(synthesize("Test", "en")).rejects.toBeInstanceOf(VoiceUnavailableError);
    await vi.advanceTimersByTimeAsync(7999);
    expect(paths()).toEqual([sarvam]);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(paths()).toEqual([sarvam, gnani]);
    await vi.advanceTimersByTimeAsync(11_999);
    expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await failure;
    expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("also bounds a stalled response body and can recover with Gnani", async () => {
    const stalled = new Response(new ReadableStream());
    fetchMock.mockResolvedValueOnce(stalled).mockResolvedValueOnce(new Response(audio));
    const result = synthesize("Test", "en");
    await vi.advanceTimersByTimeAsync(8000);
    await expect(result).resolves.toMatchObject({ mime: "audio/wav" });
    expect(paths()).toEqual([sarvam, gnani]);
  });

  it.each([200, 429])("waits 1.1s and retries Gnani once (retry HTTP %i)", async status => {
    fetchMock.mockResolvedValueOnce(unavailable(502)).mockResolvedValueOnce(unavailable(429))
      .mockResolvedValueOnce(status === 200 ? new Response(audio) : unavailable(status));
    const reserve = vi.fn(async () => {});
    const record = vi.fn();
    const result = createSpeechClient({ reserve, record }).synthesize("Test", "en");
    const check = status === 200
      ? expect(result).resolves.toMatchObject({ mime: "audio/wav" })
      : expect(result).rejects.toMatchObject({ status: 429 });
    await vi.advanceTimersByTimeAsync(1099);
    expect(paths()).toEqual([sarvam, gnani]);
    await vi.advanceTimersByTimeAsync(1);
    await check;
    expect(paths()).toEqual([sarvam, gnani, gnani]);
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(record.mock.calls).toEqual(status === 200 ? [["gnani"]] : []);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it("reuses the same multipart clip on a Gnani STT retry with one reservation", async () => {
    vi.stubEnv("SARVAM_API_KEY", undefined);
    fetchMock.mockResolvedValueOnce(unavailable(429)).mockResolvedValueOnce(Response.json({ transcript: "Kal" }));
    const reserve = vi.fn();
    const record = vi.fn();
    const client = createSpeechClient({ lang: "hinglish", reserve, record });
    const result = client.transcribe(audio);
    await vi.advanceTimersByTimeAsync(1100);
    await expect(result).resolves.toMatchObject({ text: "Kal", lang: "hinglish" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1]?.body).toBe(fetchMock.mock.calls[0][1]?.body);
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(record.mock.calls).toEqual([["gnani"]]);
  });

  it("does not start the Gnani retry if the wait would exceed the deadline", async () => {
    fetchMock.mockImplementationOnce(pending).mockImplementationOnce(() => new Promise(resolve => {
      setTimeout(() => resolve(unavailable(429)), 11_000);
    }));
    const failure = expect(synthesize("Test", "en")).rejects.toBeInstanceOf(VoiceUnavailableError);
    await vi.advanceTimersByTimeAsync(20_000);
    await failure;
    expect(paths()).toEqual([sarvam, gnani]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["reserve", "record"] as const)("bounds a stalled %s callback without sending extra requests", async step => {
    fetchMock.mockResolvedValueOnce(Response.json({ audios: ["YQ=="] }));
    const slow = vi.fn(() => new Promise<void>(resolve => setTimeout(resolve, 25_000)));
    const client = createSpeechClient({ [step]: slow });
    const failure = expect(client.synthesize("Test", "en")).rejects.toBeInstanceOf(VoiceUnavailableError);
    await vi.advanceTimersByTimeAsync(20_000);
    await failure;
    await vi.advanceTimersByTimeAsync(5000);
    expect(slow).toHaveBeenCalledTimes(1);
    expect(paths()).toEqual(step === "reserve" ? [] : [sarvam]);
    expect(console.warn).not.toHaveBeenCalled();
  });
});

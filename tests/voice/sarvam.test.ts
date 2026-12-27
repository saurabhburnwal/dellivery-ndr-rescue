import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fromLanguageCode } from "@/lib/voice/languages";
import { synthesize, transcribe, VoiceUnavailableError } from "@/lib/voice/sarvam";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv("SARVAM_API_KEY", "test-key");
  vi.stubEnv("GNANI_API_KEY", undefined);
  vi.stubGlobal("fetch", fetchMock.mockReset());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("language detection", () => {
  it.each([
    ["en-IN", "Tomorrow", "en"],
    ["hi-IN", "Kal shaam ko", "hinglish"],
    ["hi-IN", "कल", "hi"],
    ["hi-IN", "कल delivery", "hi"],
    ["hi-IN", "560001", "hi"],
    ["ta-IN", "நாளை", "ta"],
    ["kn-IN", "ನಾಳೆ", "kn"],
    ["unknown", "OK", "en"],
    [null, "", "en"],
  ] as const)("maps %s with %s to %s", (code, text, expected) => {
    expect(fromLanguageCode(code, text)).toBe(expected);
  });
});

describe("Saaras", () => {
  it("sends multipart audio with auto-detection and preserves the raw result", async () => {
    const raw = { transcript: "Kal shaam", language_code: "hi-IN", request_id: "example" };
    fetchMock.mockResolvedValue(Response.json(raw));
    const clip = new Blob(["bytes"], { type: "audio/webm;codecs=opus" });
    expect(await transcribe(clip)).toEqual({ text: "Kal shaam", lang: "hinglish", raw });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.sarvam.ai/speech-to-text");
    expect(init?.method).toBe("POST");
    const headers = new Headers(init?.headers);
    expect(headers.get("api-subscription-key")).toBe("test-key");
    expect(headers.has("content-type")).toBe(false);
    const form = init?.body as FormData;
    expect(form.get("model")).toBe("saaras:v4");
    expect(form.get("mode")).toBe("transcribe");
    expect(form.has("language_code")).toBe(false);
    const file = form.get("file") as File;
    expect(file.name).toBe("audio.webm");
    expect(await file.text()).toBe("bytes");
  });

  it("sends buffers as a file and requests Roman transliteration for a Hinglish hint", async () => {
    fetchMock.mockResolvedValue(Response.json({ transcript: "Haan", language_code: "hi-IN" }));
    await transcribe(Buffer.from("speech"), { lang: "hinglish" });
    const form = fetchMock.mock.calls[0][1]?.body as FormData;
    expect(form.get("language_code")).toBe("hi-IN");
    expect(form.get("mode")).toBe("translit");
    expect(await (form.get("file") as File).text()).toBe("speech");
  });
});

describe("Bulbul", () => {
  it.each([
    ["en", "en-IN", "simran_en_customer", "Tomorrow"],
    ["hinglish", "hi-IN", "simran_enhi_customer", "Kal delivery hai"],
    ["hi", "hi-IN", "aparna_hi_customer", "नमस्ते"],
    ["ta", "ta-IN", "nila_ta_customer", "வணக்கம்"],
    ["kn", "kn-IN", "sahana_kn_customer", "ನಮಸ್ಕಾರ"],
  ] as const)("sends %s text unchanged and decodes WAV audio", async (lang, code, speaker, text) => {
    const audio = Buffer.from([0, 1, 254, 255]);
    fetchMock.mockResolvedValue(Response.json({ audios: [audio.toString("base64")] }));
    expect(await synthesize(text, lang)).toEqual({ audio, mime: "audio/wav" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.sarvam.ai/text-to-speech");
    expect(init?.method).toBe("POST");
    const headers = new Headers(init?.headers);
    expect(headers.get("api-subscription-key")).toBe("test-key");
    expect(headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      text, language_code: code, speaker, model: "bulbul:v4-flash",
    });
  });
});

describe("Sarvam errors and timeouts", () => {
  it("fails locally when the key is missing", async () => {
    vi.stubEnv("SARVAM_API_KEY", undefined);
    await expect(synthesize("Hello", "en")).rejects.toBeInstanceOf(VoiceUnavailableError);
    await expect(transcribe(Buffer.from("clip"))).rejects.toBeInstanceOf(VoiceUnavailableError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([401, 402, 403, 429])("signals browser fallback on HTTP %i without retry", async (status) => {
    fetchMock.mockResolvedValue(new Response(null, { status }));
    await expect(synthesize("Hello", "en")).rejects.toMatchObject({
      name: "VoiceUnavailableError", status,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a 5xx once with the same multipart data and a fresh 8s timeout without a backup", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementationOnce(() => new Promise(resolve => {
        setTimeout(() => resolve(new Response(null, { status: 503 })), 7500);
      })).mockImplementationOnce(() => new Promise(() => {}));
      const failure = expect(transcribe(Buffer.from("test"), { lang: "kn" })).rejects.toBeInstanceOf(VoiceUnavailableError);
      await vi.advanceTimersByTimeAsync(15_499);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const [first, second] = fetchMock.mock.calls.map(([, init]) => init);
      expect((first?.body as FormData).get("language_code")).toBe("kn-IN");
      expect(second?.body).toBe(first?.body);
      expect(second?.signal).not.toBe(first?.signal);
      expect(second?.signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await failure;
      expect(second?.signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([[500, 2], [400, 1]])("limits HTTP %i to %i attempts", async (status, attempts) => {
    fetchMock.mockImplementation(async () => new Response(null, { status }));
    await expect(synthesize("Hello", "en")).rejects.toThrow(`HTTP ${status}`);
    expect(fetchMock).toHaveBeenCalledTimes(attempts);
  });

  it("rejects a success response with no audio", async () => {
    fetchMock.mockResolvedValue(Response.json({ audios: [] }));
    await expect(synthesize("Hello", "en")).rejects.toThrow();
  });
});

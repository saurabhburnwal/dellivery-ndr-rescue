import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { synthesize, transcribe } from "@/lib/voice/gnani";
import { VoiceUnavailableError } from "@/lib/voice/speech";

const fetchMock = vi.fn<typeof fetch>();
const wav = Buffer.from("RIFF\x06\x00\x00\x00WAVE\x00\xff", "latin1");
const languages = [
  ["en", "en-IN", "Tomorrow"],
  ["hi", "hi-IN", "कल सुबह"],
  ["hinglish", "hi-IN", "Kal morning"],
  ["ta", "ta-IN", "நாளை"],
  ["kn", "kn-IN", "ನಾಳೆ"],
] as const;

beforeEach(() => {
  vi.stubEnv("GNANI_API_KEY", " gnani-test ");
  vi.stubGlobal("fetch", fetchMock.mockReset());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Prisma v3.0", () => {
  it.each(languages)("sends %s as a multipart language hint and preserves the transcript", async (lang, code, text) => {
    // Transliteration deliberately omits detected_language_code.
    const raw = lang === "hinglish" ? { transcript: text } : { transcript: text, detected_language_code: code };
    fetchMock.mockResolvedValue(Response.json(raw));
    expect(await transcribe(wav, { lang })).toEqual({ text, lang, raw });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.vachana.ai/stt/v3");
    expect(init?.method).toBe("POST");
    const headers = new Headers(init?.headers);
    expect(headers.get("X-API-Key-ID")).toBe("gnani-test");
    expect(headers.has("content-type")).toBe(false);
    const form = init?.body as FormData;
    expect(form.get("model")).toBe("prisma-v3.0");
    expect(form.get("language_code")).toBe(code);
    expect(form.get("format")).toBe(lang === "hinglish" ? "transliterate" : null);
    const file = form.get("audio_file") as File;
    expect(file.name).toBe("audio.wav");
    expect(Buffer.from(await file.arrayBuffer())).toEqual(wav);
  });

  it.each([
    ["audio/x-wav", "wav"], ["audio/mpeg", "mp3"], ["audio/ogg;codecs=opus", "ogg"],
    ["audio/flac", "flac"], ["audio/aac", "aac"], ["audio/x-m4a", "m4a"],
  ])("uses the REST extension for %s and detects the language without a hint", async (type, ext) => {
    fetchMock.mockResolvedValue(Response.json({ transcript: "நாளை", detected_language_code: "ta-IN" }));
    const result = await transcribe(new Blob(["audio"], { type }));
    expect(result.lang).toBe("ta");
    const form = fetchMock.mock.calls[0][1]?.body as FormData;
    expect(form.get("language_code")).toBe("indic-auto");
    expect((form.get("audio_file") as File).name).toBe(`audio.${ext}`);
  });

  it("rejects WebM and unknown formats locally, including mislabelled and untyped clips", async () => {
    for (const clip of [
      new Blob(["clip"], { type: "audio/webm;codecs=opus" }),
      new Blob(["....ftypisom"], { type: "audio/mp4" }),
      new Blob(["clip"], { type: "audio/opus" }),
      new Blob([Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3)], { type: "audio/wav" }),
      Buffer.from("unknown"),
    ]) {
      await expect(transcribe(clip)).rejects.toBeInstanceOf(VoiceUnavailableError);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("identifies M4A audio by its file signature when labelled audio/mp4", async () => {
    fetchMock.mockResolvedValue(Response.json({ transcript: "Tomorrow", detected_language_code: "en-IN" }));
    await transcribe(new Blob(["....ftypM4A "], { type: "audio/mp4" }));
    const form = fetchMock.mock.calls[0][1]?.body as FormData;
    expect((form.get("audio_file") as File).name).toBe("audio.m4a");
  });

  it("keeps a Hinglish hint for digits and refuses a native-script transliteration", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ transcript: "560001", detected_language_code: "hi-IN" }))
      .mockResolvedValueOnce(Response.json({ transcript: "कल", detected_language_code: "hi-IN" }));
    await expect(transcribe(wav, { lang: "hinglish" })).resolves.toMatchObject({ lang: "hinglish" });
    await expect(transcribe(wav, { lang: "hinglish" })).rejects.toBeInstanceOf(VoiceUnavailableError);
  });
});

describe("Timbre v3.0", () => {
  it.each(languages)("sends %s unchanged and reads binary WAV", async (lang, language, text) => {
    fetchMock.mockResolvedValue(new Response(wav, { headers: { "Content-Type": "audio/wav" } }));
    expect(await synthesize(text, lang)).toEqual({ audio: wav, mime: "audio/wav" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.vachana.ai/api/v1/tts/inference");
    expect(init?.method).toBe("POST");
    const headers = new Headers(init?.headers);
    expect(headers.get("X-API-Key-ID")).toBe("gnani-test");
    expect(headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init?.body))).toEqual({
      text, language, voice: "Sunaina", model: "timbre-v3.0",
      audio_config: { sample_rate: 16000, container: "wav" },
    });
  });

  it("rejects empty or non-WAV bodies even on HTTP 200", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null)).mockResolvedValueOnce(Response.json({ success: false }));
    for (let i = 0; i < 2; i++) await expect(synthesize("Hello", "en")).rejects.toBeInstanceOf(VoiceUnavailableError);
  });
});

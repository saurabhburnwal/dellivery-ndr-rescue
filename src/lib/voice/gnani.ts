import { z } from "zod";
import type { Lang } from "@/lib/agent/types";
import { fromLanguageCode, languageCodes } from "./languages";
import { postSpeech, speechModels, type SpeechClient, type SpeechRequest, VoiceUnavailableError } from "./provider";

export { VoiceUnavailableError };

const transcriptSchema = z.object({
  success: z.literal(true).optional(),
  transcript: z.string(),
  detected_language_code: z.string().nullish(),
});

// REST infers the decoder from the extension. Never reuse the browser's
// filename (even a WebM recording can be named "reply.wav").
async function audioExtension(file: Blob) {
  const type = file.type.split(";")[0].trim();
  const header = Buffer.from(await file.slice(0, 12).arrayBuffer());
  if (header.toString("hex", 0, 4) === "1a45dfa3") throw new VoiceUnavailableError();
  // M4A files can be labelled audio/mp4. Do not accept arbitrary MP4 files.
  if (type === "audio/mp4" && header.toString("latin1", 4) === "ftypM4A ") return "m4a";
  if (type.startsWith("audio/")) {
    const format = type.slice(6).replace(/^x-/, "");
    if (format === "mpeg") return "mp3";
    if (format === "wave") return "wav";
    if (["wav", "mp3", "ogg", "flac", "aac", "m4a"].includes(format)) return format;
  }
  // A Buffer has no MIME type. Only send it if we can identify its format.
  if (!type || type === "application/octet-stream") {
    const tag = header.toString("latin1");
    if (tag.startsWith("RIFF") && tag.slice(8) === "WAVE") return "wav";
    if (tag.startsWith("OggS")) return "ogg";
    if (tag.startsWith("fLaC")) return "flac";
    if (tag.slice(4) === "ftypM4A ") return "m4a";
    if (tag.startsWith("ID3") || (header[0] === 0xff && (header[1] & 0xe6) === 0xe2)) return "mp3";
    if (header[0] === 0xff && (header[1] & 0xf6) === 0xf0) return "aac";
  }
  throw new VoiceUnavailableError();
}

export function createGnaniClient(request: SpeechRequest = {}): SpeechClient {
  async function transcribe(audio: Blob | Buffer, opts: { lang?: Lang } = {}) {
    const file = Buffer.isBuffer(audio) ? new Blob([new Uint8Array(audio)]) : audio;
    const form = new FormData();
    form.set("audio_file", file, `audio.${await audioExtension(file)}`);
    form.set("model", speechModels.gnani.stt);
    form.set("language_code", opts.lang ? languageCodes[opts.lang] : "indic-auto");
    if (opts.lang === "hinglish") form.set("format", "transliterate");

    return postSpeech("gnani", "/stt/v3", form, async response => {
      const raw: unknown = await response.json();
      const { transcript: text, detected_language_code } = transcriptSchema.parse(raw);
      return { text, lang: fromLanguageCode(detected_language_code, text, opts.lang), raw };
    }, request);
  }

  async function synthesize(text: string, lang: Lang) {
    const body = JSON.stringify({
      text,
      // Timbre v3 recommends Sunaina for IVR and all four of our locales.
      voice: "Sunaina",
      model: speechModels.gnani.tts,
      language: languageCodes[lang],
      audio_config: { sample_rate: 16000, container: "wav" },
    });
    return postSpeech("gnani", "/api/v1/tts/inference", body, async response => {
      const audio = Buffer.from(await response.arrayBuffer());
      if (audio.toString("latin1", 0, 4) !== "RIFF" || audio.toString("latin1", 8, 12) !== "WAVE") {
        throw new VoiceUnavailableError();
      }
      return { audio, mime: "audio/wav" };
    }, request);
  }

  return { transcribe, synthesize };
}

export const { transcribe, synthesize } = createGnaniClient();

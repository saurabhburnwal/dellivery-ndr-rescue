import { z } from "zod";
import type { Lang } from "@/lib/agent/types";
import { fromLanguageCode, languageCodes } from "./languages";
import { postSpeech, speechModels, type SpeechClient, type SpeechRequest, VoiceUnavailableError } from "./provider";

export { VoiceUnavailableError };

const speakers: Record<Lang, string> = {
  en: "simran_en_customer",
  hinglish: "simran_enhi_customer",
  hi: "aparna_hi_customer",
  ta: "nila_ta_customer",
  kn: "sahana_kn_customer",
};

const transcriptSchema = z.object({
  transcript: z.string(),
  language_code: z.string().nullable(),
});
const speechSchema = z.object({ audios: z.array(z.base64().min(1)).min(1) });

export function createSarvamClient(request: SpeechRequest = {}): SpeechClient {
  async function transcribe(audio: Blob | Buffer, opts: { lang?: Lang } = {}) {
    const file = Buffer.isBuffer(audio) ? new Blob([new Uint8Array(audio)]) : audio;
    const format = file.type.split(";")[0].split("/")[1]?.replace(/^x-/, "");
    const extension = format === "mpeg" ? "mp3" : format || "wav";
    const form = new FormData();
    form.set("file", file, `audio.${extension}`);
    form.set("model", speechModels.sarvam.stt);
    form.set("mode", opts.lang === "hinglish" ? "translit" : "transcribe");
    if (opts.lang) form.set("language_code", languageCodes[opts.lang]);

    return postSpeech("sarvam", "/speech-to-text", form, async response => {
      const raw: unknown = await response.json();
      const { transcript: text, language_code } = transcriptSchema.parse(raw);
      const lang = fromLanguageCode(language_code, text, opts.lang);
      return { text, lang, raw };
    }, request);
  }

  async function synthesize(text: string, lang: Lang) {
    const body = JSON.stringify({
      text,
      language_code: languageCodes[lang],
      model: speechModels.sarvam.tts,
      speaker: speakers[lang],
      speech_sample_rate: 16000,
      enable_preprocessing: true,
    });
    return postSpeech("sarvam", "/text-to-speech", body, async response => {
      const { audios } = speechSchema.parse(await response.json());
      const audio = Buffer.concat(audios.map((chunk) => Buffer.from(chunk, "base64")));
      return { audio, mime: "audio/wav" };
    }, request);
  }

  return { transcribe, synthesize };
}

export const { transcribe, synthesize } = createSarvamClient();

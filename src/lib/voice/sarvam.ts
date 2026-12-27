import { z } from "zod";
import type { Lang } from "@/lib/agent/types";
import { fromSarvamLanguage, languageCodes } from "./languages";

const speakers: Record<Lang, string> = {
  en: "simran_en_customer",
  hinglish: "simran_enhi_customer",
  hi: "aparna_hi_customer",
  ta: "nila_ta_customer",
  kn: "sahana_kn_customer",
};

export class VoiceUnavailableError extends Error {
  constructor(readonly status?: number) {
    super(status ? `Sarvam unavailable (HTTP ${status})` : "Sarvam unavailable");
    this.name = "VoiceUnavailableError";
  }
}

async function post(
  endpoint: "speech-to-text" | "text-to-speech",
  body: FormData | string,
  beforeAttempt?: () => void | Promise<void>,
): Promise<unknown> {
  const key = process.env.SARVAM_API_KEY?.trim();
  if (!key) throw new VoiceUnavailableError();

  const headers: Record<string, string> = { "api-subscription-key": key };
  // fetch must generate the multipart boundary for FormData.
  if (typeof body === "string") headers["Content-Type"] = "application/json";

  for (let attempt = 0; ; attempt++) {
    await beforeAttempt?.();
    let response: Response;
    try {
      response = await fetch(`https://api.sarvam.ai/${endpoint}`, {
        method: "POST",
        headers,
        body,
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      if (response.ok) return await response.json();
      await response.body?.cancel();
    } catch (error) {
      if (error instanceof SyntaxError) throw error;
      // Includes a timeout or connection loss while reading the response body.
      throw new VoiceUnavailableError();
    }
    if (attempt === 0 && response.status >= 500) continue;
    if (response.status >= 500 || [401, 402, 403, 429].includes(response.status)) {
      throw new VoiceUnavailableError(response.status);
    }
    throw new Error(`Sarvam ${endpoint} failed (HTTP ${response.status})`);
  }
}

const transcriptSchema = z.object({
  transcript: z.string(),
  language_code: z.string().nullable(),
});
const speechSchema = z.object({ audios: z.array(z.base64().min(1)).min(1) });

/** Routes supply a reservation callback so even a retry must fit the budget. */
export function createSarvamClient(beforeAttempt?: () => void | Promise<void>) {
  async function transcribe(
    audio: Blob | Buffer,
    opts: { lang?: Lang } = {},
  ): Promise<{ text: string; lang: Lang; raw: unknown }> {
    const file = Buffer.isBuffer(audio) ? new Blob([new Uint8Array(audio)]) : audio;
    const format = file.type.split(";")[0].split("/")[1]?.replace(/^x-/, "");
    const extension = format === "mpeg" ? "mp3" : format || "wav";
    const form = new FormData();
    form.set("file", file, `audio.${extension}`);
    form.set("model", "saaras:v4");
    form.set("mode", opts.lang === "hinglish" ? "translit" : "transcribe");
    if (opts.lang) form.set("language_code", languageCodes[opts.lang]);

    const raw = await post("speech-to-text", form, beforeAttempt);
    const { transcript: text, language_code } = transcriptSchema.parse(raw);
    return { text, lang: fromSarvamLanguage(language_code, text), raw };
  }

  async function synthesize(
    text: string,
    lang: Lang,
  ): Promise<{ audio: Buffer; mime: string }> {
    const body = JSON.stringify({
      text,
      language_code: languageCodes[lang],
      model: "bulbul:v4-flash",
      speaker: speakers[lang],
      speech_sample_rate: 16000,
      enable_preprocessing: true,
    });
    const raw = await post("text-to-speech", body, beforeAttempt);
    const { audios } = speechSchema.parse(raw);
    const audio = Buffer.concat(audios.map((chunk) => Buffer.from(chunk, "base64")));
    return { audio, mime: "audio/wav" };
  }

  return { transcribe, synthesize };
}

export const { transcribe, synthesize } = createSarvamClient();

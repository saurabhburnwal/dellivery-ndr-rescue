import type { Lang } from "@/lib/agent/types";
import { speechKeys } from "../env";

export const speechModels = {
  sarvam: { stt: "saaras:v4", tts: "bulbul:v4-flash" },
  gnani: { stt: "prisma-v3.0", tts: "timbre-v3.0" },
} as const;

export type SpeechProvider = keyof typeof speechModels;
export const requestTimeoutMs = 20_000;

export interface SpeechClient {
  transcribe(audio: Blob | Buffer, opts?: { lang?: Lang }): Promise<{ text: string; lang: Lang; raw: unknown }>;
  synthesize(text: string, lang: Lang): Promise<{ audio: Buffer; mime: string }>;
}

export class VoiceUnavailableError extends Error {
  constructor(readonly status?: number) {
    super(status ? `Speech unavailable (HTTP ${status})` : "Speech unavailable");
    this.name = "VoiceUnavailableError";
  }
}

export interface SpeechRequest {
  deadline?: number;
  beforeSend?: () => Promise<void>;
}

const endpoints = {
  sarvam: { base: "https://api.sarvam.ai", header: "api-subscription-key" },
  gnani: { base: "https://api.vachana.ai", header: "X-API-Key-ID" },
};

// Use the same absolute deadline for admission, retries, body reads and billing.
// Racing also bounds work that doesn't honour AbortSignal.
export async function beforeDeadline<T>(deadline: number, run: (signal: AbortSignal) => Promise<T>) {
  const ms = deadline - Date.now();
  if (ms <= 0) throw new VoiceUnavailableError();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new VoiceUnavailableError());
      controller.abort();
    }, ms);
  });

  try {
    return await Promise.race([run(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function postSpeech<T>(
  provider: SpeechProvider, path: string, body: FormData | string,
  read: (res: Response) => Promise<T>, request: SpeechRequest,
) {
  const keys = speechKeys();
  const key = keys?.[provider];
  if (!key) throw new VoiceUnavailableError();
  const { base, header } = endpoints[provider];
  const headers: Record<string, string> = { [header]: key };
  if (typeof body === "string") headers["Content-Type"] = "application/json";
  const deadline = request.deadline ?? Date.now() + requestTimeoutMs;
  await request.beforeSend?.();

  for (let i = 0; ; i++) {
    const until = provider === "sarvam" ? Math.min(Date.now() + 8000, deadline) : deadline;
    try {
      return await beforeDeadline(until, async signal => {
        const res = await fetch(base + path, { method: "POST", headers, body, cache: "no-store", signal });
        if (res.ok) return read(res);
        void res.body?.cancel().catch(() => {});
        throw new VoiceUnavailableError(res.status);
      });
    } catch (error) {
      // Never include the response body, credentials or network error in a failure.
      if (!(error instanceof VoiceUnavailableError)) throw new VoiceUnavailableError();
      const status = error.status;
      if (!status) throw error;
      if (provider === "sarvam") {
        // Preserve the original single 5xx retry when there is no backup.
        if (i === 0 && status >= 500 && !keys?.gnani) continue;
        if (status < 500 && ![401, 402, 403, 429].includes(status)) {
          throw new Error(`Sarvam request failed (HTTP ${status})`);
        }
      } else if (i === 0 && status === 429 && deadline - Date.now() > 1100) {
        await new Promise(resolve => setTimeout(resolve, 1100));
        continue;
      }
      throw error;
    }
  }
}

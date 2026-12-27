import type { Lang } from "@/lib/agent/types";
import { speechKeys } from "../env";
import { createGnaniClient } from "./gnani";
import { beforeDeadline, requestTimeoutMs, type SpeechClient, type SpeechProvider, VoiceUnavailableError } from "./provider";
import { createSarvamClient } from "./sarvam";

export { VoiceUnavailableError };

const clients = { sarvam: createSarvamClient, gnani: createGnaniClient };
interface Options {
  lang?: Lang;
  deadline?: number;
  reserve?: () => Promise<void>;
  record?: (provider: SpeechProvider) => Promise<void>;
}

// Shared across STT and TTS in this process, never persisted.
let skipSarvamUntil = 0;

function noteFailure(status?: number) {
  if (status === 429) skipSarvamUntil = Math.max(skipSarvamUntil, Date.now() + 30_000);
  if (status === 401 || status === 402 || status === 403) {
    skipSarvamUntil = Math.max(skipSarvamUntil, Date.now() + 600_000);
  }
}

export function createSpeechClient({ lang, deadline, reserve, record }: Options = {}): SpeechClient {
  async function run<T extends { text: string } | { audio: Buffer }>(send: (client: SpeechClient) => Promise<T>) {
    const until = deadline ?? Date.now() + requestTimeoutMs;
    const keys = speechKeys();
    if (!keys) throw new VoiceUnavailableError();

    // Unsupported clips never reach this hook. Log only an actual switch,
    // and reserve once across all attempts for the request.
    let failover: string | undefined;
    let reserved = false;
    async function beforeSend() {
      if (failover) console.warn(failover);
      if (reserved || !reserve) return;
      await beforeDeadline(until, reserve);
      reserved = true;
    }

    for (const provider of ["sarvam", "gnani"] as const) {
      if (!keys[provider] || (provider === "sarvam" && Date.now() < skipSarvamUntil)) continue;
      let result: T;
      try {
        result = await send(clients[provider]({ deadline: until, beforeSend }));
      } catch (error) {
        if (provider !== "sarvam" || !(error instanceof VoiceUnavailableError)) throw error;
        noteFailure(error.status);
        if (!keys.gnani || Date.now() >= until) throw error;
        failover = `sarvam${error.status ? ` HTTP ${error.status}` : ""} -> gnani`;
        continue;
      }
      // A ledger failure must never cause a second synthesis or transcription.
      const hasOutput = "text" in result ? result.text.trim().length > 0 : result.audio.length > 0;
      if (record && hasOutput) await beforeDeadline(until, () => record(provider));
      return result;
    }
    throw new VoiceUnavailableError();
  }

  return {
    transcribe: (audio, opts) => run(client => client.transcribe(audio, { lang: opts?.lang ?? lang })),
    synthesize: (text, language) => run(client => client.synthesize(text, language)),
  };
}

export const { transcribe, synthesize } = createSpeechClient();

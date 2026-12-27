import { and, eq, inArray, or, sql } from "drizzle-orm";
import { getDb } from "../db";
import { conversations as c, llmUsage } from "../db/schema";
import { speechModels, type SpeechProvider } from "./provider";

type Kind = "tts" | "stt";
const prices = {
  sarvam: {
    stt: (seconds: number) => seconds * 0.49 / 60,
    tts: (characters: number) => characters * 2 / 1000,
  },
  gnani: {
    stt: (seconds: number) => seconds * 20 / 3600,
    tts: (characters: number) => characters * 18 / 10_000,
  },
};

// The final spoken reply may be fetched after the turn closed the conversation.
function eligible(id: string) {
  return and(eq(c.id, id), or(
    inArray(c.status, ["active", "awaiting_confirmation"]),
    sql`coalesce(${c.finishedAt}, ${c.resolvedAt}, ${c.createdAt}) >= now() - interval '10 minutes'`,
  ));
}

export async function voiceConversation(conversationId: string) {
  const [row] = await getDb().select({ lang: c.lang }).from(c).where(eligible(conversationId));
  return row;
}

// One conditional update covers the request, including retries and failover.
export async function checkBudget(id: string, kind: Kind, amount: number): Promise<boolean> {
  if (!Number.isFinite(amount) || amount <= 0 || !id.trim()) return false;
  if (kind === "tts" && (!Number.isInteger(amount) || amount > 2000)) return false;
  const [row] = await getDb().update(c).set(kind === "tts" ? {
    ttsCalls: sql`${c.ttsCalls} + 1`, ttsCharacters: sql`${c.ttsCharacters} + ${amount}`,
  } : { sttSeconds: sql`${c.sttSeconds} + ${amount}` }).where(and(eligible(id), kind === "tts"
    ? sql`${c.ttsCalls} < 12 and ${c.ttsCharacters} + ${amount} <= 2000`
    : sql`${c.sttSeconds} + ${amount} <= 180`,
  )).returning({ id: c.id });
  return !!row;
}

export async function recordSpeechCost(conversationId: string, kind: Kind, amount: number, provider: SpeechProvider) {
  const cost = prices[provider][kind](amount);
  await getDb().insert(llmUsage).values({
    conversationId, provider, model: speechModels[provider][kind],
    inputTokens: 0, outputTokens: 0, costInr: String(cost),
  });
}

export const maxClipSeconds = 30;
export const maxAudioBytes = 1_500_000;

export async function sttSeconds(audio: Blob): Promise<number> {
  const header = Buffer.from(await audio.slice(0, 44).arrayBuffer());
  // Browser MediaRecorder may supply a compressed clip. Charge the maximum
  // accepted duration unless the file is a validated PCM WAV.
  const riff = header.toString("latin1", 0, 4) === "RIFF";
  if (!riff && !/wav|wave/i.test(audio.type)) return maxClipSeconds;
  const bytes = audio.size - 44;
  if (!riff || bytes <= 0 || header.readUInt32LE(4) !== audio.size - 8 ||
    header.toString("latin1", 8, 16) !== "WAVEfmt " || header.readUInt32LE(16) !== 16 ||
    header.readUInt16LE(20) !== 1 || header.toString("latin1", 36, 40) !== "data" ||
    header.readUInt32LE(40) !== bytes) return 0;

  const channels = header.readUInt16LE(22);
  const rate = header.readUInt32LE(24);
  const frameSize = channels * 2;
  if (![1, 2].includes(channels) || rate < 8000 || rate > 48000 ||
    header.readUInt16LE(34) !== 16 || header.readUInt16LE(32) !== frameSize ||
    header.readUInt32LE(28) !== rate * frameSize || bytes % frameSize !== 0) return 0;
  return bytes / (rate * frameSize);
}

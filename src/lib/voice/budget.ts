export type VoiceUsage = {
  ttsCalls: number;
  ttsCharacters: number;
  sttSeconds: number;
};

type Kind = "tts" | "stt";
const emptyUsage: VoiceUsage = { ttsCalls: 0, ttsCharacters: 0, sttSeconds: 0 };
const conversations = new Map<string, VoiceUsage>();

/** Amount is characters for one synthesis, or seconds for one transcription. */
export function nextUsage(used: VoiceUsage, kind: Kind, amount: number): VoiceUsage | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (kind === "tts") {
    const ttsCharacters = used.ttsCharacters + amount;
    if (!Number.isInteger(amount) || used.ttsCalls >= 12 || ttsCharacters > 2000) return null;
    return { ...used, ttsCalls: used.ttsCalls + 1, ttsCharacters };
  }
  const sttSeconds = used.sttSeconds + amount;
  return sttSeconds <= 180 ? { ...used, sttSeconds } : null;
}

/** Check and reserve synchronously, before yielding to another request. */
export function checkBudget(conversationId: string, kind: Kind, amount: number): boolean {
  if (!conversationId.trim()) return false;
  const next = nextUsage(conversations.get(conversationId) ?? emptyUsage, kind, amount);
  if (!next) return false;
  conversations.set(conversationId, next);
  return true;
}

// Saaras REST accepts up to 30 seconds. Charge that upper bound when the
// duration can't be inferred from a standard PCM WAV header and the file size.
export const maxClipSeconds = 30;

export async function sttSeconds(audio: Blob): Promise<number> {
  const header = Buffer.from(await audio.slice(0, 44).arrayBuffer());
  if (
    header.length !== 44 ||
    header.toString("latin1", 0, 4) !== "RIFF" ||
    header.readUInt32LE(4) !== audio.size - 8 ||
    header.toString("latin1", 8, 16) !== "WAVEfmt " ||
    header.readUInt32LE(16) !== 16 ||
    header.readUInt16LE(20) !== 1 ||
    header.toString("latin1", 36, 40) !== "data" ||
    header.readUInt32LE(40) !== audio.size - 44
  ) return maxClipSeconds;

  const channels = header.readUInt16LE(22);
  const rate = header.readUInt32LE(24);
  const bytesPerSecond = header.readUInt32LE(28);
  const blockSize = header.readUInt16LE(32);
  const bits = header.readUInt16LE(34);
  if (!bytesPerSecond || blockSize * 8 !== channels * bits || bytesPerSecond !== rate * blockSize) {
    return maxClipSeconds;
  }
  return (audio.size - 44) / bytesPerSecond;
}

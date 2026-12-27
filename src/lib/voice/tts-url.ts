import { createHmac, timingSafeEqual } from "node:crypto";
import type { Lang } from "@/lib/agent/types";

export interface TtsInput {
  text: string;
  lang: Lang;
  conversationId: string;
}

export function signTts({ text, lang, conversationId }: TtsInput): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret?.trim()) throw new Error("SESSION_SECRET is required to sign TTS URLs");
  return createHmac("sha256", secret)
    .update(JSON.stringify(["/api/voice/tts", conversationId, lang, text]))
    .digest("base64url");
}

export function verifyTtsSignature(input: TtsInput, signature: string | null): boolean {
  if (!process.env.SESSION_SECRET?.trim() || !signature || !/^[\w-]{43}$/.test(signature)) {
    return false;
  }
  return timingSafeEqual(Buffer.from(signTts(input)), Buffer.from(signature));
}

export function signedTtsUrl(baseUrl: string, input: TtsInput): string {
  const url = new URL("/api/voice/tts", baseUrl);
  url.search = new URLSearchParams({
    text: input.text,
    lang: input.lang,
    c: input.conversationId,
    sig: signTts(input),
  }).toString();
  return url.href;
}

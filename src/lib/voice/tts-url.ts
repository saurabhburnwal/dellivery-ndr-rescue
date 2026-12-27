import { z } from "zod";
import { decrypt, encrypt } from "../crypto";
import { languageSchema } from "../tms/types";
import { conversationIdSchema } from "./http";

export const ttsInput = z.object({
  text: z.string().regex(/\S/),
  lang: languageSchema,
  conversationId: conversationIdSchema,
});
export type TtsInput = z.infer<typeof ttsInput>;

export function encryptedTtsUrl(baseUrl: string, input: TtsInput): string {
  const url = new URL("/api/voice/tts", baseUrl);
  url.searchParams.set("t", encrypt(JSON.stringify(input), "tts"));
  return url.href;
}

export function readTtsToken(token: string | null): TtsInput | null {
  if (!token) return null;
  try {
    return ttsInput.parse(JSON.parse(decrypt(token, "tts")));
  } catch {
    return null;
  }
}

import {
  createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual,
} from "node:crypto";
import { requireEnv } from "./env";

export function secretMatches(value: string | null, expected: string) {
  // Hash first so both inputs always have the same byte length.
  const digest = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(digest(value ?? ""), digest(expected));
}

export function webhookSignature() {
  return createHmac("sha256", requireEnv("SESSION_SECRET")).update("tms-webhook").digest("hex");
}

type Purpose = "tms-key" | "tts";

function encryptionKey(purpose: Purpose) {
  return Buffer.from(hkdfSync("sha256", requireEnv("SESSION_SECRET"), "", `ndr/${purpose}/v1`, 32));
}

// Keep the original ID for the first attempt. Later failures have their own NDR.
export function conversationIdFor(awb: string, apiKey: string, ndrId?: string) {
  const parts = ["ndr/conversation/v1", awb, apiKey];
  if (ndrId) parts.push(ndrId);
  return createHmac("sha256", requireEnv("SESSION_SECRET"))
    .update(JSON.stringify(parts))
    .digest("base64url");
}

export function encrypt(plaintext: string, purpose: Purpose = "tms-key"): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(purpose), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}

export function decrypt(encoded: string, purpose: Purpose = "tms-key"): string {
  const data = Buffer.from(encoded, "base64url");
  // Buffer accepts multiple spellings of the same bytes. Accept only the one we issued.
  if (data.toString("base64url") !== encoded) throw new Error("Invalid encoding");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(purpose), data.subarray(0, 12), { authTagLength: 16 });
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
}

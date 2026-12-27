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

function encryptionKey() {
  return Buffer.from(hkdfSync("sha256", requireEnv("SESSION_SECRET"), "", "ndr/tms-key/v1", 32));
}

// A stable, opaque primary key allows an atomic insert for each (key, AWB)
// while the encrypted credential uses a fresh nonce every time.
export function conversationIdFor(awb: string, apiKey: string) {
  return createHmac("sha256", requireEnv("SESSION_SECRET"))
    .update(JSON.stringify(["ndr/conversation/v1", awb, apiKey]))
    .digest("base64url");
}

export function encrypt(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}

export function decrypt(encoded: string): string {
  const data = Buffer.from(encoded, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), data.subarray(0, 12), { authTagLength: 16 });
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
}

import twilio from "twilio";
import type { Lang } from "@/lib/agent/types";
import { languageCodes } from "./languages";

// The first webhook plays the opening. Subsequent requests carry a one-based turn.
export function twimlPath(conversationId: string, turn?: number): string {
  const query = new URLSearchParams({ conversationId });
  if (turn !== undefined) query.set("turn", String(turn));
  return `/api/voice/twilio/twiml?${query}`;
}

export async function placeCall({ to, conversationId, baseUrl }: {
  to: string;
  conversationId: string;
  baseUrl: string;
}): Promise<{ sid: string }> {
  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER } = process.env;
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_FROM_NUMBER) {
    throw new Error("Twilio calling is not configured");
  }
  const client = twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN);
  const call = await client.calls.create({
    to,
    from: TWILIO_FROM_NUMBER,
    url: new URL(twimlPath(conversationId), baseUrl).href,
    method: "POST",
  });
  return { sid: call.sid };
}

export function twimlSay(lang: Lang, audioUrl: string, gatherActionUrl: string): string {
  const response = new twilio.twiml.VoiceResponse();
  response.play(audioUrl);
  response.gather({
    input: ["speech"],
    language: languageCodes[lang],
    speechTimeout: "auto",
    action: gatherActionUrl,
    method: "POST",
    actionOnEmptyResult: true,
  });
  return response.toString();
}

export function twimlHangup(audioUrl: string): string {
  const response = new twilio.twiml.VoiceResponse();
  response.play(audioUrl);
  response.hangup();
  return response.toString();
}

/** Pass the exact public URL (including query) and the POST fields separately. */
export function isValidTwilioRequest(
  req: Request,
  url: string,
  params: Record<string, string>,
): boolean {
  const token = process.env.TWILIO_AUTH_TOKEN;
  const signature = req.headers.get("x-twilio-signature");
  if (!token || !signature) return false;
  try {
    return twilio.validateRequest(token, signature, url, params);
  } catch {
    return false;
  }
}

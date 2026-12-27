import twilio from "twilio";
import { getEnv } from "../env";
import type { Lang } from "@/lib/agent/types";
import { languageCodes } from "./languages";

// The first webhook plays the opening. Subsequent requests carry a one-based turn.
export function twimlPath(conversationId: string, turn?: number): string {
  const query = new URLSearchParams({ conversationId });
  if (turn !== undefined) query.set("turn", String(turn));
  return `/api/voice/twilio/${turn === undefined ? "twiml" : "gather"}?${query}`;
}

export function twilioConfigured() {
  const env = getEnv();
  return !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM_NUMBER && env.DEMO_CALL_TO);
}

// No phone number parameter: even a caller with ops access can only dial the demo phone.
export async function placeCall({ conversationId, baseUrl, callId }: {
  conversationId: string;
  baseUrl: string;
  callId: number;
}): Promise<{ sid: string }> {
  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER, DEMO_CALL_TO } = getEnv();
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_FROM_NUMBER || !DEMO_CALL_TO) {
    throw new Error("Twilio and DEMO_CALL_TO must be configured");
  }
  const client = twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN);
  const url = new URL(twimlPath(conversationId), baseUrl);
  url.searchParams.set("callId", String(callId));
  const callback = new URL("/api/voice/twilio/status", baseUrl);
  callback.search = url.search;
  const call = await client.calls.create({
    to: DEMO_CALL_TO,
    from: TWILIO_FROM_NUMBER,
    url: url.href,
    statusCallback: callback.href,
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

export function twimlHangup(audioUrl?: string): string {
  const response = new twilio.twiml.VoiceResponse();
  if (audioUrl) response.play(audioUrl);
  response.hangup();
  return response.toString();
}

export function twimlWait(url: string, seconds: number, audioUrl?: string): string {
  const response = new twilio.twiml.VoiceResponse();
  if (audioUrl) response.play(audioUrl);
  response.pause({ length: seconds });
  response.redirect({ method: "POST" }, url);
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

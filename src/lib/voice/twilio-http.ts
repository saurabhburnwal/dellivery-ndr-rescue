import { and, eq } from "drizzle-orm";
import type { Lang } from "../agent";
import { getDb } from "../db";
import { conversations } from "../db/schema";
import { getEnv } from "../env";
import { handleCustomerMessage } from "../orchestrator";
import { requestDeadline } from "../tms/client";
import { finished, greeting, reserveTwilio, updateTwilio } from "./calls";
import { signedTtsUrl } from "./tts-url";
import { handleGather } from "./twilio-flow";
import { isValidTwilioRequest, placeCall, twilioConfigured, twimlHangup, twimlPath, twimlSay } from "./twilio";

function publicBase(request: Request) {
  return getEnv().PUBLIC_BASE_URL ?? new URL(request.url).origin;
}

export async function dialDemo(request: Request, conversationId: string) {
  if (!twilioConfigured()) {
    return Response.json({ error: "Configure Twilio credentials, TWILIO_FROM_NUMBER and DEMO_CALL_TO before calling." },
      { status: 409 });
  }
  const call = await reserveTwilio(conversationId);
  if (!call) return Response.json({ error: "Conversation unavailable or already in a call." }, { status: 409 });
  let sid;
  try {
    ({ sid } = await placeCall({ conversationId, callId: call.id, baseUrl: publicBase(request) }));
  } catch {
    await updateTwilio(conversationId, "", "failed", call.id);
    return Response.json({ error: "Twilio could not place the demo call." }, { status: 502 });
  }
  await updateTwilio(conversationId, sid, "queued", call.id);
  return { sid };
}

function xml(body: string) {
  return new Response(body, { headers: { "Content-Type": "text/xml", "Cache-Control": "no-store" } });
}

export async function twilioCallback(request: Request, kind: "twiml" | "gather" | "status") {
  const deadline = requestDeadline();
  const url = new URL(request.url);
  const base = publicBase(request);
  // The proxy may have changed the internal host. Twilio signs the public URL
  // (including the original query string) and the decoded form fields.
  const publicUrl = new URL(url.pathname + url.search, base).href;
  const fields = Object.fromEntries(new URLSearchParams(await request.text()));
  if (!isValidTwilioRequest(request, publicUrl, fields)) {
    return Response.json({ error: "Invalid Twilio signature" }, { status: 403 });
  }
  const conversationId = url.searchParams.get("conversationId");
  const callId = url.searchParams.get("callId");
  if (!conversationId || !fields.CallSid) return new Response(null, { status: 400 });
  const row = await updateTwilio(conversationId, fields.CallSid,
    kind === "status" ? fields.CallStatus : "in-progress", callId ? Number(callId) : undefined);
  if (kind === "status") return new Response(null, { status: 204 });
  if (!row || finished(row.status) || row.humanTakeover || row.optedOut) return xml(twimlHangup());

  // Greeting and language lookups can yield after the call was accepted.
  // Check again before instructing Twilio to play any speech.
  const reply = async (body: string) => {
    const [current] = await getDb().select({ id: conversations.id }).from(conversations).where(and(
      eq(conversations.id, conversationId), eq(conversations.humanTakeover, false),
      eq(conversations.takeoverVersion, row.takeoverVersion),
    ));
    return xml(current ? body : twimlHangup());
  };
  const ttsUrl = (text: string, lang: Lang) => signedTtsUrl(base, { conversationId, lang, text });
  if (kind === "twiml") {
    return reply(twimlSay(row.lang, ttsUrl(await greeting(conversationId), row.lang), twimlPath(conversationId, 1)));
  }
  return reply(await handleGather({
    conversationId, SpeechResult: fields.SpeechResult, turn: url.searchParams.get("turn") ?? "1",
  }, {
    handle: (id, text, channel) => handleCustomerMessage({ conversationId: id, text, channel }, deadline),
    async langOf(id) {
      const [current] = await getDb().select({ lang: conversations.lang }).from(conversations)
        .where(eq(conversations.id, id));
      return current.lang;
    },
    ttsUrl,
  }));
}

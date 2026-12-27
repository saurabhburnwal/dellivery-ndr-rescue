import { and, eq } from "drizzle-orm";
import { after } from "next/server";
import type { Lang } from "../agent";
import { getDb } from "../db";
import { conversations } from "../db/schema";
import { getEnv } from "../env";
import { handleCustomerMessage } from "../orchestrator";
import { requestDeadline } from "../tms/client";
import { finished, greeting, reserveTwilio, updateTwilio } from "./calls";
import { encryptedTtsUrl } from "./tts-url";
import { handleGather, validTurn } from "./twilio-flow";
import { storedTurn, turnClientId } from "./twilio-turn";
import {
  isSignedLink, isValidTwilioRequest, placeCall, signedLink, twilioConfigured, twimlHangup, twimlPath, twimlSay,
} from "./twilio";

function publicBase(request: Request) {
  return getEnv().PUBLIC_BASE_URL ?? new URL(request.url).origin;
}

export async function dialDemo(request: Request, conversationId: string) {
  if (!twilioConfigured()) {
    return Response.json({ error: "Phone calls are switched off here. Use the browser call instead." },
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

async function before<T>(work: Promise<T>, until: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined), Math.max(0, until - Date.now()));
    });
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

type Callback = "twiml" | "gather" | "wait" | "status";

export async function twilioCallback(request: Request, kind: Callback) {
  const startedAt = Date.now();
  // Include admission and the last consent check in the webhook budget.
  const respondBy = startedAt + 2_900;
  const deadline = requestDeadline();
  const url = new URL(request.url);
  const base = publicBase(request);
  // The proxy may have changed the internal host. Twilio signs the public URL
  // (including the original query string) and the decoded form fields.
  const publicUrl = new URL(url.pathname + url.search, base).href;
  const body = kind === "gather" || kind === "wait" ? await before(request.text(), respondBy) : await request.text();
  if (body === undefined) return xml(twimlHangup());
  const fields = Object.fromEntries(new URLSearchParams(body));
  if (!isValidTwilioRequest(request, publicUrl, fields) && !isSignedLink(publicUrl)) {
    return Response.json({ error: "Invalid Twilio signature" }, { status: 403 });
  }
  const conversationId = url.searchParams.get("conversationId");
  const callId = url.searchParams.get("callId");
  const sid = fields.CallSid;
  if (!conversationId || !sid) return new Response(null, { status: 400 });
  const ttsUrl = (text: string, lang: Lang) => encryptedTtsUrl(base, { conversationId, lang, text });
  const link = (path: string) => signedLink(path, base);
  const speech = { ttsUrl, link };
  const turn = Number(url.searchParams.get("turn") ?? "1");
  if (kind === "wait") {
    const start = Number(url.searchParams.get("startedAt") ?? NaN);
    const version = Number(url.searchParams.get("version") ?? NaN);
    if (!url.searchParams.has("turn") || !validTurn(turn) || !Number.isSafeInteger(start) || start < 0 ||
        start > startedAt || !Number.isSafeInteger(version) || version < 0) return xml(twimlHangup());
    const result = await before(storedTurn({
      conversationId, sid, turn, startedAt: start, takeoverVersion: version,
    }, "wait", speech), respondBy);
    return xml(result ?? twimlHangup());
  }

  const admission = updateTwilio(conversationId, sid,
    kind === "status" ? fields.CallStatus : "in-progress", callId ? Number(callId) : undefined);
  const row = kind === "gather" ? await before(admission, respondBy) : await admission;
  if (kind === "status") return new Response(null, { status: 204 });
  if (!row || finished(row.status) || row.humanTakeover || row.optedOut) return xml(twimlHangup());

  // Recheck consent with the latest language just before playback. Allow
  // the turn's own closing reply (including its one STOP acknowledgement).
  const langOf = async (id: string, resultStatus?: string) => {
    const [current] = await getDb().select({
      lang: conversations.lang, status: conversations.status, optedOut: conversations.optedOut,
    }).from(conversations).where(and(
      eq(conversations.id, id), eq(conversations.humanTakeover, false), eq(conversations.takeoverVersion, row.takeoverVersion),
    ));
    if (!current || (current.optedOut && resultStatus !== "opted_out") ||
        (finished(current.status) && current.status !== resultStatus)) return null;
    return current.lang;
  };
  if (kind === "twiml") {
    const opening = await greeting(conversationId);
    const lang = await langOf(conversationId);
    return xml(lang ? twimlSay(lang, ttsUrl(opening, lang), link(twimlPath(conversationId, 1))) : twimlHangup());
  }
  const context = { conversationId, sid, turn, startedAt, takeoverVersion: row.takeoverVersion };
  const gather = async () => {
    const prior = await storedTurn(context, "gather", speech);
    if (prior) return xml(prior);
    return xml(await handleGather({ conversationId, SpeechResult: fields.SpeechResult, turn }, {
      handle: (id, text, channel) => handleCustomerMessage({
        conversationId: id, text, channel, clientId: turnClientId(sid, turn),
      }, deadline),
      langOf, ...speech,
    }));
  };

  const work = gather();
  const response = await before(work, respondBy - 500);
  if (response) return response;

  // Keep the original 90s turn alive after sending TwiML. Next logs rejected
  // after tasks, so consume errors here. The inbox can resume queued work.
  after(work.catch(() => undefined));
  const pending = await before(storedTurn(context, "timeout", speech), respondBy);
  return xml(pending ?? twimlHangup());
}

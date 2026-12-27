import { and, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { getDb, type Database } from "../db";
import { finished } from "../db/lifecycle";
import { NotFoundError } from "../db/lease";
import { conversations, messages, voiceCalls, type Conversation } from "../db/schema";
import { getEnv } from "../env";
import { appendTimeline } from "../timeline";

type Call = typeof voiceCalls.$inferSelect;
type BrowserAction = "start" | "accept" | "decline" | "end" | "ring" | "automatic" | "expire" | "heartbeat";
const ringMs = 45_000;
const browserIdleMs = 60_000;
const twilioMaxMs = 10 * 60_000;

export { finished };

export async function greeting(id: string, db = getDb()) {
  const [message] = await db.select({ text: messages.text }).from(messages)
    .where(and(eq(messages.conversationId, id), eq(messages.role, "agent")))
    .orderBy(desc(messages.id)).limit(1);
  return message?.text ?? "";
}

export function incoming(call: Pick<Call, "id" | "status">) {
  return { id: String(call.id), status: call.status === "ringing" ? "ringing" : "active" } as const;
}

async function openCall(id: string, db: Database) {
  const [call] = await db.select().from(voiceCalls).where(and(
    eq(voiceCalls.conversationId, id), isNull(voiceCalls.endedAt),
  )).limit(1);
  return call;
}

// All call transitions lock the conversation first. The lock only spans local
// database work and also serializes two starts when no call row exists yet.
async function lockRow(id: string, tx: Database) {
  const [row] = await tx.select().from(conversations).where(eq(conversations.id, id)).for("update");
  if (!row) throw new NotFoundError("Conversation not found");
  return row;
}

async function begin(
  tx: Database, row: Conversation, kind: Call["kind"], status: "ringing" | "active", now: Date, followUp = false,
) {
  const [call] = await tx.insert(voiceCalls).values({
    conversationId: row.id, kind, status, startedAt: now, followUp,
  }).returning();
  await tx.update(conversations).set({ voiceCallAt: now }).where(eq(conversations.id, row.id));
  await appendTimeline({ conversationId: row.id, awb: row.awb, type: "voice_call_started",
    data: { callId: call.id, kind, status, followUp }, createdAt: now }, tx);
  return call;
}

function stillOpen(call: Call) {
  return and(eq(voiceCalls.id, call.id), eq(voiceCalls.status, call.status), isNull(voiceCalls.endedAt));
}

async function end(tx: Database, row: Conversation, call: Call, status: string, now: Date) {
  const [ended] = await tx.update(voiceCalls).set({ status, endedAt: now })
    .where(stillOpen(call)).returning({ id: voiceCalls.id });
  if (!ended) return row;
  const ref = { conversationId: row.id, awb: row.awb, createdAt: now };
  await appendTimeline({ ...ref, type: "voice_call_ended", data: { callId: call.id, kind: call.kind, status } }, tx);
  if (!call.followUp || row.lastCustomerAt || row.humanTakeover || row.optedOut
    || finished(row.status) || row.channel === "eval") return row;
  const [updated] = await tx.update(conversations).set({
    status: "no_reply", outcome: "no_reply", finishedAt: now,
    agentState: { ...row.agentState, phase: "handed_off", outcome: "no_reply", pending: undefined },
  }).where(eq(conversations.id, row.id)).returning();
  await appendTimeline({ ...ref, type: "handoff", data: { reason: "no_reply" } }, tx);
  return updated;
}

// Caller has already locked and updated the conversation in this transaction.
export async function closeOpenCall(tx: Database, row: Conversation, onlyRingingFollowUp = false) {
  const call = await openCall(row.id, tx);
  if (onlyRingingFollowUp && (!call?.followUp || call.status !== "ringing")) return;
  if (call) await end(tx, row, call, "ended", new Date());
}

export function expired(call: Pick<Call, "startedAt" | "heartbeatAt" | "status" | "kind">, now: Date) {
  if (call.status === "ringing") return +now - +call.startedAt >= ringMs;
  if (call.kind === "twilio") return +now - +call.startedAt >= twilioMaxMs;
  return +now - +(call.heartbeatAt ?? call.startedAt) >= browserIdleMs;
}

// Check expiry under the same conversation lock as admission. A new call
// can start immediately even when the scheduled cleanup hasn't run yet.
async function liveCall(tx: Database, row: Conversation, now: Date) {
  const call = await openCall(row.id, tx);
  if (!call || !expired(call, now)) return { row, call };
  const updated = await end(tx, row, call, call.status === "ringing" ? "missed" : "ended", now);
  return { row: updated, call: undefined };
}

export async function heartbeatBrowser(tx: Database, row: Conversation, now: Date) {
  const { call } = await liveCall(tx, row, now);
  if (call?.kind !== "browser") return null;
  if (call.status === "active" && (!call.heartbeatAt || call.heartbeatAt < now)) {
    await tx.update(voiceCalls).set({ heartbeatAt: now }).where(stillOpen(call));
  }
  return incoming(call);
}

export async function browserCall(id: string, action: BrowserAction, now = new Date()) {
  return getDb().transaction(async tx => {
    const locked = await lockRow(id, tx);
    if (action === "heartbeat") return { incomingCall: await heartbeatBrowser(tx, locked, now) };
    const { row, call } = await liveCall(tx, locked, now);
    if (action === "expire" || (call && call.kind !== "browser")) return { incomingCall: null };
    if (action === "end" || action === "decline") {
      const expected = action === "decline" ? "ringing" : "active";
      if (call && call.status !== expected) return { incomingCall: incoming(call) };
      if (call) await end(tx, row, call, action === "decline" ? "declined" : "ended", now);
      return { incomingCall: null };
    }
    if (finished(row.status) || row.humanTakeover || row.optedOut) return { incomingCall: null };
    if (action === "automatic" && (row.channel === "eval" || row.lastCustomerAt || !row.reminderSentAt
      || row.voiceCallAt || call || !row.firstContactAt
      || +now - +row.firstContactAt < getEnv().VOICE_AFTER_MINUTES * 60_000)) {
      return { incomingCall: null };
    }
    if (!call) {
      if (action === "accept") return { incomingCall: null };
      const followUp = action === "automatic" || (action === "ring" && !!row.reminderSentAt && !row.lastCustomerAt);
      const started = await begin(tx, row, "browser", action === "start" ? "active" : "ringing", now, followUp);
      return { incomingCall: incoming(started) };
    }
    // "start" reserves an outgoing active call. Both that reservation and
    // an incoming ring can be accepted once to obtain the greeting.
    if (action === "accept" && !call.acceptedAt) {
      const [accepted] = await tx.update(voiceCalls).set({ status: "active", heartbeatAt: now, acceptedAt: now })
        .where(and(stillOpen(call), isNull(voiceCalls.acceptedAt))).returning();
      if (!accepted) return { incomingCall: null };
      return { incomingCall: incoming(accepted), greeting: await greeting(id, tx), lang: row.lang };
    }
    return { incomingCall: incoming(call) };
  });
}

export async function runCalls(now: Date, deadline: number) {
  const db = getDb();
  const stale = await db.select({ id: voiceCalls.conversationId }).from(voiceCalls)
    .where(and(isNull(voiceCalls.endedAt), or(
      and(eq(voiceCalls.status, "ringing"), lte(voiceCalls.startedAt, new Date(+now - ringMs))),
      and(eq(voiceCalls.status, "active"), eq(voiceCalls.kind, "browser"),
        lte(sql`coalesce(${voiceCalls.heartbeatAt}, ${voiceCalls.startedAt})`, new Date(+now - browserIdleMs).toISOString())),
      and(eq(voiceCalls.status, "active"), eq(voiceCalls.kind, "twilio"),
        lte(voiceCalls.startedAt, new Date(+now - twilioMaxMs))),
    )));
  for (const { id } of stale) {
    if (Date.now() >= deadline) break;
    await browserCall(id, "expire", now);
  }
  const { REMINDER_AFTER_MINUTES, VOICE_AFTER_MINUTES } = getEnv();
  const rows = await db.select({ id: conversations.id }).from(conversations).where(and(
    inArray(conversations.status, ["active", "awaiting_confirmation"]),
    eq(conversations.humanTakeover, false), eq(conversations.optedOut, false), isNull(conversations.lastCustomerAt),
    isNull(conversations.voiceCallAt), inArray(conversations.channel, ["web", "voice", "twilio"]),
    // A late tick may send the reminder and find the call due at once. The
    // customer still gets the full gap after the reminder to reply.
    lte(conversations.reminderSentAt, new Date(+now - Math.max(1, VOICE_AFTER_MINUTES - REMINDER_AFTER_MINUTES) * 60_000)),
    lte(conversations.firstContactAt, new Date(+now - VOICE_AFTER_MINUTES * 60_000)),
  ));
  const started: string[] = [];
  for (const { id } of rows) {
    if (Date.now() >= deadline) break;
    if ((await browserCall(id, "automatic", now)).incomingCall) started.push(id);
  }
  return started;
}

export async function reserveTwilio(id: string, now = new Date()) {
  return getDb().transaction(async tx => {
    const { row, call } = await liveCall(tx, await lockRow(id, tx), now);
    if (call || finished(row.status) || row.humanTakeover || row.optedOut) return null;
    return begin(tx, row, "twilio", "ringing", now);
  });
}

export async function updateTwilio(id: string, sid: string, status: string, callId?: number) {
  return getDb().transaction(async tx => {
    const { row, call } = await liveCall(tx, await lockRow(id, tx), new Date());
    if (!call || call.kind !== "twilio" || (callId !== undefined && call.id !== callId)
      || (call.twilioSid ? call.twilioSid !== sid : !callId)) return null;
    if (!call.twilioSid && sid) {
      await tx.update(voiceCalls).set({ twilioSid: sid }).where(eq(voiceCalls.id, call.id));
    }
    if (["completed", "busy", "failed", "no-answer", "canceled"].includes(status)) {
      await end(tx, row, call, status === "no-answer" ? "missed" : status, new Date());
    } else if (status === "in-progress" && call.status === "ringing") {
      await tx.update(voiceCalls).set({ status: "active", acceptedAt: new Date() }).where(stillOpen(call));
    }
    return row;
  });
}

import { and, desc, eq, inArray, isNull, lte } from "drizzle-orm";
import { getDb, type Database } from "../db";
import { NotFoundError } from "../db/lease";
import { conversations, messages, voiceCalls, type Conversation, type ConversationStatus } from "../db/schema";
import { getEnv } from "../env";
import { appendTimeline } from "../timeline";

type Call = typeof voiceCalls.$inferSelect;
type BrowserAction = "start" | "accept" | "decline" | "end" | "ring" | "automatic" | "expire";
const ringMs = 45_000;

export function finished(status: ConversationStatus) {
  return status !== "active" && status !== "awaiting_confirmation";
}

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

async function end(tx: Database, row: Conversation, call: Call, status: string, now: Date) {
  await tx.update(voiceCalls).set({ status, endedAt: now }).where(eq(voiceCalls.id, call.id));
  const ref = { conversationId: row.id, awb: row.awb, createdAt: now };
  await appendTimeline({ ...ref, type: "voice_call_ended", data: { callId: call.id, kind: call.kind, status } }, tx);
  if (!call.followUp || row.lastCustomerAt || row.humanTakeover || row.agentState.optedOut
    || finished(row.status) || row.channel === "eval") return;
  await tx.update(conversations).set({
    status: "no_reply", outcome: "no_reply", finishedAt: now,
    agentState: { ...row.agentState, phase: "handed_off", outcome: "no_reply", pending: undefined },
  }).where(eq(conversations.id, row.id));
  await appendTimeline({ ...ref, type: "handoff", data: { reason: "no_reply" } }, tx);
}

// Caller has already locked and updated the conversation in this transaction.
export async function closeOpenCall(tx: Database, row: Conversation, onlyRingingFollowUp = false) {
  const call = await openCall(row.id, tx);
  if (onlyRingingFollowUp && (!call?.followUp || call.status !== "ringing")) return;
  if (call) await end(tx, row, call, "ended", new Date());
}

export function expired(call: Pick<Call, "startedAt" | "status">, now: Date) {
  return call.status === "ringing" && +now - +call.startedAt >= ringMs;
}

export async function browserCall(id: string, action: BrowserAction, now = new Date()) {
  return getDb().transaction(async tx => {
    const row = await lockRow(id, tx);
    let call = await openCall(id, tx);
    if (call && expired(call, now)) {
      await end(tx, row, call, "missed", now);
      return { incomingCall: null };
    }
    if (action === "expire" || (call && call.kind !== "browser")) return { incomingCall: null };
    if (action === "end" || action === "decline") {
      if (call) await end(tx, row, call, action === "decline" ? "declined" : "ended", now);
      return { incomingCall: null };
    }
    if (finished(row.status) || row.humanTakeover || row.agentState.optedOut) return { incomingCall: null };
    if (action === "automatic" && (row.channel === "eval" || row.lastCustomerAt || !row.reminderSentAt
      || row.voiceCallAt || call || !row.firstContactAt
      || +now - +row.firstContactAt < getEnv().VOICE_AFTER_MINUTES * 60_000)) {
      return { incomingCall: null };
    }
    if (!call) {
      if (action === "accept") return { incomingCall: null };
      const followUp = action === "automatic" || (action === "ring" && !!row.reminderSentAt && !row.lastCustomerAt);
      call = await begin(tx, row, "browser", action === "start" ? "active" : "ringing", now, followUp);
    }
    if ((action === "start" || action === "accept") && call.status === "ringing") {
      [call] = await tx.update(voiceCalls).set({ status: "active" })
        .where(eq(voiceCalls.id, call.id)).returning();
    }
    if (action === "accept") {
      return { incomingCall: incoming(call), greeting: await greeting(id, tx), lang: row.lang };
    }
    return { incomingCall: incoming(call) };
  });
}

export async function runCalls(now: Date, deadline: number) {
  const db = getDb();
  const stale = await db.select({ id: voiceCalls.conversationId }).from(voiceCalls)
    .where(and(eq(voiceCalls.status, "ringing"), lte(voiceCalls.startedAt, new Date(+now - ringMs))));
  for (const { id } of stale) {
    if (Date.now() >= deadline) break;
    await browserCall(id, "expire", now);
  }
  const rows = await db.select({ id: conversations.id }).from(conversations).where(and(
    inArray(conversations.status, ["active", "awaiting_confirmation"]),
    eq(conversations.humanTakeover, false), isNull(conversations.lastCustomerAt),
    isNull(conversations.voiceCallAt), inArray(conversations.channel, ["web", "voice", "twilio"]),
    lte(conversations.reminderSentAt, now),
    lte(conversations.firstContactAt, new Date(+now - getEnv().VOICE_AFTER_MINUTES * 60_000)),
  ));
  const started: string[] = [];
  for (const { id } of rows) {
    if (Date.now() >= deadline) break;
    if ((await browserCall(id, "automatic", now)).incomingCall) started.push(id);
  }
  return started;
}

export async function reserveTwilio(id: string) {
  return getDb().transaction(async tx => {
    const row = await lockRow(id, tx);
    if (finished(row.status) || row.humanTakeover || row.agentState.optedOut || await openCall(id, tx)) return null;
    return begin(tx, row, "twilio", "ringing", new Date());
  });
}

export async function updateTwilio(id: string, sid: string, status: string, callId?: number) {
  return getDb().transaction(async tx => {
    const row = await lockRow(id, tx);
    const call = await openCall(id, tx);
    if (!call || call.kind !== "twilio" || (callId !== undefined && call.id !== callId)
      || (call.twilioSid ? call.twilioSid !== sid : !callId)) return null;
    if (expired(call, new Date())) {
      await end(tx, row, call, "missed", new Date());
      return null;
    }
    if (!call.twilioSid && sid) {
      await tx.update(voiceCalls).set({ twilioSid: sid }).where(eq(voiceCalls.id, call.id));
    }
    if (["completed", "busy", "failed", "no-answer", "canceled"].includes(status)) {
      await end(tx, row, call, status === "no-answer" ? "missed" : status, new Date());
    } else if (status === "in-progress" && call.status === "ringing") {
      await tx.update(voiceCalls).set({ status: "active" }).where(eq(voiceCalls.id, call.id));
    }
    return row;
  });
}

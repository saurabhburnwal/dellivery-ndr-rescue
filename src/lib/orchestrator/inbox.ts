import { and, asc, eq, isNotNull, lte, sql } from "drizzle-orm";
import { openingMessage } from "../agent";
import { isExplicitStop } from "../agent/consent";
import { getDb } from "../db";
import { ConversationBusyError, NotFoundError, ownsLease, withLease } from "../db/lease";
import { statusFor } from "../db/lifecycle";
import { conversations, messages, type Channel, type Conversation, type ConversationStatus } from "../db/schema";
import { appendTimeline } from "../timeline";
import { requestDeadline } from "../tms/client";
import { closeOpenCall, finished, heartbeatBrowser } from "../voice/calls";
import { isCurrentAttempt, lockShipment, optOutOtherAttempts } from "./attempts";
import { context, eventRef } from "./shared";
import { processTurn } from "./turn";

export type ChatOptions = { clientId?: string; pendingId?: string };
type MessageInput = { conversationId: string; text: string; channel: Channel } & ChatOptions;

// The row lock orders arrivals. Commit before waiting for the worker lease so
// a slow provider cannot prevent a new message (especially STOP) reaching ops.
async function receive({ conversationId, text, channel, clientId, pendingId }: MessageInput) {
  const requestsStop = isExplicitStop(text);
  return getDb().transaction(async tx => {
    if (requestsStop) await lockShipment(tx, conversationId);
    const [row] = await tx.select().from(conversations).where(eq(conversations.id, conversationId)).for("update");
    if (!row) throw new NotFoundError("Conversation not found");
    const stop = requestsStop && !row.optedOut && !row.agentState.optedOut && row.status !== "opted_out";
    const createdAt = new Date();
    const [saved] = await tx.insert(messages).values({
      conversationId, text, channel, clientId, createdAt, role: "customer",
      queuedTurn: { takeoverVersion: row.takeoverVersion, pendingId, stop },
    }).onConflictDoNothing({ target: [messages.conversationId, messages.clientId] }).returning();
    if (!saved) {
      const [prior] = await tx.select().from(messages)
        .where(and(eq(messages.conversationId, conversationId), eq(messages.clientId, clientId!)));
      return { message: prior, status: row.status };
    }

    // Only a late first reply needs the opening question. Otherwise resume
    // the phase and proposal saved when the conversation went quiet.
    let reopened;
    if (row.status === "no_reply" && !stop && await isCurrentAttempt(row, tx)) {
      const phase = row.lastCustomerAt ? row.agentState.phase : openingMessage(context(row.ndr)).state.phase;
      const agentState = { ...row.agentState, phase, outcome: undefined };
      reopened = { status: statusFor(agentState), outcome: null, finishedAt: null, agentState };
    }
    // Block outreach immediately. Only the first STOP owns the opt-out write
    // and acknowledgment, even if several requests are waiting for the lease.
    const [updated] = await tx.update(conversations).set({
      ...reopened, lastCustomerAt: createdAt, optedOut: stop || row.optedOut,
    }).where(eq(conversations.id, conversationId)).returning();
    await appendTimeline({ ...eventRef(row), createdAt, type: "message_received",
      data: { role: "customer", channel, messageId: saved.id } }, tx);
    if (requestsStop) {
      await closeOpenCall(tx, updated);
      await optOutOtherAttempts(tx, updated);
    } else if (channel === "voice") await heartbeatBrowser(tx, updated, createdAt);
    else if (channel === "web" && row.voiceCallAt) await closeOpenCall(tx, updated, true);
    return { message: saved, status: updated.status };
  });
}

async function replay(message: typeof messages.$inferSelect, status: ConversationStatus) {
  const replies = await getDb().select({ text: messages.text }).from(messages)
    .where(and(eq(messages.conversationId, message.conversationId), eq(messages.replyToId, message.id)))
    .orderBy(asc(messages.id));
  return { messages: replies, status, finished: finished(status) };
}

// Lease acquisition can race. Process earlier arrivals first, using each
// committed state as the starting point for the next turn.
async function drain(lease: Conversation, throughId: number, deadline: number) {
  const db = getDb();
  const waiting = await db.select().from(messages).where(and(
    eq(messages.conversationId, lease.id), isNotNull(messages.queuedTurn), lte(messages.id, throughId),
  )).orderBy(asc(messages.id));
  let status = lease.status;
  for (const message of waiting) {
    if (!message.queuedTurn) continue;
    if (Date.now() >= deadline) return;
    const [row] = await db.select().from(conversations).where(ownsLease(lease));
    if (!row) return;
    // Reserve time to persist the result and release the lease.
    const next = await processTurn(row, { ...message, ...message.queuedTurn }, deadline - 1500);
    if (!next) return;
    status = next;
  }
  return status;
}

export async function handleCustomerMessage(input: MessageInput, deadline = requestDeadline()) {
  const { message, status } = await receive(input);
  if (!message.queuedTurn) return replay(message, status);
  const result = await withLease(input.conversationId, deadline, row => drain(row, message.id, deadline));
  if (result) return replay(message, result);
  // Another owner may already have finished this message and moved on to
  // a later one while we waited.
  const [current] = await getDb().select({ turn: messages.queuedTurn, status: conversations.status })
    .from(messages).innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .where(eq(messages.id, message.id));
  if (current?.turn === null) return replay(message, current.status);
  throw new ConversationBusyError(input.channel);
}

// A retry, a later message, or a tick can finish work left by a crashed
// worker. Never wait behind another worker during a scheduled tick.
export async function resumeTurns(deadline: number) {
  const pending = await getDb().select({
    id: messages.conversationId, throughId: sql<number>`max(${messages.id})`,
  }).from(messages).where(isNotNull(messages.queuedTurn)).groupBy(messages.conversationId)
    .orderBy(sql`min(${messages.id})`).limit(28);
  for (const { id, throughId } of pending) {
    if (Date.now() >= deadline) break;
    await withLease(id, deadline, row => drain(row, throughId, deadline), false);
  }
}

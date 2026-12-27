import { isDeepStrictEqual } from "node:util";
import { and, asc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Outcome, TmsAction } from "../agent";
import { isCancelWithdrawal, isExplicitRefusal } from "../agent/consent";
import { hasNegation, normalize, plainNo, redelivery } from "../agent/lexicon";
import { decrypt } from "../crypto";
import { getDb, type Database } from "../db";
import { canAutomate, ownsLease, withLease } from "../db/lease";
import { transition } from "../db/lifecycle";
import { conversations, messages, tmsWrites, type Conversation } from "../db/schema";
import { requireEnv } from "../env";
import { isCurrentAttempt } from "../orchestrator/attempts";
import { appendTimeline } from "../timeline";
import { closeOpenCall } from "../voice/calls";
import { TmsClient, TmsDeferred, TmsError } from "./client";

type Write = typeof tmsWrites.$inferSelect;
const unsettled = inArray(tmsWrites.status, ["pending", "unknown"]);
class Cancelled extends Error {}

function allowed(row: Conversation, action: Write["action"]) {
  return action === "opt_out" ? ownsLease(row) : canAutomate(row);
}

export async function writeAction(client: TmsClient, conversation: Conversation, action: TmsAction) {
  const db = getDb();
  const { type, ...payload } = action;
  const idempotencyKey = `${conversation.ndrId}:${type}`;
  const ref = { conversationId: conversation.id, awb: conversation.awb };

  // Commit before any network I/O. Only the journal's payload may go on the wire.
  const inserted = await db.transaction(async tx => {
    const [owner] = await tx.select({ id: conversations.id }).from(conversations)
      .where(allowed(conversation, type)).for("update");
    if (!owner) return;
    return tx.insert(tmsWrites).values({
      ...ref, idempotencyKey, action: type, payload, takeoverVersion: conversation.takeoverVersion,
    }).onConflictDoNothing().returning();
  });
  if (!inserted) return "cancelled";
  const [created] = inserted;
  if (created) return send(client, conversation, created, false);

  const where = eq(tmsWrites.idempotencyKey, idempotencyKey);
  const [prior] = await db.select().from(tmsWrites).where(where);
  const sameOwner = prior.awb === conversation.awb && prior.action === type
    && (!prior.conversationId || prior.conversationId === conversation.id);
  if (!sameOwner || !isDeepStrictEqual(prior.payload, payload)) {
    // Finish an earlier commitment, but never confirm a different proposal
    // to the customer. An operator must resolve the requested change.
    if (sameOwner && prior.takeoverVersion === conversation.takeoverVersion
      && (prior.status === "pending" || prior.status === "unknown")) {
      const result = await send(client, conversation, prior, false);
      if (result === "opted_out") return result;
    }
    await appendTimeline({ ...ref, type: "tms_write_failed",
      data: { action: type, idempotencyKey, code: "PAYLOAD_CONFLICT" } });
    return "failed";
  }
  if (prior.status === "ok") {
    await db.transaction(async tx => {
      await tx.update(tmsWrites).set({ replays: sql`${tmsWrites.replays} + 1` }).where(where);
      await appendTimeline({ ...ref, type: "tms_write_ok",
        data: { action: type, idempotencyKey, replayed: true, local: true } }, tx);
    });
    return "ok";
  }
  if (prior.status === "failed") return "failed";
  return send(client, conversation, prior, false);
}

// Handoff suppresses agent replies, but the inbox still persists withdrawals.
// Anchor the check to write creation so it survives later lookups.
async function withdrawn(db: Database, row: Conversation, write: Write) {
  const replies = await db.select({ text: messages.text }).from(messages).where(and(
    eq(messages.conversationId, row.id), eq(messages.role, "customer"), gte(messages.createdAt, write.createdAt),
  ));
  return replies.some(({ text }) => {
    if (write.action === "rto") return isCancelWithdrawal(text, "confirm_rto");
    const normalized = normalize(text);
    return plainNo.test(normalized) || isExplicitRefusal(text)
      || (redelivery.test(normalized) && hasNegation(normalized))
      || /\b(?:cancel|withdraw|revoke) (?:my |the |this )?(?:booking|slot|consent|reattempt|reschedule)\b/.test(normalized);
  });
}

async function send(client: TmsClient, row: Conversation, write: Write, reconciling: boolean) {
  const db = getDb();
  const { idempotencyKey, action, payload, awb } = write;
  // Only a fresh confirmation of the same payload can resume an interrupted
  // write after release. Background reconciliation cannot supply that consent.
  if (reconciling && action !== "opt_out" && write.takeoverVersion !== row.takeoverVersion) return "cancelled";
  const where = and(eq(tmsWrites.idempotencyKey, idempotencyKey), unsettled);
  const ref = { conversationId: row.id, awb };
  const data = { action, idempotencyKey, reconciling };
  const command = { ...payload, type: action } as TmsAction;
  const revocable = action === "reattempt" || action === "rto";
  const resending = revocable && (reconciling || write.attempts > 0 || write.status === "unknown");
  let status: Write["status"];
  let lastError: string | null = null;
  let replayed = false;
  let optedOut = false;
  try {
    const onAttempt = async (_: number, previousError?: string) => {
      await db.transaction(async tx => {
        // This hook runs after rate limiting and backoff, on every attempt.
        const [owner] = await tx.select({ lastCustomerAt: conversations.lastCustomerAt }).from(conversations)
          .where(allowed(row, action)).for("update");
        if (!owner) throw new Cancelled();
        if (revocable && owner.lastCustomerAt?.getTime() !== row.lastCustomerAt?.getTime()
          && await withdrawn(tx, row, write)) throw new Cancelled();
        const [attempt] = await tx.update(tmsWrites).set({
          takeoverVersion: row.takeoverVersion,
          attempts: sql`${tmsWrites.attempts} + 1`, lastError: previousError ?? null, updatedAt: new Date(),
        }).where(where).returning({ count: tmsWrites.attempts });
        if (!attempt) throw new Error("Write already settled");
        await appendTimeline({
          ...ref, type: attempt.count === 1 ? "tms_write_attempt" : "tms_write_retry",
          data: { ...data, attempt: attempt.count, previousError },
        }, tx);
      });
    };
    const result = resending && await withdrawn(db, row, write)
      ? await client.verifyWrite(awb, command)
      : await client.write(awb, command, idempotencyKey, onAttempt);
    status = result.status;
    if (result.status === "ok") {
      replayed = !!result.replayed;
      optedOut = action === "opt_out" || result.shipment.opted_out;
    } else {
      lastError = "UNCONFIRMED";
    }
  } catch (error) {
    if (error instanceof Cancelled) return "cancelled";
    // Keep the write unsettled and the turn queued when the tick yields.
    if (error instanceof TmsDeferred) {
      if (reconciling) return "deferred";
      throw error;
    }
    // Only a definite rejection permits us to stop checking for a lost reply.
    status = error instanceof TmsError && !error.retryable ? "failed" : "unknown";
    lastError = error instanceof TmsError ? error.code : "UNCONFIRMED";
    optedOut = lastError === "OPTED_OUT";
    if (optedOut && action === "opt_out") status = "ok";
  }

  return db.transaction(async tx => {
    const [owner] = await tx.select().from(conversations)
      .where(ownsLease(row)).for("update");
    if (!owner) return "unknown";
    const [saved] = await tx.update(tmsWrites).set({
      status, lastError, updatedAt: new Date(), conversationId: row.id,
      replays: sql`${tmsWrites.replays} + ${replayed ? 1 : 0}`,
    }).where(where).returning({ status: tmsWrites.status });
    if (!saved) return "unknown";
    await appendTimeline({ ...ref, type: `tms_write_${status}`,
      data: { ...data, code: lastError, replayed } }, tx);
    const interrupted = owner.takeoverVersion !== row.takeoverVersion || owner.humanTakeover;
    if (reconciling && (!interrupted || status === "ok" || optedOut || action === "opt_out")) {
      await applyReconciliation(tx, owner, action, status, optedOut);
    }
    return optedOut && action !== "opt_out" ? "opted_out" : status;
  });
}

const outcomes: Record<TmsAction["type"], Outcome> = {
  reattempt: "reattempt", address: "address_update", payment_mode: "prepaid", rto: "rto", opt_out: "opt_out",
};

async function applyReconciliation(
  tx: Database, row: Conversation, action: TmsAction["type"], result: Write["status"], optedOut: boolean,
) {
  if (row.status === "opted_out" || (row.optedOut && action !== "opt_out")) return;
  const outcome = optedOut ? "opt_out" : result === "ok" ? outcomes[action] : "handoff";
  const update = transition(row, {
    ...row.agentState, phase: outcome === "handoff" ? "handed_off" : "closed",
    pending: undefined, optedOut: optedOut || action === "opt_out", outcome,
  });
  const { status } = update;
  if (status !== "opted_out" && !["active", "awaiting_confirmation", "handed_off"].includes(row.status)) return;
  if (status === "handed_off" && row.status === status) return;
  const [current] = await tx.update(conversations).set(update)
    .where(and(ownsLease(row), eq(conversations.status, row.status))).returning();
  if (!current) return;
  await closeOpenCall(tx, current);
  if (status === "handed_off" || (status === "opted_out" && !row.agentState.optedOut)) {
    await appendTimeline({ conversationId: row.id, awb: row.awb,
      type: status === "handed_off" ? "handoff" : "opt_out", data: { reconciling: true } }, tx);
  }
}

export async function reconcileWrites(now: Date, deadline: number) {
  const db = getDb();
  const due = and(unsettled, lte(tmsWrites.updatedAt, new Date(+now - 120_000)),
    sql`${tmsWrites.lastError} is distinct from 'NDR_SUPERSEDED'`);
  // Older rows may predate the conversation FK. Match the full NDR key, never AWB alone.
  const rows = await db.select({ id: conversations.id, key: tmsWrites.idempotencyKey })
    .from(tmsWrites).innerJoin(conversations, or(
      eq(tmsWrites.conversationId, conversations.id),
      and(isNull(tmsWrites.conversationId), eq(tmsWrites.awb, conversations.awb),
        sql`${tmsWrites.idempotencyKey} = ${conversations.ndrId} || ':' || ${tmsWrites.action}`),
    )).where(and(due, or(eq(tmsWrites.action, "opt_out"),
      and(eq(conversations.optedOut, false), eq(conversations.humanTakeover, false),
        eq(conversations.takeoverVersion, tmsWrites.takeoverVersion)),
    ))).orderBy(asc(tmsWrites.updatedAt)).limit(28);
  for (const { id, key } of rows) {
    if (Date.now() >= deadline) break;
    const result = await withLease(id, deadline, async row => {
      const [write] = await db.select().from(tmsWrites).where(and(due, eq(tmsWrites.idempotencyKey, key)));
      if (!write || ((row.optedOut || row.humanTakeover) && write.action !== "opt_out")) return;
      if (write.action !== "opt_out" && !await isCurrentAttempt(row, db)) {
        // Keep the uncertain result visible, without filling future batches with obsolete writes.
        await db.update(tmsWrites).set({ status: "unknown", lastError: "NDR_SUPERSEDED", updatedAt: now })
          .where(and(due, eq(tmsWrites.idempotencyKey, key)));
        return;
      }
      const client = new TmsClient({
        baseUrl: requireEnv("TMS_BASE_URL"), apiKey: decrypt(row.tmsKeyEnc), deadline, priority: "background",
      });
      return send(client, row, write, true);
    }, false);
    if (result === "deferred") return "deferred";
  }
  return "done";
}

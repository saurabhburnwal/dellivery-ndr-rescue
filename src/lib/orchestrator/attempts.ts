import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import { conversationIdFor, decrypt } from "../crypto";
import { getDb, type Database } from "../db";
import { finished, transition } from "../db/lifecycle";
import { conversations, type Conversation } from "../db/schema";
import { appendTimeline } from "../timeline";
import type { NdrEvent } from "../tms/types";
import { closeOpenCall } from "../voice/calls";

type Attempt = Pick<Conversation, "id" | "awb" | "ndrId" | "status" | "optedOut">;

export async function attemptsFor(awbs: string[], apiKey: string, db = getDb()): Promise<Attempt[]> {
  const rows = await db.select({
    id: conversations.id, awb: conversations.awb, ndrId: conversations.ndrId,
    status: conversations.status, optedOut: conversations.optedOut,
  }).from(conversations).where(inArray(conversations.awb, awbs))
    .orderBy(desc(conversations.createdAt), sql`${conversations.firstContactAt} desc nulls last`, asc(conversations.id));
  // Different tenants can use the same AWB. Only consider IDs derived from this key.
  return rows.filter(row => row.id === conversationIdFor(row.awb, apiKey)
    || row.id === conversationIdFor(row.awb, apiKey, row.ndrId));
}

export function blocksNewAttempt(row: Attempt) {
  return !finished(row.status) || row.optedOut || row.status === "opted_out";
}

export function canStart(ndr: NdrEvent, prior: Attempt[]) {
  // Open-list and sandbox snapshots can omit status.
  if (ndr.status !== undefined && ndr.status !== "open") return false;
  if (ndr.opted_out === true || ndr.customer.opted_out === true) return false;
  return !prior.some(row => row.awb === ndr.awb && (row.ndrId === ndr.ndr_id || blocksNewAttempt(row)));
}

// A late reply or retry for an older failure must not change the current delivery.
export async function isCurrentAttempt(row: Conversation, db: Database) {
  const [latest] = await attemptsFor([row.awb], decrypt(row.tmsKeyEnc), db);
  return latest?.id === row.id;
}

// Take the same lock as startFromSnapshot before locking any later attempt.
// A concurrent start must either see the STOP or be included in it.
export async function lockShipment(tx: Database, id: string) {
  const [source] = await tx.select({ awb: conversations.awb, key: conversations.tmsKeyEnc })
    .from(conversations).where(eq(conversations.id, id));
  if (!source) return;
  const first = conversationIdFor(source.awb, decrypt(source.key));
  await tx.select({ id: conversations.id }).from(conversations).where(eq(conversations.id, first)).for("update");
}

export async function optOutOtherAttempts(tx: Database, source: Conversation) {
  const attempts = await attemptsFor([source.awb], decrypt(source.tmsKeyEnc), tx);
  const ids = attempts.filter(attempt => attempt.id !== source.id && !attempt.optedOut).map(attempt => attempt.id);
  if (!ids.length) return;
  const others = await tx.select().from(conversations).where(inArray(conversations.id, ids)).for("update");
  for (const row of others) {
    const update = transition(row, {
      ...row.agentState, phase: "closed", outcome: "opt_out", optedOut: true, pending: undefined, slotDraft: undefined,
    });
    const [closed] = await tx.update(conversations).set(update).where(eq(conversations.id, row.id)).returning();
    await closeOpenCall(tx, closed);
    await appendTimeline({ conversationId: row.id, awb: row.awb, type: "opt_out" }, tx);
  }
}

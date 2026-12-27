import { and, asc, desc, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { conversationIdFor, decrypt } from "../crypto";
import { getDb, type Database } from "../db";
import { finished, transition } from "../db/lifecycle";
import { conversations, type Conversation } from "../db/schema";
import { appendTimeline } from "../timeline";
import type { NdrEvent } from "../tms/types";
import { closeOpenCall } from "../voice/calls";

type Attempt = Pick<Conversation, "id" | "awb" | "ndrId" | "status" | "optedOut">;

export const demoCustomer = "Demo Customer";

// Sandbox test chats all share one phone number. An opt-out there covers only its own shipment.
export function feedPhone(ndr: NdrEvent, channel: Conversation["channel"]) {
  return channel === "eval" || ndr.customer.name === demoCustomer ? undefined : ndr.customer.phone;
}

function samePhone(phone: string) {
  return and(
    sql`${conversations.ndr}->'customer'->>'phone' = ${phone}`,
    sql`${conversations.ndr}->'customer'->>'name' <> ${demoCustomer}`,
    ne(conversations.channel, "eval"),
  )!;
}

export function attemptsFor(awbs: string[], apiKey: string, db = getDb()) {
  return findAttempts(inArray(conversations.awb, awbs), apiKey, db);
}

async function findAttempts(where: SQL, apiKey: string, db: Database): Promise<Attempt[]> {
  const rows = await db.select({
    id: conversations.id, awb: conversations.awb, ndrId: conversations.ndrId,
    status: conversations.status, optedOut: conversations.optedOut,
  }).from(conversations).where(where)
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

// Orders an opt-out and a new chat for the same customer.
async function lockPhone(tx: Database, phone: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${phone}, 0))`);
}

// A customer who said STOP about one shipment gets no first message about another.
export async function customerOptedOut(tx: Database, ndr: NdrEvent, channel: Conversation["channel"], apiKey: string) {
  const phone = feedPhone(ndr, channel);
  if (!phone) return false;
  await lockPhone(tx, phone);
  const chats = await findAttempts(samePhone(phone), apiKey, tx);
  return chats.some(chat => chat.optedOut || chat.status === "opted_out");
}

// Take the same lock as startFromSnapshot before locking any later attempt.
// A concurrent start must either see the STOP or be included in it.
export async function lockShipment(tx: Database, id: string) {
  const [source] = await tx.select({
    awb: conversations.awb, key: conversations.tmsKeyEnc, ndr: conversations.ndr, channel: conversations.channel,
  }).from(conversations).where(eq(conversations.id, id));
  if (!source) return;
  const phone = feedPhone(source.ndr, source.channel);
  if (phone) await lockPhone(tx, phone);
  const first = conversationIdFor(source.awb, decrypt(source.key));
  await tx.select({ id: conversations.id }).from(conversations).where(eq(conversations.id, first)).for("update");
}

export async function optOutOtherAttempts(tx: Database, source: Conversation) {
  const phone = feedPhone(source.ndr, source.channel);
  const sameShipment = eq(conversations.awb, source.awb);
  const attempts = await findAttempts(phone ? or(sameShipment, samePhone(phone))! : sameShipment, decrypt(source.tmsKeyEnc), tx);
  const ids = attempts.filter(attempt => attempt.id !== source.id && !attempt.optedOut).map(attempt => attempt.id);
  if (!ids.length) return;
  const others = await tx.select().from(conversations).where(inArray(conversations.id, ids))
    .orderBy(asc(conversations.id)).for("update");
  for (const row of others) {
    const update = transition(row, {
      ...row.agentState, phase: "closed", outcome: "opt_out", optedOut: true, pending: undefined, slotDraft: undefined,
    });
    const [closed] = await tx.update(conversations).set(update).where(eq(conversations.id, row.id)).returning();
    await closeOpenCall(tx, closed);
    await appendTimeline({ conversationId: row.id, awb: row.awb, type: "opt_out" }, tx);
  }
}

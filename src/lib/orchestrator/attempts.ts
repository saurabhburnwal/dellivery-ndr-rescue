import { asc, desc, inArray, sql } from "drizzle-orm";
import { conversationIdFor, decrypt } from "../crypto";
import { getDb, type Database } from "../db";
import { finished } from "../db/lifecycle";
import { conversations, type Conversation } from "../db/schema";
import type { NdrEvent } from "../tms/types";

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

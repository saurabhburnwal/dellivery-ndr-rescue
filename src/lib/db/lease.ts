import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { getDb } from "./index";
import { conversations, type Conversation } from "./schema";

export class NotFoundError extends Error {}

export function ownsLease(row: Conversation) {
  return and(eq(conversations.id, row.id), eq(conversations.lockToken, row.lockToken!),
    sql`${conversations.lockedUntil} > now()`);
}

// The lease outlives a 90s request. Unlike a session lock it survives returning
// the connection to a transaction pool while we wait for a provider.
export async function withLease<T>(
  id: string, deadline: number, work: (row: Conversation) => Promise<T>, wait = true,
): Promise<T | undefined> {
  const db = getDb();
  const token = randomUUID();
  let checked = false;
  do {
    const [row] = await db.update(conversations).set({
      lockToken: token, lockedUntil: sql`now() + interval '120 seconds'`,
    }).where(and(eq(conversations.id, id),
      or(isNull(conversations.lockedUntil), lt(conversations.lockedUntil, sql`now()`)))).returning();
    if (row) {
      try {
        return await work(row);
      } finally {
        // A delayed worker must not release its successor's lease.
        await db.update(conversations).set({ lockToken: null, lockedUntil: null })
          .where(and(eq(conversations.id, id), eq(conversations.lockToken, token)));
      }
    }
    if (!wait) break;
    if (!checked) {
      const [exists] = await db.select({ id: conversations.id }).from(conversations)
        .where(eq(conversations.id, id));
      if (!exists) throw new NotFoundError("Conversation not found");
      checked = true;
    }
    if (Date.now() + 200 >= deadline) break;
    await sleep(200);
  } while (Date.now() < deadline);
}

import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { and, eq, isNull, lte, or, sql } from "drizzle-orm";
import { getDb } from "./index";
import { conversations, type Channel, type Conversation } from "./schema";

export class NotFoundError extends Error {}
export class ConversationBusyError extends Error {
  constructor(readonly channel: Channel) {
    super("Conversation busy. Please retry.");
  }
}
export class TakeoverRequiredError extends Error {}
export class PromiseError extends Error {}

export function ownsLease(row: Conversation) {
  return and(eq(conversations.id, row.id), eq(conversations.lockToken, row.lockToken!),
    sql`${conversations.lockedUntil} > now()`);
}

export function canAutomate(row: Conversation) {
  return and(ownsLease(row), eq(conversations.status, row.status), eq(conversations.optedOut, false),
    eq(conversations.humanTakeover, false), eq(conversations.takeoverVersion, row.takeoverVersion));
}

const expiresAt = sql`now() + interval '30 seconds'`;

// Provider calls may outlast the lease. Renew only our own unexpired token,
// without holding a pooled connection between heartbeats.
function renewWhileWorking(row: Conversation) {
  const db = getDb();
  let renewing = false;
  return setInterval(async () => {
    if (renewing) return;
    renewing = true;
    try {
      await db.update(conversations).set({ lockedUntil: expiresAt }).where(ownsLease(row));
    } catch {
      // A transient failure can recover on the next heartbeat. Every commit
      // still checks ownership, so a worker that loses its lease cannot publish.
    } finally {
      renewing = false;
    }
  }, 10_000);
}

export async function withLease<T>(
  id: string, deadline: number, work: (row: Conversation) => Promise<T>, wait = true,
): Promise<T | undefined> {
  const db = getDb();
  const token = randomUUID();
  let checked = false;
  do {
    const [row] = await db.update(conversations).set({
      lockToken: token, lockedUntil: expiresAt,
    }).where(and(eq(conversations.id, id),
      or(isNull(conversations.lockedUntil), lte(conversations.lockedUntil, sql`now()`)))).returning();
    if (row) {
      const renewal = renewWhileWorking(row);
      try {
        return await work(row);
      } finally {
        clearInterval(renewal);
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
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(200, remaining));
  } while (true);
}

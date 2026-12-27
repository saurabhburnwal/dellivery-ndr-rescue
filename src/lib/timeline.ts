import { and, asc, eq } from "drizzle-orm";
import { getDb } from "./db";
import { timelineEvents } from "./db/schema";

type Event = typeof timelineEvents.$inferInsert;
type Filter = { awb: string; conversationId?: string } | { awb?: string; conversationId: string };

export async function appendTimeline(event: Event, db = getDb()) {
  await db.insert(timelineEvents).values(event);
}

export function listTimeline({ awb, conversationId }: Filter, db = getDb()) {
  return db.select().from(timelineEvents).where(and(
    awb !== undefined ? eq(timelineEvents.awb, awb) : undefined,
    conversationId !== undefined ? eq(timelineEvents.conversationId, conversationId) : undefined,
  )).orderBy(asc(timelineEvents.id));
}

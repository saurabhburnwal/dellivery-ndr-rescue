import { AsyncLocalStorage } from "node:async_hooks";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../db";
import { tmsBuckets as buckets } from "../db/schema";

const capacity = 28;
const reserve = 16;
const minuteMs = 60_000;
const minute = sql`date_trunc('minute', now())`;
const resetAt = sql`${minute} + interval '1 minute'`;
const available = sql`case when ${buckets.updatedAt} < ${minute}
  then ${capacity}::float8 else ${buckets.tokens} end`;
const paused = sql`${buckets.pausedUntil} is not null and ${buckets.pausedUntil} > now()`;
export type Priority = "interactive" | "background";
export class TmsDeferred extends Error {}
type Bucket = { tokens: number; resetAt: number; pausedUntil: number };
const local = new Map<string, Bucket>();

// A tick resumes turns through the live turn handler. Only its own call
// chain inherits background priority and the set of keys it has exhausted.
const blockedKeys = new AsyncLocalStorage<Set<string>>();
export function withBackgroundTms<T>(work: () => Promise<T>) {
  return blockedKeys.run(new Set(), work);
}

export function defaultPriority(keyHash: string): Priority {
  const blocked = blockedKeys.getStore();
  if (!blocked) return "interactive";
  if (blocked.has(keyHash)) throw new TmsDeferred();
  return "background";
}

// Avoid starting a model call or pincode check when a key is already
// blocked. Every HTTP attempt still needs an atomic grant.
export async function checkBackgroundKeys(keys: string[]) {
  const rows = await getDb().select({ key: buckets.keyHash }).from(buckets)
    .where(and(inArray(buckets.keyHash, keys), sql`(${available} < ${reserve + 1} or ${paused})`));
  const blocked = blockedKeys.getStore();
  for (const row of rows) blocked?.add(row.key);
  return rows.length < keys.length;
}

// updated_at identifies the database clock minute. An older statement that
// acquires the lock late must never reset a newer window backwards.
export async function takeToken(keyHash: string, priority: Priority = "interactive"): Promise<number> {
  const required = priority === "background" ? reserve + 1 : 1;
  try {
    const db = getDb();
    const [granted] = await db.insert(buckets).values({ keyHash, tokens: capacity - 1, updatedAt: minute })
      .onConflictDoUpdate({
        target: buckets.keyHash,
        set: { tokens: sql`${available} - 1`, updatedAt: minute },
        setWhere: sql`${buckets.updatedAt} < ${resetAt} and ${available} >= ${required}
          and not (${paused})`,
      }).returning({ tokens: buckets.tokens });
    if (granted) {
      if (granted.tokens < reserve + 1) blockedKeys.getStore()?.add(keyHash);
      return 0;
    }
    // Background work never needs a delay estimate.
    if (priority === "background") return Infinity;

    // A failed delay estimate must not turn a known denial into a local grant.
    const [row] = await db.select({
      wait: sql`greatest(1, extract(epoch from (greatest(${buckets.pausedUntil},
        case when ${available} < ${required} then ${resetAt} end) - now())) * 1000)`.mapWith(Number),
    }).from(buckets).where(eq(buckets.keyHash, keyHash)).catch(() => [{ wait: 1000 }]);
    return Math.ceil(row?.wait ?? 1);
  } catch {
    const now = Date.now();
    const bucket = localBucket(keyHash, now);
    const wait = Math.max(bucket.pausedUntil, bucket.tokens < required ? bucket.resetAt : 0) - now;
    if (wait > 0) return wait;
    bucket.tokens--;
    if (bucket.tokens < reserve + 1) blockedKeys.getStore()?.add(keyHash);
    return 0;
  }
}

function localBucket(key: string, now: number) {
  for (const [hash, entry] of local) {
    if (entry.resetAt <= now && entry.pausedUntil <= now) local.delete(hash);
  }
  const bucket = local.get(key) ?? { tokens: capacity, resetAt: 0, pausedUntil: 0 };
  if (bucket.resetAt <= now) {
    bucket.tokens = capacity;
    bucket.resetAt = now - now % minuteMs + minuteMs;
  }
  local.set(key, bucket);
  return bucket;
}

export async function pauseBucket(keyHash: string, ms: number) {
  blockedKeys.getStore()?.add(keyHash);
  const now = Date.now();
  const bucket = localBucket(keyHash, now);
  bucket.pausedUntil = Math.max(bucket.pausedUntil, now + ms);
  try {
    const until = sql`now() + ${ms}::float8 * interval '1 millisecond'`;
    await getDb().insert(buckets).values({ keyHash, tokens: capacity, updatedAt: minute, pausedUntil: until })
      .onConflictDoUpdate({
        target: buckets.keyHash,
        set: { pausedUntil: sql`greatest(${buckets.pausedUntil}, ${until})` },
      });
  } catch {
    // The local pause still applies during a database outage.
  }
}

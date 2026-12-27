import { eq, sql } from "drizzle-orm";
import { getDb } from "../db";
import { tmsBuckets as buckets } from "../db/schema";

const capacity = 28;
const refillMs = 60_000 / capacity;
type Bucket = { tokens: number; at: number; pausedUntil: number };
const local = new Map<string, Bucket>();

// One conditional upsert refills and spends a token under the row lock.
// A denied request only reads the estimated delay, then competes again.
export async function takeToken(keyHash: string): Promise<number> {
  try {
    const db = getDb();
    const available = sql`least(${capacity}::float8, ${buckets.tokens} +
      greatest(0, extract(epoch from now() - ${buckets.updatedAt})) * ${capacity} / 60)`;
    const [granted] = await db.insert(buckets).values({ keyHash, tokens: capacity - 1 })
      .onConflictDoUpdate({
        target: buckets.keyHash,
        set: { tokens: sql`${available} - 1`, updatedAt: sql`now()` },
        setWhere: sql`${available} >= 1 and (${buckets.pausedUntil} is null or ${buckets.pausedUntil} <= now())`,
      }).returning({ key: buckets.keyHash });
    if (granted) return 0;

    const [row] = await db.select({
      wait: sql`greatest(1, (1 - ${available}) * ${refillMs}::float8,
        extract(epoch from ${buckets.pausedUntil} - now()) * 1000)`.mapWith(Number),
    }).from(buckets).where(eq(buckets.keyHash, keyHash));
    return Math.ceil(row.wait);
  } catch {
    const now = Date.now();
    const bucket = localBucket(keyHash, now);
    bucket.tokens = Math.min(capacity, bucket.tokens + (now - bucket.at) / refillMs);
    bucket.at = now;
    const wait = Math.max(bucket.pausedUntil - now, (1 - bucket.tokens) * refillMs);
    if (wait > 0) return Math.ceil(wait);
    bucket.tokens--;
    return 0;
  }
}

function localBucket(key: string, now: number) {
  for (const [hash, entry] of local) {
    if (entry.at + 60_000 <= now && entry.pausedUntil <= now) local.delete(hash);
  }
  const bucket = local.get(key) ?? { tokens: capacity, at: now, pausedUntil: 0 };
  local.set(key, bucket);
  return bucket;
}

export async function pauseBucket(keyHash: string, ms: number) {
  const now = Date.now();
  const bucket = localBucket(keyHash, now);
  bucket.pausedUntil = Math.max(bucket.pausedUntil, now + ms);
  try {
    const until = sql`now() + ${ms}::float8 * interval '1 millisecond'`;
    await getDb().insert(buckets).values({ keyHash, tokens: 0, pausedUntil: until })
      .onConflictDoUpdate({
        target: buckets.keyHash,
        set: { pausedUntil: sql`greatest(${buckets.pausedUntil}, ${until})` },
      });
  } catch {
    // The local pause still applies during a database outage.
  }
}

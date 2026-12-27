import { sql } from "drizzle-orm";
import { getDb } from ".";
import { dailyCalls } from "./schema";

const today = sql`(now() at time zone 'Asia/Kolkata')::date`;

// Reserve before the call, so failed and concurrent calls count too. If the
// database cannot answer, refuse: the limit protects a prepaid balance.
export async function takeDailyCall(name: string, limit: number): Promise<boolean> {
  if (limit < 1) return false;
  const sameDay = sql`${dailyCalls.day} = ${today}`;
  try {
    const [taken] = await getDb().insert(dailyCalls).values({ name, day: today, calls: 1 })
      .onConflictDoUpdate({
        target: dailyCalls.name,
        set: { day: today, calls: sql`case when ${sameDay} then ${dailyCalls.calls} + 1 else 1 end` },
        setWhere: sql`not (${sameDay}) or ${dailyCalls.calls} < ${limit}`,
      }).returning({ name: dailyCalls.name });
    return !!taken;
  } catch {
    return false;
  }
}

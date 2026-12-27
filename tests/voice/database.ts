import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach } from "vitest";
import { setDbForTests } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { ndrSchema } from "@/lib/tms/types";
import fixture from "../fixtures/tms/ndr_by_awb.json";

export function voiceDatabase(...ids: string[]) {
  const pg = new PGlite();
  const db = drizzle(pg, { schema });
  beforeAll(async () => {
    for (const file of readdirSync("drizzle").filter(f => f.endsWith(".sql")).sort()) {
      await pg.exec(readFileSync(`drizzle/${file}`, "utf8"));
    }
    setDbForTests(db);
  }, 30_000);
  beforeEach(async () => {
    await pg.exec("TRUNCATE conversations CASCADE");
    if (!ids.length) return;
    const ndr = ndrSchema.parse(fixture.body.data[0]);
    await db.insert(schema.conversations).values(ids.map(id => ({
      id, token: id, ndr, ndrId: ndr.ndr_id, awb: ndr.awb, brand: ndr.brand, tmsKeyEnc: "test",
      reasonCode: ndr.reason_code, lang: "en" as const, channel: "web" as const,
      agentState: {
        phase: "collect_slot" as const, lang: "en" as const, collected: {}, turns: 0, unclearCount: 0,
        reminderSent: false, optedOut: false, refusalClarified: false,
      },
    })));
  });
  afterAll(async () => {
    setDbForTests(undefined);
    await pg.close();
  });
  return db;
}

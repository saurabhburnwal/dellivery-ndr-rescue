import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createLlmExtractor } from "@/lib/agent/llm";
import { setDbForTests } from "@/lib/db";
import { takeDailyCall } from "@/lib/db/daily-limit";
import * as schema from "@/lib/db/schema";

const pg = new PGlite();
const db = drizzle(pg, { schema });

beforeAll(async () => {
  for (const file of readdirSync("drizzle").filter(file => file.endsWith(".sql")).sort()) {
    await pg.exec(readFileSync(`drizzle/${file}`, "utf8"));
  }
}, 30_000);
beforeEach(async () => {
  setDbForTests(db);
  await db.delete(schema.dailyCalls);
});
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  setDbForTests();
  await pg.close();
});

it("grants exactly the daily limit, also to concurrent callers", async () => {
  const taken = await Promise.all(Array.from({ length: 12 }, () => takeDailyCall("nebius", 5)));
  expect(taken.filter(Boolean)).toHaveLength(5);
  expect(await takeDailyCall("nebius", 5)).toBe(false);
  expect(await takeDailyCall("other", 5)).toBe(true);
});

it("starts again on the next day", async () => {
  await takeDailyCall("nebius", 1);
  expect(await takeDailyCall("nebius", 1)).toBe(false);
  await pg.exec("update daily_calls set day = day - 1");
  expect(await takeDailyCall("nebius", 1)).toBe(true);
  expect(await db.select().from(schema.dailyCalls)).toMatchObject([{ calls: 1 }]);
});

it("refuses when the limit is zero or the database fails", async () => {
  expect(await takeDailyCall("nebius", 0)).toBe(false);
  const broken = new PGlite();
  setDbForTests(drizzle(broken, { schema }));
  expect(await takeDailyCall("nebius", 5)).toBe(false);
  await broken.close();
});

it("uses keywords without calling Nebius after the limit", async () => {
  const fetchMock = vi.fn<typeof fetch>(async () => Response.json({
    choices: [{ message: { content: '{"intent":"question","language":"en"}' } }],
  }));
  vi.stubGlobal("fetch", fetchMock);
  const extract = createLlmExtractor({ nebiusKey: "test", allowNebius: () => takeDailyCall("nebius", 1) });
  const ctx = { today: "2026-12-28", phase: "greeting", language: "en" } as unknown as Parameters<typeof extract>[1];
  expect((await extract("where is it?", ctx)).usage?.provider).toBe("nebius");
  expect((await extract("where is it?", ctx)).usage?.provider).toBe("keyword");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

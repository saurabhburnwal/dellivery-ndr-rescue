import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { POST as ingest } from "@/app/api/ops/ingest/route";
import { GET as shipment } from "@/app/api/ops/conversations/[id]/shipment/route";
import { login, sessionCookie } from "@/lib/auth";
import { conversationIdFor, encrypt } from "@/lib/crypto";
import { setDbForTests } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { ingestOpenNdrs, listConversations, runTick, startDemoNdr } from "@/lib/orchestrator";
import { TmsClient, TmsDeferred } from "@/lib/tms/client";
import { ndrSchema, type NdrEvent } from "@/lib/tms/types";
import byAwb from "../fixtures/tms/ndr_by_awb.json";
import sandbox from "../fixtures/tms/sandbox_ndr_created.json";
import scheduled from "../fixtures/tms/reattempt_ok.json";

const pg = new PGlite();
const db = drizzle(pg, { schema });
const { conversations, messages, jobClaims, tmsBuckets, tmsWrites } = schema;
const baseUrl = "https://tms.test";
const apiKey = "shared-key";
const sample = ndrSchema.parse(byAwb.body.data[0]);
const fetchMock = vi.fn<typeof fetch>();
const epoch = Date.parse("2026-12-27T12:00:00Z");

// Move only PostgreSQL's clock, independently of the application deadline.
async function clock(ms: number) {
  await pg.query("select set_config('test.clock', $1, false)", [new Date(epoch + ms).toISOString()]);
}

beforeAll(async () => {
  await pg.exec(`
    create function public.now() returns timestamptz language sql stable
      as $$ select current_setting('test.clock')::timestamptz $$;
    set search_path = public, pg_catalog;
  `);
  await clock(0);
  for (const file of readdirSync("drizzle").filter(file => file.endsWith(".sql")).sort()) {
    await pg.exec(readFileSync(`drizzle/${file}`, "utf8"));
  }
  setDbForTests(db);
}, 30_000);

afterAll(async () => {
  setDbForTests(undefined);
  await pg.close();
});

beforeEach(async () => {
  await pg.exec("truncate conversations, job_claims, tms_buckets, tms_writes restart identity cascade");
  await clock(0);
  vi.stubEnv("SESSION_SECRET", "a temporary test-only session secret");
  vi.stubEnv("TMS_BASE_URL", baseUrl);
  vi.stubEnv("TMS_API_KEY", apiKey);
  vi.stubGlobal("fetch", fetchMock.mockReset().mockImplementation(async () => Response.json(byAwb.body)));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function event(i: number) {
  return { ...sample, awb: "Order-" + String(i).padStart(4, "0"), ndr_id: "NDR-" + i };
}

async function seed(count: number) {
  const events = Array.from({ length: count }, (_, i) => event(i));
  const tmsKeyEnc = encrypt(apiKey);
  for (let i = 0; i < count; i += 200) {
    await db.insert(conversations).values(events.slice(i, i + 200).map((ndr, offset) => ({
      id: conversationIdFor(ndr.awb, apiKey), token: ndr.awb, awb: ndr.awb, ndrId: ndr.ndr_id,
      tmsKeyEnc, ndr, brand: ndr.brand, reasonCode: ndr.reason_code, lang: "en", channel: "web",
      createdAt: new Date(epoch + i + offset),
      agentState: {
        phase: "collect_slot", lang: "en", turns: 0, collected: {}, unclearCount: 0,
        reminderSent: false, optedOut: false, refusalClarified: false,
      },
    } satisfies typeof conversations.$inferInsert)));
  }
  return events;
}

function feed(events: NdrEvent[]) {
  const pages: number[] = [];
  fetchMock.mockImplementation(async url => {
    const page = Number(new URL(String(url)).searchParams.get("page"));
    pages.push(page);
    return Response.json({
      data: events.slice((page - 1) * 50, page * 50),
      next_page: page * 50 < events.length ? page + 1 : null,
    });
  });
  return pages;
}

async function remaining(tokens: number) {
  const { keyHash } = new TmsClient({ baseUrl, apiKey });
  await db.insert(tmsBuckets).values({ keyHash, tokens });
}

it("grants only 28 requests to five concurrent clients even across the full clock minute", async () => {
  const sleep = vi.fn(async () => { throw new Error("would wait"); });
  const clients = Array.from({ length: 5 }, () => new TmsClient({ baseUrl, apiKey, sleep }));
  const burst = () => Promise.allSettled(clients.map(client => client.listNdr({})));
  for (let i = 0; i < 3; i++) await burst();
  await clock(59_750);
  for (let i = 0; i < 4; i++) await burst();
  expect(fetchMock).toHaveBeenCalledTimes(28);
  expect(sleep.mock.calls).toEqual(Array(7).fill([250]));
  expect(await db.select().from(tmsBuckets)).toMatchObject([{ tokens: 0, updatedAt: new Date(epoch) }]);
  await clock(60_000);
  await burst();
  expect(fetchMock).toHaveBeenCalledTimes(33);
  expect(await db.select().from(tmsBuckets)).toMatchObject([{ tokens: 23, updatedAt: new Date(epoch + 60_000) }]);
});

it("stops background requests at 16 remaining without sleeping or consuming the reserve", async () => {
  const sleep = vi.fn(async () => { throw new Error("would wait"); });
  const background = new TmsClient({ baseUrl, apiKey, sleep, priority: "background" });
  const live = new TmsClient({ baseUrl, apiKey, sleep });
  const requests = await Promise.allSettled(Array.from({ length: 15 }, () => background.listNdr({})));
  expect(requests.filter(r => r.status === "fulfilled")).toHaveLength(12);
  expect(await db.select().from(tmsBuckets)).toMatchObject([{ tokens: 16 }]);
  for (let i = 0; i < 16; i++) await live.listNdr({});
  expect(fetchMock).toHaveBeenCalledTimes(28);
  expect(sleep).not.toHaveBeenCalled();
});

it("defers shipment history without consuming the live customer's reserve", async () => {
  const [ndr] = await seed(1);
  await remaining(16);
  vi.stubEnv("OPS_USERS", "ops@test.dev:test-password");
  const cookie = sessionCookie + "=" + await login("ops@test.dev", "test-password");
  const id = conversationIdFor(ndr.awb, apiKey);
  const request = new NextRequest(`https://app.test/api/ops/conversations/${id}/shipment`, { headers: { cookie } });
  const result = await shipment(request, { params: Promise.resolve({ id }) });
  expect(result.status).toBe(502);
  expect(await result.json()).toEqual({ error: "Could not load shipment history. Please try again." });
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await db.select().from(tmsBuckets)).toMatchObject([{ tokens: 16 }]);
  await new TmsClient({ baseUrl, apiKey }).listNdr({ awb: ndr.awb });
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(await db.select().from(tmsBuckets)).toMatchObject([{ tokens: 15 }]);
});

it("pauses other clients on the same key for three seconds after a 429 without Retry-After", async () => {
  const client = () => new TmsClient({ baseUrl, apiKey, priority: "background" });
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 429 }));
  await expect(client().listNdr({})).rejects.toBeInstanceOf(TmsDeferred);
  await clock(2_999);
  await expect(client().listNdr({})).rejects.toBeInstanceOf(TmsDeferred);
  expect(fetchMock).toHaveBeenCalledOnce();
  await clock(3_000);
  await client().listNdr({});
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("yields on a 429 and respects the shared pause even across a minute boundary", async () => {
  await clock(58_000);
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "4" } }));
  const sleep = vi.fn(async () => { throw new Error("would wait"); });
  const client = () => new TmsClient({ baseUrl, apiKey, sleep, priority: "background" });
  await expect(client().listNdr({})).rejects.toBeInstanceOf(TmsDeferred);
  await clock(61_999);
  await expect(client().listNdr({})).rejects.toBeInstanceOf(TmsDeferred);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await clock(62_000);
  await client().listNdr({});
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(sleep).not.toHaveBeenCalled();
});

it("creates a demo immediately while a tick holds the last background request open", async () => {
  await remaining(17);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  fetchMock.mockImplementationOnce(async () => {
    started.resolve();
    await release.promise;
    return Response.json({ data: [sample], next_page: 2 });
  }).mockResolvedValueOnce(Response.json(sandbox.body));
  const tick = runTick();
  try {
    await started.promise;
    const demo = await startDemoNdr({ reason_code: sample.reason_code, language: "en" }, Date.now() + 2_000);
    expect(demo.conversationId).toBe(conversationIdFor(sandbox.body.awb, apiKey));
    expect(fetchMock.mock.calls[1][0]).toBe(baseUrl + "/v1/sandbox/ndr");
  } finally {
    release.resolve();
    await tick;
  }
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(await db.select().from(tmsBuckets)).toMatchObject([{ tokens: 15 }]);
});

it("leaves a denied write unsettled and retries it before polling the next minute", async () => {
  const [ndr] = await seed(1);
  await remaining(16);
  const id = conversationIdFor(ndr.awb, apiKey);
  const now = new Date();
  await db.insert(tmsWrites).values({
    conversationId: id, awb: ndr.awb, action: "reattempt", payload: scheduled.body.next_attempt,
    idempotencyKey: ndr.ndr_id + ":reattempt", attempts: 1, updatedAt: new Date(+now - 121_000),
  });
  await runTick(now);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "pending", attempts: 1 }]);
  expect(await db.select().from(conversations)).toMatchObject([{ status: "active", lockToken: null }]);
  await clock(60_000);
  fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb: ndr.awb }));
  await runTick(now);
  expect(fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
    `/v1/shipments/${ndr.awb}/reattempt`, "/v1/ndr",
  ]);
  expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "ok", attempts: 2 }]);
});

it("defers a queued STOP recovered by a tick without losing the message", async () => {
  const [ndr] = await seed(1);
  await remaining(16);
  const id = conversationIdFor(ndr.awb, apiKey);
  await db.insert(messages).values({
    conversationId: id, role: "customer", channel: "web", text: "STOP", queuedTurn: { stop: true, takeoverVersion: 0 },
  });
  await runTick();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await db.select().from(messages)).toMatchObject([{ queuedTurn: { stop: true } }]);
  await clock(60_000);
  fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb: ndr.awb, opted_out: true }));
  await runTick();
  expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "ok", attempts: 1 }]);
  expect((await db.select().from(messages).orderBy(messages.id))[0].queuedTurn).toBeNull();
});

it.each([16, 17])("defers queued pincode checks at the reserve with %i tokens initially", async tokens => {
  vi.stubEnv("GEMINI_API_KEY", undefined);
  vi.stubEnv("GROQ_API_KEY", undefined);
  vi.stubEnv("TMS_API_KEY", undefined);
  const events = await seed(2);
  await remaining(tokens);
  for (const ndr of events) {
    await db.insert(messages).values({
      conversationId: conversationIdFor(ndr.awb, apiKey), role: "customer", channel: "web",
      text: "New address: Flat 3, Main Road near school 400013", queuedTurn: { stop: false, takeoverVersion: 0 },
    });
  }
  fetchMock.mockImplementation(async () => Response.json({ serviceable: true }));
  await runTick();
  expect(fetchMock).toHaveBeenCalledTimes(tokens - 16);
  const customers = () => db.select().from(messages).where(eq(messages.role, "customer")).orderBy(messages.id);
  expect((await customers())[1].queuedTurn).toMatchObject({ stop: false });
  await clock(60_000);
  await runTick();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[0][0]).toBe(baseUrl + "/v1/pincodes/400013");
  expect((await customers()).map(m => m.queuedTurn)).toEqual([null, null]);
});

it.each([true, false])("retries a background pincode failure for at most three ticks (recovers %s)", async recovers => {
  vi.stubEnv("TMS_API_KEY", undefined);
  const [ndr] = await seed(1);
  const conversationId = conversationIdFor(ndr.awb, apiKey);
  await db.insert(messages).values({
    conversationId, role: "customer", channel: "web", text: "New address: Flat 3, Main Road near school 400013",
    queuedTurn: { stop: false, takeoverVersion: 0 },
  });
  fetchMock.mockImplementation(async () => new Response(null, { status: 500 }));
  await runTick();
  expect(await db.select().from(messages)).toMatchObject([{ queuedTurn: { stop: false } }]);
  expect(await db.select().from(conversations)).toMatchObject([{ status: "active", lockToken: null }]);

  if (recovers) fetchMock.mockResolvedValueOnce(Response.json({ serviceable: true }));
  for (let i = 0; i < 3; i++) await runTick();
  expect(fetchMock).toHaveBeenCalledTimes(recovers ? 2 : 3);
  expect(await db.select().from(messages).orderBy(messages.id)).toMatchObject([
    { role: "customer", queuedTurn: null }, { role: "agent" },
  ]);
  expect(await db.select().from(conversations)).toMatchObject([
    { status: recovers ? "awaiting_confirmation" : "handed_off" },
  ]);
});

it("scans all 2,000 known NDRs and wraps, always starting at page 1 with at most three reads", async () => {
  const pages = feed(await seed(2_000));
  for (let i = 0; i <= 20; i++) {
    await clock(i * 20_000);
    const start = pages.length;
    expect((await runTick()).ingested).toBe(0);
    const older = 2 + (i % 20) * 2;
    expect(pages.slice(start)).toEqual(older === 40 ? [1, 40] : [1, older, older + 1]);
  }
  expect(new Set(pages).size).toBe(40);
  await db.delete(jobClaims);
  await clock(420_000);
  await runTick();
  expect(pages.slice(-3)).toEqual([1, 2, 3]);
});

it("does not let a slow poll overwrite newer cursor progress", async () => {
  const events = await seed(400);
  const pages = feed(events);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  fetchMock.mockImplementationOnce(async () => {
    started.resolve();
    await release.promise;
    return Response.json({ data: events.slice(0, 50), next_page: 2 });
  });
  const slow = ingestOpenNdrs();
  try {
    await started.promise;
    await ingestOpenNdrs();
    await ingestOpenNdrs();
    expect(pages).toEqual([1, 2, 3, 1, 4, 5]);
  } finally {
    release.resolve();
    await slow;
  }
  await ingestOpenNdrs();
  expect(pages.slice(-3)).toEqual([1, 6, 7]);
});

it("starts both fresh and older chats and advances the cursor even when every page is full", async () => {
  const events = Array.from({ length: 150 }, (_, i) => event(i));
  const pages = feed(events);
  expect(await ingestOpenNdrs()).toEqual({ started: 10 });
  events.splice(0, 50, ...Array.from({ length: 50 }, (_, i) => event(i + 150)));
  expect(await ingestOpenNdrs()).toEqual({ started: 10 });
  expect(pages).toEqual([1, 2, 1, 3]);
  const rows = await db.select({ awb: conversations.awb }).from(conversations);
  for (const first of [0, 50, 100, 150]) {
    const orders = Array.from({ length: 50 }, (_, i) => event(first + i).awb);
    expect(rows.filter(row => orders.includes(row.awb))).toHaveLength(5);
  }
});

it("fills unused older places from the first page without fetching it again", async () => {
  const known = await seed(100);
  const pages = feed([...Array.from({ length: 50 }, (_, i) => event(i + 100)), ...known]);
  expect(await ingestOpenNdrs()).toEqual({ started: 10 });
  expect(pages).toEqual([1, 2, 3]);
});

it("revisits a partial page after the chat cap and recovers from a shrinking feed", async () => {
  const events = await seed(50);
  events.push(...Array.from({ length: 15 }, (_, i) => event(i + 50)));
  const pages = feed(events);
  expect(await ingestOpenNdrs(100)).toEqual({ started: 10 });
  expect(await ingestOpenNdrs()).toEqual({ started: 5 });
  expect(pages).toEqual([1, 2, 1, 2]);
  events.push(...Array.from({ length: 100 }, () => sample));
  await ingestOpenNdrs();
  events.length = 65;
  await ingestOpenNdrs();
  await ingestOpenNdrs();
  expect(pages.slice(-4)).toEqual([1, 4, 1, 2]);
});

it("lets the ops endpoint use the reserve while counting retries in its three requests", async () => {
  await remaining(16);
  vi.stubEnv("OPS_USERS", "ops@test.dev:test-password");
  const cookie = sessionCookie + "=" + await login("ops@test.dev", "test-password");
  const pages = feed(await seed(200));
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const result = await ingest(new NextRequest("https://app.test/api/ops/ingest", { method: "POST", headers: { cookie } }));
  expect(await result.json()).toEqual({ started: 0 });
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(pages).toEqual([1, 2]);
});

it("limits previews after filtering, keeps old handoffs first and finds older matches", async () => {
  await seed(268);
  await db.update(conversations).set({ humanTakeover: true }).where(eq(conversations.awb, "Order-0000"));
  await db.update(conversations).set({ status: "handed_off" }).where(eq(conversations.awb, "Order-0001"));
  await db.update(conversations).set({ lang: "hi", brand: "Store", reasonCode: "ADDRESS_ISSUE" })
    .where(eq(conversations.awb, "Order-0002"));
  const list = await listConversations();
  expect(list.total).toBe(268);
  expect(list.conversations).toHaveLength(100);
  expect(list.conversations.slice(0, 4).map(row => row.awb)).toEqual([
    "Order-0001", "Order-0000", "Order-0267", "Order-0266",
  ]);
  expect(list.conversations.at(-1)?.awb).toBe("Order-0170");
  const active = await listConversations({ status: "active", lang: "en", brand: sample.brand });
  expect(active.total).toBe(266);
  expect(active.conversations).toHaveLength(100);
  expect(await listConversations({ q: "orDER-0002", reason: "ADDRESS_ISSUE", brand: "Store", lang: "hi" }))
    .toMatchObject({ total: 1, conversations: [{ awb: "Order-0002" }] });
  expect(await listConversations({ q: "order-0002", lang: "en" })).toEqual({
    total: 0, conversations: [], page: 1, pageSize: 100,
  });
});

it("keeps equal timestamps in stable ID order across pages and counts only matching rows past the end", async () => {
  await seed(103);
  await db.update(conversations).set({ createdAt: new Date(epoch) });
  await db.update(conversations).set({ lang: "hi" }).where(eq(conversations.awb, "Order-0000"));
  const ordered = await db.select({ id: conversations.id }).from(conversations)
    .where(eq(conversations.lang, "en")).orderBy(conversations.id);
  const first = await listConversations({ lang: "en" });
  const second = await listConversations({ lang: "en", page: 2 });
  expect(first.conversations).toHaveLength(100);
  expect(second).toMatchObject({ total: 102, page: 2, pageSize: 100 });
  expect([...first.conversations, ...second.conversations].map(row => row.id)).toEqual(ordered.map(row => row.id));
  expect(await listConversations({ lang: "en", page: 3 })).toEqual({
    total: 102, conversations: [], page: 3, pageSize: 100,
  });
});

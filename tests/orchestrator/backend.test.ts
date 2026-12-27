import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as startEval } from "@/app/api/eval/conversations/route";
import { POST as messageEval } from "@/app/api/eval/conversations/[id]/messages/route";
import { GET as readChat, POST as messageChat } from "@/app/api/chat/[token]/route";
import { GET as tick } from "@/app/api/cron/tick/route";
import { POST as webhook } from "@/app/api/webhooks/tms/route";
import { GET as listOps } from "@/app/api/ops/conversations/route";
import { GET as detailOps } from "@/app/api/ops/conversations/[id]/route";
import { POST as takeoverOps } from "@/app/api/ops/conversations/[id]/takeover/route";
import { POST as messageOps } from "@/app/api/ops/conversations/[id]/messages/route";
import { POST as demo } from "@/app/api/ops/demo-ndr/route";
import { GET as brands, PUT as editBrand } from "@/app/api/ops/brands/route";
import { POST as login } from "@/app/api/auth/login/route";
import { middleware } from "@/middleware";
import {
  agentStep, createLlmExtractor, maskPII, openingMessage, reminderMessage, writeFailedMessage,
  type AgentState, type LlmUsage,
} from "@/lib/agent";
import { decrypt, encrypt } from "@/lib/crypto";
import { setDbForTests } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {
  computeMetrics, getConversationDetail, handleCustomerMessage, ingestOpenNdrs,
  sendReminderIfDue, setTakeover, startConversation,
} from "@/lib/orchestrator";
import { listTimeline } from "@/lib/timeline";
import { TmsClient } from "@/lib/tms/client";
import byAwb from "../fixtures/tms/ndr_by_awb.json";
import ndrList from "../fixtures/tms/ndr_list.json";
import sandbox from "../fixtures/tms/sandbox_ndr_created.json";
import address from "../fixtures/tms/address_ok.json";
import scheduled from "../fixtures/tms/reattempt_ok.json";
import rejected from "../fixtures/tms/reattempt_sunday.json";
import pincode from "../fixtures/tms/pincode_ok.json";

vi.mock("@/lib/agent", () => ({
  openingMessage: vi.fn(), agentStep: vi.fn(), createLlmExtractor: vi.fn(), maskPII: vi.fn(),
  reminderMessage: vi.fn(), writeFailedMessage: vi.fn(),
}));

const pg = new PGlite();
const db = drizzle(pg, { schema });
const { conversations, messages, tmsWrites, llmUsage } = schema;
const ndr = byAwb.body.data[0];
const { awb } = ndr;
const initial: AgentState = {
  phase: "collect_slot", lang: "en", collected: {}, turns: 0, unclearCount: 0,
  reminderSent: false, optedOut: false, refusalClarified: false,
};
const action = { type: "reattempt", date: "2026-12-28", slot: "evening" } as const;
const usage: LlmUsage = { provider: "gemini", model: "test", inputTokens: 35, outputTokens: 14, costInr: 0.03 };
const fetchMock = vi.fn<typeof fetch>();
let tmsApiKey: string;

function request(body: unknown, cookie?: string, method = "POST") {
  return new NextRequest("https://app.test/", {
    method, body: JSON.stringify(body), headers: cookie ? { cookie } : undefined,
  });
}
function start() {
  return startConversation({ awb, tmsApiKey, channel: "eval" });
}
function send(conversationId: string, text = "yes") {
  return handleCustomerMessage({ conversationId, text, channel: "eval" });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeAll(async () => {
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
  await pg.exec("TRUNCATE conversations, brand_configs, tms_writes RESTART IDENTITY CASCADE");
  vi.resetAllMocks();
  tmsApiKey = randomUUID();
  vi.stubEnv("SESSION_SECRET", "a temporary test-only session secret");
  vi.stubEnv("TMS_BASE_URL", "https://tms.test");
  vi.stubEnv("TMS_API_KEY", "default-key");
  vi.stubEnv("EVAL_HOOKS_ENABLED", "true");
  vi.stubEnv("OPS_USERS", "one@test.dev:first,two@test.dev:two:password");
  vi.stubEnv("GEMINI_API_KEY", "primary");
  vi.stubEnv("GROQ_API_KEY", "secondary");
  vi.stubEnv("REMINDER_AFTER_MINUTES", "2");
  vi.stubEnv("VOICE_AFTER_MINUTES", "4");
  fetchMock.mockImplementation(async () => Response.json(byAwb.body));
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(openingMessage).mockReturnValue({ state: initial, replies: ["When can we deliver?"] });
  vi.mocked(reminderMessage).mockReturnValue("Still there?");
  vi.mocked(writeFailedMessage).mockReturnValue("An operator will help.");
  vi.mocked(maskPII).mockReturnValue({ masked: "[masked]", found: [] });
  vi.mocked(createLlmExtractor).mockReturnValue(async () => ({ intent: "confirm_yes", language: "en" }));
  vi.mocked(agentStep).mockResolvedValue({
    state: { ...initial, phase: "closed", outcome: "reattempt" },
    replies: ["Scheduled."], actions: [action], usage,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("eval and per-conversation secrets", () => {
  it("hides both eval endpoints unless explicitly enabled, even for invalid inputs", async () => {
    vi.stubEnv("EVAL_HOOKS_ENABLED", "1");
    expect((await startEval(request({}))).status).toBe(404);
    expect((await messageEval(request({ text: "hello" }), params("x"))).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.stubEnv("EVAL_HOOKS_ENABLED", "true");
    expect((await startEval(request({ awb }))).status).toBe(400);
    expect((await messageEval(request({ text: " " }), params("x"))).status).toBe(400);
  });

  it("returns exactly the eval envelope and reuses one conversation and opening", async () => {
    const response = await startEval(request({ awb, tms_api_key: tmsApiKey }));
    expect(response.status).toBe(200);
    const again = await start();
    expect(await response.json()).toEqual({
      conversation_id: again.conversationId, messages: [{ text: "When can we deliver?" }],
    });
    const [row] = await db.select().from(conversations);
    expect(again.token).toBe(row.token);
    expect(row.ndr).toEqual(ndr);
    expect(row.tmsKeyEnc).not.toContain(tmsApiKey);
    expect(decrypt(row.tmsKeyEnc)).toBe(tmsApiKey);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(openingMessage).toHaveBeenCalledWith(expect.objectContaining({
      awb, ndrId: ndr.ndr_id, preferredLanguage: null, firstName: "Test", city: ndr.address.city,
    }), undefined);
    expect((await listTimeline({ awb })).map(e => e.type)).toEqual(["ndr_received", "message_sent"]);
    expect(await db.select().from(messages)).toHaveLength(1);
  });

  it("deduplicates concurrent starts but separates the same AWB under another key", async () => {
    const [a, b] = await Promise.all([start(), start()]);
    expect(a).toEqual(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const other = await startConversation({ awb, tmsApiKey: "other", channel: "web" });
    expect(other.conversationId).not.toBe(a.conversationId);
    expect(other.token).not.toBe(a.token);
    expect(await db.select().from(messages)).toHaveLength(2);
    expect(await listTimeline({ awb, conversationId: a.conversationId })).toHaveLength(2);
  });

  it("uses random nonces and rejects a modified encrypted credential", () => {
    const first = encrypt(tmsApiKey);
    expect(encrypt(tmsApiKey)).not.toBe(first);
    const modified = Buffer.from(first, "base64url");
    modified[modified.length - 1] ^= 1;
    expect(() => decrypt(modified.toString("base64url"))).toThrow();
  });
});

describe("agent turns", () => {
  it("commits the journal and completes both writes in order before returning or saving any reply", async () => {
    const { conversationId } = await start();
    vi.mocked(agentStep).mockResolvedValueOnce({
      state: { ...initial, outcome: "address_update", phase: "closed" },
      replies: ["Corrected.", "Scheduled."],
      actions: [{ type: "address", ...address.body.address }, action], usage,
    });
    const observations: { texts: string[]; writes: string[] }[] = [];
    fetchMock.mockImplementation(async url => {
      const history = await db.select().from(messages).orderBy(messages.id);
      const journal = await db.select().from(tmsWrites).orderBy(tmsWrites.action);
      observations.push({
        texts: history.map(m => m.text),
        writes: journal.map(row => `${row.action}:${row.status}:${row.attempts}`),
      });
      const body = String(url).endsWith("/address") ? address.body : scheduled.body;
      return Response.json({ ...body, awb });
    });
    const response = await messageEval(request({ text: "yes" }), params(conversationId));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ messages: [{ text: "Corrected." }, { text: "Scheduled." }] });
    const texts = ["When can we deliver?", "yes"];
    expect(observations).toEqual([
      { texts, writes: ["address:pending:1"] },
      { texts, writes: ["address:ok:1", "reattempt:pending:1"] },
    ]);
    const calls = fetchMock.mock.calls.map(([url, init]) => [
      String(url).split("/").pop(), new Headers(init?.headers).get("Idempotency-Key"),
    ]);
    expect(calls).toEqual([
      [`ndr?awb=${awb}`, null], ["address", `${ndr.ndr_id}:address`], ["reattempt", `${ndr.ndr_id}:reattempt`],
    ]);
    for (const [, init] of fetchMock.mock.calls) {
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${tmsApiKey}`);
    }
    const detail = await getConversationDetail(conversationId);
    expect(detail.conversation.status).toBe("resolved");
    expect(detail.conversation.outcome).toBe("address_update");
    expect(detail.conversation.resolvedAt).toBeInstanceOf(Date);
    expect(detail.timeline.map(e => e.type)).toEqual([
      "ndr_received", "message_sent", "message_received", "outcome_extracted",
      "tms_write_attempt", "tms_write_ok", "tms_write_attempt", "tms_write_ok", "message_sent", "message_sent",
    ]);
    expect(detail.conversation).not.toHaveProperty("tmsKeyEnc");
    expect(JSON.stringify(detail.timeline)).not.toContain(ndr.customer.phone);
    expect((await start()).messages).toEqual([{ text: texts[0] }]);
  });

  it("records transient failures and retries using the durable key", async () => {
    const { conversationId } = await start();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ ...scheduled.body, awb }));
    await send(conversationId);
    expect(await db.select().from(tmsWrites)).toMatchObject([{
      idempotencyKey: `${ndr.ndr_id}:reattempt`, attempts: 2, status: "ok", lastError: null,
    }]);
    expect((await listTimeline({ conversationId })).map(e => e.type)).toContain("tms_write_retry");
  });

  it.each(["failed", "unknown"])("hands off a %s write without a success reply", async status => {
    const { conversationId } = await start();
    if (status === "failed") {
      fetchMock.mockResolvedValueOnce(Response.json(rejected.body, { status: rejected.status }));
    } else {
      vi.spyOn(TmsClient.prototype, "write").mockResolvedValueOnce({ status: "unknown" });
    }
    expect(await send(conversationId)).toEqual({ messages: [{ text: "An operator will help." }] });
    expect(writeFailedMessage).toHaveBeenCalledWith("en");
    const detail = await getConversationDetail(conversationId);
    expect(detail.conversation).toMatchObject({
      status: "handed_off", outcome: "handoff", resolvedAt: null, agentState: { phase: "handed_off", outcome: "handoff" },
    });
    expect(detail.messages.map(m => m.text)).not.toContain("Scheduled.");
    expect(detail.timeline.map(e => e.type)).toContain(`tms_write_${status}`);
    expect(await db.select().from(tmsWrites)).toMatchObject([{
      status, lastError: status === "failed" ? "BAD_DATE" : "UNCONFIRMED",
    }]);
    expect(await send(conversationId)).toEqual({ messages: [] });
    expect(agentStep).toHaveBeenCalledTimes(1);
  });

  it("stores incoming messages during takeover without invoking the agent", async () => {
    const { conversationId } = await start();
    await setTakeover(conversationId, true);
    expect(await send(conversationId, "hello")).toEqual({ messages: [] });
    expect(agentStep).not.toHaveBeenCalled();
    expect(createLlmExtractor).not.toHaveBeenCalled();
    const detail = await getConversationDetail(conversationId);
    expect(detail.messages[1]).toMatchObject({ role: "customer", text: "hello" });
    expect(detail.conversation.lastCustomerAt).toBeInstanceOf(Date);
    await setTakeover(conversationId, false);
    expect((await listTimeline({ conversationId })).map(e => e.type).slice(-3))
      .toEqual(["takeover_on", "message_received", "takeover_off"]);
  });

  it("does not begin a write after an operator takes over during extraction", async () => {
    const { conversationId } = await start();
    vi.mocked(agentStep).mockImplementationOnce(async () => {
      await setTakeover(conversationId, true);
      return {
        state: { ...initial, phase: "closed", outcome: "reattempt" },
        replies: ["Scheduled."], actions: [action], usage,
      };
    });
    expect(await send(conversationId)).toEqual({ messages: [] });
    expect(await db.select().from(tmsWrites)).toHaveLength(0);
    expect((await getConversationDetail(conversationId)).conversation.status).toBe("active");
  });

  it("records an in-flight write but leaves the reply to the operator after takeover", async () => {
    const { conversationId } = await start();
    fetchMock.mockImplementationOnce(async () => {
      await setTakeover(conversationId, true);
      return Response.json({ ...scheduled.body, awb });
    });
    expect(await send(conversationId)).toEqual({ messages: [] });
    expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "ok" }]);
    const detail = await getConversationDetail(conversationId);
    expect(detail.messages.map(m => m.role)).toEqual(["agent", "customer"]);
    expect(detail.conversation).toMatchObject({ humanTakeover: true, status: "resolved" });
  });

  it("feeds the previous turn's committed state to an overlapping customer message", async () => {
    const { conversationId } = await start();
    vi.mocked(agentStep).mockResolvedValueOnce({
      state: { ...initial, phase: "confirm_slot", pending: action },
      replies: ["Confirm?"], actions: [],
    });
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb }));
    await Promise.all([send(conversationId, "tomorrow evening"), send(conversationId)]);
    expect(vi.mocked(agentStep).mock.calls[1][0]).toMatchObject({ phase: "confirm_slot", pending: action });
    const detail = await getConversationDetail(conversationId);
    expect(detail.messages.map(m => m.text)).toEqual([
      "When can we deliver?", "tomorrow evening", "Confirm?", "yes", "Scheduled.",
    ]);
  });

  it("masks extraction, checks serviceability with the conversation key and saves usage once", async () => {
    const { conversationId } = await start();
    const extract = vi.fn(async () => ({ intent: "provide_address" as const, language: "hi" as const, usage }));
    vi.mocked(createLlmExtractor).mockReturnValueOnce(extract);
    const ctx = { phase: initial.phase, lang: initial.lang, reasonCode: "ADDRESS_ISSUE" as const, today: "2026-12-28" };
    vi.mocked(agentStep).mockImplementationOnce(async (state, _, text, deps) => {
      const result = await deps.extract(text, ctx);
      expect(await deps.checkPincode("400013")).toEqual({ serviceable: true });
      return {
        state: { ...state, lang: result.language, phase: "confirm_address" },
        replies: ["Confirm?"], actions: [], usage: result.usage,
      };
    });
    fetchMock.mockResolvedValueOnce(Response.json(pincode.body));
    await send(conversationId, "private text");
    expect(maskPII).toHaveBeenCalledWith("private text");
    expect(createLlmExtractor).toHaveBeenCalledWith({ geminiKey: "primary", groqKey: "secondary" });
    expect(extract).toHaveBeenCalledWith("[masked]", ctx);
    expect(fetchMock.mock.calls[1][0]).toBe("https://tms.test/v1/pincodes/400013");
    expect(new Headers(fetchMock.mock.calls[1][1]?.headers).get("authorization")).toBe(`Bearer ${tmsApiKey}`);
    expect(await db.select().from(llmUsage)).toMatchObject([{ ...usage, costInr: "0.03", conversationId }]);
    expect((await getConversationDetail(conversationId)).conversation).toMatchObject({
      lang: "hi", status: "awaiting_confirmation", outcome: null,
    });
  });

  it("persists opt-out and sends no more messages", async () => {
    const { conversationId } = await start();
    vi.mocked(agentStep).mockResolvedValueOnce({
      state: { ...initial, phase: "closed", optedOut: true, outcome: "opt_out" },
      actions: [{ type: "opt_out" }], replies: ["Stopped."],
    });
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb, opted_out: true }));
    expect(await send(conversationId, "stop")).toEqual({ messages: [{ text: "Stopped." }] });
    expect(await send(conversationId, "more")).toEqual({ messages: [] });
    expect(agentStep).toHaveBeenCalledTimes(1);
    expect((await getConversationDetail(conversationId)).conversation.status).toBe("opted_out");
  });
});

describe("reminders and reporting", () => {
  it("claims one reminder across ticks, reports voice due without starting a call, and polls ingest", async () => {
    const { conversationId } = await start();
    const now = new Date();
    const contact = new Date(now.getTime() - 5 * 60_000);
    await db.update(conversations).set({ firstContactAt: contact });
    expect(await sendReminderIfDue(conversationId, new Date(+contact + 119_999))).toBe(false);
    const reminder = () => sendReminderIfDue(conversationId, new Date(+contact + 120_000));
    expect((await Promise.all([reminder(), reminder()])).sort()).toEqual([false, true]);
    vi.stubEnv("CRON_SECRET", "cron");
    expect((await tick(new Request("https://app.test"))).status).toBe(401);
    fetchMock.mockResolvedValueOnce(Response.json({ data: [], next_page: null }));
    const response = await tick(new Request("https://app.test", { headers: { Authorization: "Bearer cron" } }));
    expect(await response.json()).toEqual({ reminders: 0, voiceDue: [conversationId], ingested: 0 });
    expect(fetchMock.mock.calls[1][0]).toContain("status=open");
    const detail = await getConversationDetail(conversationId);
    expect(detail.conversation.voiceCallAt).toBeNull();
    expect(detail.conversation.agentState.reminderSent).toBe(true);
    expect(detail.timeline.some(e => e.type === "voice_call_started")).toBe(false);
    expect(detail.messages.map(m => m.text)).toEqual(["When can we deliver?", "Still there?"]);
  });

  it("skips reminders in takeover and after a customer reply", async () => {
    const { conversationId } = await start();
    const now = new Date(Date.now() + 20 * 60_000);
    await setTakeover(conversationId, true);
    expect(await sendReminderIfDue(conversationId, now)).toBe(false);
    await send(conversationId);
    await setTakeover(conversationId, false);
    expect(await sendReminderIfDue(conversationId, now)).toBe(false);
    expect(reminderMessage).not.toHaveBeenCalled();
  });

  it("uses the median from first contact and all usage cost per rescue, including unsuccessful turns", async () => {
    expect(await computeMetrics()).toMatchObject({
      contacted: 0, resolved: 0, rescuedPct: 0, medianMinutesToResolve: 0, costPerRescueInr: 0,
    });
    const firstContactAt = new Date("2026-12-27T12:00:00Z");
    for (const minutes of [1, 3, 8, 100, null]) {
      const { conversationId } = await startConversation({ awb, tmsApiKey: randomUUID(), channel: "web" });
      await db.update(conversations).set({
        firstContactAt, status: minutes ? "resolved" : "rto",
        resolvedAt: minutes ? new Date(+firstContactAt + minutes * 60_000) : null,
      }).where(eq(conversations.id, conversationId));
      await db.insert(llmUsage).values({ ...usage, conversationId, costInr: "0.04" });
    }
    expect(await computeMetrics()).toEqual({
      contacted: 5, resolved: 4, rescuedPct: 80, medianMinutesToResolve: 5.5, costPerRescueInr: 0.05,
      byStatus: { resolved: 4, rto: 1 }, byReason: { [ndr.reason_code]: 5 },
    });
  });
});

async function opsCookie() {
  const session = await login(request({ email: "two@test.dev", password: "two:password" }));
  expect(session.status).toBe(200);
  const header = session.headers.get("set-cookie")!;
  expect(header).toMatch(/HttpOnly/i);
  return header.split(";")[0];
}

describe("HTTP surfaces", () => {
  it("protects ops and console, validates sessions and clears the cookie on logout", async () => {
    const { POST: logout } = await import("@/app/api/auth/logout/route");
    expect((await login(request({ email: "two@test.dev", password: "wrong" }))).status).toBe(401);
    const anonymous = new NextRequest("https://app.test/api/ops/conversations");
    expect((await middleware(anonymous)).status).toBe(401);
    expect((await listOps(anonymous)).status).toBe(401);
    const redirect = await middleware(new NextRequest("https://app.test/console"));
    expect(redirect.headers.get("location")).toBe("https://app.test/login");
    const cookie = await opsCookie();
    const auth = new NextRequest(anonymous, { headers: { cookie } });
    expect((await middleware(auth)).headers.get("x-middleware-next")).toBe("1");
    expect((await listOps(auth)).status).toBe(200);
    expect((await listOps(new NextRequest(anonymous, { headers: { cookie: cookie + "bad" } }))).status).toBe(401);
    expect((await logout()).headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("filters ops results and delivers manual replies to token chat without disclosing keys or customer details", async () => {
    const cookie = await opsCookie();
    const { conversationId, token } = await start();
    const ctx = params(conversationId);
    const tokenContext = { params: Promise.resolve({ token }) };
    const opsGet = (query: string) => new NextRequest(`https://app.test/api/ops/conversations?${query}`, { headers: { cookie } });
    const query = `status=active&reason=${ndr.reason_code}&brand=${ndr.brand}&lang=en&q=cust`;
    const list = await listOps(opsGet(query));
    expect(await list.json()).toMatchObject({ conversations: [{ id: conversationId }] });
    expect(await (await listOps(opsGet("status=rto"))).json()).toEqual({ conversations: [] });
    expect((await takeoverOps(request({ on: true }, cookie), ctx)).status).toBe(200);
    const customer = await messageChat(request({ text: "Hello" }), tokenContext);
    expect(await customer.json()).toEqual({ messages: [] });
    expect((await messageOps(request({ text: "Hi there" }, cookie), ctx)).status).toBe(200);
    const detail = await (await detailOps(opsGet(""), ctx)).json();
    expect(detail.conversation).not.toHaveProperty("tmsKeyEnc");
    expect(detail.messages[2]).toMatchObject({ role: "ops", text: "Hi there" });
    const chat = await (await readChat(request({}), tokenContext)).json();
    expect(chat.conversation).not.toHaveProperty("ndr");
    expect(chat.conversation).not.toHaveProperty("tmsKeyEnc");
    expect(chat.conversation).not.toHaveProperty("agentState");
    expect(chat.messages[2]).toMatchObject({ role: "ops", text: "Hi there" });
    expect((await readChat(request({}), { params: Promise.resolve({ token: "wrong" }) })).status).toBe(404);
  });

  it("upserts brand configuration and uses it when creating a sandbox demo and link", async () => {
    const cookie = await opsCookie();
    vi.stubEnv("PUBLIC_BASE_URL", "https://chat.test");
    const config = { brand: sandbox.body.brand, tone: "formal", languages: ["hi"], allowedActions: ["reattempt"] };
    expect((await editBrand(request(config, cookie, "PUT"))).status).toBe(200);
    expect(await (await brands(new NextRequest("https://app.test", { headers: { cookie } }))).json())
      .toMatchObject({ brands: [config] });
    fetchMock.mockResolvedValueOnce(Response.json(sandbox.body, { status: 201 }));
    const response = await demo(request({ reason_code: sandbox.body.reason_code, language: "hi" }, cookie));
    const [created] = await db.select().from(conversations);
    expect(await response.json()).toEqual({ conversationId: created.id, chatUrl: `https://chat.test/c/${created.token}` });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("https://tms.test/v1/sandbox/ndr");
    expect(openingMessage).toHaveBeenCalledWith(expect.objectContaining({ preferredLanguage: "hi" }), expect.objectContaining(config));
  });

  it("starts from verified webhook data and polls past known shipments without exceeding the cap", async () => {
    const event = { event: "ndr.created", data: { awb } };
    expect((await webhook(request(event))).status).toBe(200);
    expect((await webhook(request(event))).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const next = Array.from({ length: 15 }, (_, i) => ({
      ...ndrList.body.data[1], ndr_id: `ndr-${i}`, awb: `new-${i}`,
    }));
    fetchMock.mockResolvedValueOnce(Response.json({ data: [ndr], next_page: 2 }))
      .mockResolvedValueOnce(Response.json({ data: next, next_page: null }));
    expect(await ingestOpenNdrs(100)).toEqual({ started: 10 });
    expect(fetchMock.mock.calls[2][0]).toContain("page=2");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(await db.select().from(conversations)).toHaveLength(11);
  });
});

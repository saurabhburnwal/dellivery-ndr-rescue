import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { after, NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as startEval } from "@/app/api/eval/conversations/route";
import { POST as messageEval } from "@/app/api/eval/conversations/[id]/messages/route";
import { GET as readChat, POST as messageChat } from "@/app/api/chat/[token]/route";
import { POST as callChat } from "@/app/api/chat/[token]/call/route";
import { POST as callOps } from "@/app/api/ops/conversations/[id]/call/route";
import { POST as remindOps } from "@/app/api/ops/conversations/[id]/remind/route";
import { POST as startTwilio } from "@/app/api/voice/twilio/start/route";
import { GET as tick } from "@/app/api/cron/tick/route";
import { POST as webhook } from "@/app/api/webhooks/tms/route";
import { GET as listOps } from "@/app/api/ops/conversations/route";
import { GET as detailOps } from "@/app/api/ops/conversations/[id]/route";
import { GET as shipmentOps } from "@/app/api/ops/conversations/[id]/shipment/route";
import { POST as takeoverOps } from "@/app/api/ops/conversations/[id]/takeover/route";
import { POST as closeOps } from "@/app/api/ops/conversations/[id]/close/route";
import { POST as messageOps } from "@/app/api/ops/conversations/[id]/messages/route";
import { POST as demo } from "@/app/api/ops/demo-ndr/route";
import { GET as brands, PUT as editBrand } from "@/app/api/ops/brands/route";
import { POST as login } from "@/app/api/auth/login/route";
import { middleware } from "@/middleware";
import {
  agentStep, createLlmExtractor, maskPII, openingMessage, reminderMessage, writeFailedMessage,
  type AgentState, type LlmUsage,
} from "@/lib/agent";
import { conversationIdFor, decrypt, encrypt, webhookSignature } from "@/lib/crypto";
import { setDbForTests } from "@/lib/db";
import { withLease } from "@/lib/db/lease";
import * as schema from "@/lib/db/schema";
import {
  computeMetrics, getConversationDetail, handleCustomerMessage, ingestOpenNdrs, listConversations,
  sendReminderIfDue, setTakeover, startConversation, runTick, tickIfDue,
} from "@/lib/orchestrator";
import { listTimeline } from "@/lib/timeline";
import { pauseBucket, takeToken } from "@/lib/tms/bucket";
import { TmsClient } from "@/lib/tms/client";
import * as tms from "@/lib/tms/client";
import { browserCall } from "@/lib/voice/calls";
import byAwb from "../fixtures/tms/ndr_by_awb.json";
import ndrList from "../fixtures/tms/ndr_list.json";
import sandbox from "../fixtures/tms/sandbox_ndr_created.json";
import address from "../fixtures/tms/address_ok.json";
import scheduled from "../fixtures/tms/reattempt_ok.json";
import shipment from "../fixtures/tms/shipment_after_reattempt.json";
import rejected from "../fixtures/tms/reattempt_sunday.json";
import pincode from "../fixtures/tms/pincode_ok.json";

vi.mock("next/server", async importOriginal => ({
  ...await importOriginal<typeof import("next/server")>(), after: vi.fn(),
}));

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
  await pg.exec("TRUNCATE conversations, brand_configs, tms_writes, job_claims, tms_buckets, login_failures RESTART IDENTITY CASCADE");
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
    expect((await getConversationDetail(a.conversationId)).timeline.map(e => e.conversationId))
      .toEqual([a.conversationId, a.conversationId]);
  });

  it("uses random nonces and rejects a modified encrypted credential", () => {
    const first = encrypt(tmsApiKey);
    expect(encrypt(tmsApiKey)).not.toBe(first);
    const modified = Buffer.from(first, "base64url");
    modified[modified.length - 1] ^= 1;
    expect(() => decrypt(modified.toString("base64url"))).toThrow();
  });
});

describe("later delivery attempts", () => {
  const next = { ...ndr, ndr_id: "NDR-second", attempt_no: ndr.attempt_no + 1 };
  const snapshot = () => Response.json({ data: [{ ...ndr, status: "closed" }, next], next_page: null });

  it.each([true, false])("STOP on either attempt closes both before the POST, only for this tenant (older: %s)", async older => {
    const first = await start();
    await db.update(conversations).set({ status: "resolved", outcome: "reattempt" });
    fetchMock.mockResolvedValueOnce(snapshot());
    const second = await startConversation({ awb, tmsApiKey, channel: "web" });
    const other = await startConversation({ awb, tmsApiKey: randomUUID(), channel: "web" });
    expect((await browserCall(second.conversationId, "ring")).incomingCall).toBeTruthy();
    const real = await vi.importActual<typeof import("@/lib/agent")>("@/lib/agent");
    vi.mocked(agentStep).mockImplementation(real.agentStep);
    const source = older ? first : second;
    const sibling = older ? second : first;
    const write = vi.spyOn(TmsClient.prototype, "write").mockImplementationOnce(async () => {
      expect((await getConversationDetail(sibling.conversationId)).conversation).toMatchObject({
        status: "opted_out", optedOut: true, agentState: { optedOut: true },
      });
      expect(await db.select().from(schema.voiceCalls)).toMatchObject([{ status: "ended" }]);
      return { status: "ok", shipment: { ...scheduled.body, awb, opted_out: true } };
    });
    expect((await send(source.conversationId, "STOP")).status).toBe("opted_out");
    expect((await send(sibling.conversationId, "STOP")).messages).toEqual([]);
    expect((await send(second.conversationId, "yes")).messages).toEqual([]);
    expect(write).toHaveBeenCalledOnce();
    expect(await db.select().from(tmsWrites)).toMatchObject([{ action: "opt_out", status: "ok" }]);
    expect((await getConversationDetail(first.conversationId)).conversation.outcome).toBe("reattempt");
    expect((await browserCall(second.conversationId, "ring")).incomingCall).toBeNull();
    const later = new Date(Date.now() + 180_000);
    expect(await sendReminderIfDue(second.conversationId, later)).toBe(false);
    expect(await sendReminderIfDue(other.conversationId, later)).toBe(true);
    expect((await getConversationDetail(other.conversationId)).conversation).toMatchObject({
      optedOut: false, status: "active",
    });
  });

  it("STOP covers the customer's other shipments from the feed, but not sandbox chats that share a number", async () => {
    tmsApiKey = "default-key";
    const chat = async (id: string, channel: "web" | "eval", phone = ndr.customer.phone, name = ndr.customer.name) => {
      const event = { ...ndr, awb: id, ndr_id: "NDR-" + id, customer: { ...ndr.customer, phone, name } };
      fetchMock.mockResolvedValueOnce(Response.json({ data: [event], next_page: null }));
      return startConversation({ awb: id, tmsApiKey, channel });
    };
    const first = await chat(awb, "web");
    const second = await chat("AWB-second", "web");
    const others = [
      await chat("AWB-eval", "eval"), await chat("AWB-demo", "web", ndr.customer.phone, "Demo Customer"),
      await chat("AWB-neighbour", "web", "9000000001"),
    ];
    const real = await vi.importActual<typeof import("@/lib/agent")>("@/lib/agent");
    vi.mocked(agentStep).mockImplementation(real.agentStep);
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb, opted_out: true }));
    await send(first.conversationId, "STOP");
    const state = async (id: string) => (await getConversationDetail(id)).conversation.optedOut;
    expect(await state(second.conversationId)).toBe(true);
    expect(await Promise.all(others.map(other => state(other.conversationId)))).toEqual([false, false, false]);
    await expect(chat("AWB-third", "web")).rejects.toThrow("not found");
    expect((await chat("AWB-new-eval", "eval")).messages).toHaveLength(1);
  });

  it.each(["poll", "webhook", "eval"])("starts a new chat only once from %s after a booking", async source => {
    tmsApiKey = "default-key";
    const first = await start();
    expect(first.conversationId).toBe(conversationIdFor(awb, tmsApiKey));
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb }));
    await send(first.conversationId);
    expect(await start()).toEqual(first);

    fetchMock.mockImplementation(async () => snapshot());
    vi.mocked(openingMessage).mockReturnValue({ state: initial, replies: ["Another attempt?"] });
    if (source === "poll") {
      expect(await ingestOpenNdrs()).toEqual({ started: 1 });
    } else if (source === "webhook") {
      const response = await webhook(new Request(`https://app.test/api/webhooks/tms?sig=${webhookSignature()}`, {
        method: "POST", body: JSON.stringify({ event: "ndr.created", awb }),
      }));
      expect(response.status).toBe(200);
    } else {
      const response = await startEval(request({ awb, tms_api_key: tmsApiKey }));
      expect(await response.json()).toMatchObject({ messages: [{ text: "Another attempt?" }] });
    }
    const rows = await db.select().from(conversations);
    expect(rows).toHaveLength(2);
    const second = rows.find(row => row.ndrId === next.ndr_id)!;
    expect(second).toMatchObject({ status: "active", ndr: next, channel: source === "eval" ? "eval" : "web" });
    expect(second.id).not.toBe(first.conversationId);
    expect(second.token).not.toBe(first.token);
    const detail = await getConversationDetail(second.id);
    expect(detail.timeline.filter(e => e.type === "ndr_received").map(e => e.data.ndrId))
      .toEqual([ndr.ndr_id, next.ndr_id]);
    expect(detail.messages).toMatchObject([{ text: "Another attempt?" }]);
    expect(await start()).toEqual({
      conversationId: second.id, token: second.token, messages: [{ text: "Another attempt?" }],
    });
    expect(await ingestOpenNdrs()).toEqual({ started: 0 });
    expect((await getConversationDetail(first.conversationId)).conversation).toMatchObject({
      ndrId: ndr.ndr_id, status: "resolved", token: first.token,
    });
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb }));
    await send(second.id);
    expect((await start()).conversationId).toBe(second.id);
    const writes = await db.select().from(tmsWrites);
    expect(writes.map(w => w.idempotencyKey).sort()).toEqual([`${ndr.ndr_id}:reattempt`, `${next.ndr_id}:reattempt`].sort());
    expect(openingMessage).toHaveBeenCalledTimes(2);
  });

  it("a repeat STOP on a previously isolated opt-out interrupts a newer turn before it writes", async () => {
    const first = await start();
    await db.update(conversations).set({ status: "closed" });
    fetchMock.mockResolvedValueOnce(snapshot());
    const second = await startConversation({ awb, tmsApiKey, channel: "web" });
    // Simulate a STOP saved by the old code on just the first attempt.
    await db.update(conversations).set({ status: "opted_out", optedOut: true })
      .where(eq(conversations.id, first.conversationId));
    vi.mocked(agentStep).mockImplementationOnce(async () => {
      await send(first.conversationId, "STOP");
      return { state: { ...initial, phase: "closed", outcome: "reattempt" }, replies: ["Booked"], actions: [action] };
    });
    expect(await send(second.conversationId)).toMatchObject({ status: "opted_out", messages: [] });
    expect(await db.select().from(tmsWrites)).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(["POST", "GET"])("closes both attempts without retry when %s shows an opt-out but no booking", async method => {
    vi.stubEnv("TMS_API_KEY", undefined);
    const first = await start();
    await db.update(conversations).set({ status: "closed" });
    fetchMock.mockResolvedValueOnce(snapshot());
    const second = await start();
    const unchanged = { ...scheduled.body, awb, next_attempt: null };
    if (method === "GET") fetchMock.mockResolvedValueOnce(Response.json(unchanged));
    fetchMock.mockResolvedValueOnce(Response.json({ ...unchanged, opted_out: true, timeline: [] }));
    expect(await send(second.conversationId)).toMatchObject({ status: "opted_out", messages: [] });
    expect((await getConversationDetail(first.conversationId)).conversation.optedOut).toBe(true);
    await runTick(new Date(Date.now() + 180_000));
    expect(await db.select().from(tmsWrites)).toMatchObject([{
      action: "reattempt", attempts: 1, status: "failed", lastError: "OPTED_OUT",
    }]);
    expect(fetchMock).toHaveBeenCalledTimes(method === "GET" ? 4 : 3);
  });

  it("reuses the winning opening when a poll starts the next attempt during an eval lookup", async () => {
    tmsApiKey = "default-key";
    const first = await start();
    await db.update(conversations).set({ status: "closed" });
    fetchMock.mockImplementationOnce(async () => {
      expect(await ingestOpenNdrs()).toEqual({ started: 1 });
      return snapshot();
    }).mockResolvedValueOnce(snapshot());
    const second = await start();
    expect(second.conversationId).not.toBe(first.conversationId);
    expect(await start()).toEqual(second);
    expect(await db.select().from(messages)).toHaveLength(2);
  });

  it("does not restart active or opted-out chats or start a closed NDR", async () => {
    tmsApiKey = "default-key";
    const first = await start();
    fetchMock.mockImplementation(async () => snapshot());
    expect(await ingestOpenNdrs()).toEqual({ started: 0 });
    expect(await start()).toEqual(first);
    await db.update(conversations).set({ status: "resolved" });
    fetchMock.mockResolvedValueOnce(Response.json({ data: [{ ...next, status: "closed" }], next_page: null }));
    expect(await start()).toEqual(first);
    await db.update(conversations).set({ status: "opted_out", optedOut: true });
    expect(await ingestOpenNdrs()).toEqual({ started: 0 });
    expect(await start()).toEqual(first);
    expect(await db.select().from(conversations)).toHaveLength(1);
  });

  it("keeps late replies and uncertain writes on older attempts from changing the next delivery", async () => {
    const first = await start();
    await db.update(conversations).set({ status: "no_reply" });
    fetchMock.mockResolvedValueOnce(Response.json({ data: [ndr, next], next_page: null }));
    const second = await start();
    expect(second.conversationId).not.toBe(first.conversationId);
    expect(await send(first.conversationId, "tomorrow")).toMatchObject({ messages: [], status: "no_reply" });
    expect(agentStep).not.toHaveBeenCalled();

    vi.spyOn(TmsClient.prototype, "write").mockResolvedValueOnce({ status: "unknown" });
    expect((await send(second.conversationId)).status).toBe("handed_off");
    fetchMock.mockResolvedValueOnce(Response.json({
      data: [{ ...next, ndr_id: "NDR-third", attempt_no: next.attempt_no + 1 }], next_page: null,
    }));
    const third = await start();
    expect(third.conversationId).not.toBe(second.conversationId);
    vi.stubEnv("TMS_API_KEY", undefined);
    await runTick(new Date(Date.now() + 121_000));
    expect(TmsClient.prototype.write).toHaveBeenCalledOnce();
    expect(await db.select().from(tmsWrites)).toMatchObject([{
      conversationId: second.conversationId, status: "unknown", lastError: "NDR_SUPERSEDED",
    }]);
  });
});

describe("agent turns", () => {
  it.each(["९८७६५४३२१०", "௯௮௭௬௫௪௩௨௧௦", "೯೮೭೬೫೪೩೨೧೦"])("masks Indic phones and the previous surname (%s)", async phone => {
    const { conversationId } = await start();
    await db.update(conversations).set({ agentState: { ...initial, lastAgentMessage: "Ask Customer to confirm." } });
    const real = await vi.importActual<typeof import("@/lib/agent")>("@/lib/agent");
    vi.mocked(agentStep).mockImplementationOnce(real.agentStep);
    vi.mocked(maskPII).mockImplementation(real.maskPII);
    const extract = vi.fn(async () => ({ intent: "unclear", language: "hi" } as const));
    vi.mocked(createLlmExtractor).mockReturnValueOnce(extract);
    await send(conversationId, `मेरा नंबर ${phone} है`);
    expect(extract).toHaveBeenCalledWith("मेरा नंबर [PHONE] है",
      expect.objectContaining({ lastAgentMessage: "Ask [NAME] to confirm." }));
  });

  it("passes the full NDR name for masking and the first name for greetings", async () => {
    const customer = { ...ndr.customer, name: "  Anu Devi Kumar  " };
    fetchMock.mockResolvedValueOnce(Response.json({ data: [{ ...ndr, customer }], next_page: null }));
    const { conversationId } = await start();
    const real = await vi.importActual<typeof import("@/lib/agent")>("@/lib/agent");
    vi.mocked(agentStep).mockImplementationOnce(real.agentStep);
    vi.mocked(maskPII).mockImplementationOnce(real.maskPII);
    const extract = vi.fn(async () => ({ intent: "provide_slot", language: "en" } as const));
    vi.mocked(createLlmExtractor).mockReturnValueOnce(extract);
    await send(conversationId, "Ask Kumar tomorrow");
    const names = { fullName: "Anu Devi Kumar", firstName: "Anu" };
    expect(vi.mocked(openingMessage).mock.calls[0][0]).toMatchObject(names);
    expect(vi.mocked(agentStep).mock.calls[0][1]).toMatchObject(names);
    expect(extract).toHaveBeenCalledWith("Ask [NAME] tomorrow", expect.anything());
  });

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
    fetchMock.mockResolvedValueOnce(Response.json(byAwb.body));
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
    expect(await send(conversationId)).toMatchObject({ messages: [{ text: "An operator will help." }] });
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
    expect(await send(conversationId)).toMatchObject({ messages: [] });
    expect(agentStep).toHaveBeenCalledTimes(1);
  });

  it("stores incoming messages during takeover without invoking the agent", async () => {
    const { conversationId } = await start();
    await setTakeover(conversationId, true);
    expect(await send(conversationId, "hello")).toMatchObject({ messages: [] });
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
    expect(await send(conversationId)).toMatchObject({ messages: [] });
    expect(await db.select().from(tmsWrites)).toHaveLength(0);
    expect((await getConversationDetail(conversationId)).conversation.status).toBe("active");
  });

  it("records an in-flight write but leaves the reply to the operator after takeover", async () => {
    const { conversationId } = await start();
    fetchMock.mockImplementationOnce(async () => {
      await setTakeover(conversationId, true);
      return Response.json({ ...scheduled.body, awb });
    });
    expect(await send(conversationId)).toMatchObject({ messages: [] });
    expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "ok" }]);
    const detail = await getConversationDetail(conversationId);
    expect(detail.messages.map(m => m.role)).toEqual(["agent", "customer"]);
    expect(detail.conversation).toMatchObject({ humanTakeover: true, status: "resolved" });
  });

  it.each(["web", "eval"] as const)("rejects a typed yes saved before the read-back on %s, including on retry", async channel => {
    const { conversationId } = await startConversation({ awb, tmsApiKey, channel });
    const sendTurn = (text: string, clientId?: string) => handleCustomerMessage({ conversationId, text, channel, clientId });
    const earlyId = randomUUID();
    vi.mocked(agentStep).mockResolvedValueOnce({
      state: { ...initial, phase: "confirm_slot", pending: action },
      replies: ["Confirm?"], actions: [],
    });
    const [, reply] = await Promise.all([
      sendTurn("tomorrow evening"), sendTurn("yes", earlyId),
    ]);
    expect(reply.messages).toEqual([{ text: expect.stringMatching(/evening/i) }]);
    expect(await sendTurn("yes", earlyId)).toEqual(reply);
    expect(agentStep).toHaveBeenCalledOnce();
    expect(await db.select().from(tmsWrites)).toEqual([]);
    expect(fetchMock).toHaveBeenCalledOnce();
    const detail = await getConversationDetail(conversationId);
    expect(detail.conversation).toMatchObject({
      status: "awaiting_confirmation", agentState: { phase: "confirm_slot", pending: action },
    });
    expect(detail.messages.map(m => m.text)).toEqual([
      "When can we deliver?", "tomorrow evening", "yes", "Confirm?", reply.messages[0].text,
    ]);
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb }));
    const laterId = randomUUID();
    const confirmed = await sendTurn("yes", laterId);
    expect(confirmed.messages).toEqual([{ text: "Scheduled." }]);
    expect(await sendTurn("yes", laterId)).toEqual(confirmed);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(vi.mocked(agentStep).mock.calls[1][0]).toMatchObject({ phase: "confirm_slot", pending: action });
    expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "ok" }]);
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
    expect(maskPII).toHaveBeenCalledWith("private text", ndr.customer.name);
    expect(createLlmExtractor).toHaveBeenCalledWith(expect.objectContaining({ geminiKey: "primary", groqKey: "secondary" }));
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
    expect(await send(conversationId, "stop")).toMatchObject({ messages: [{ text: "Stopped." }] });
    expect(await send(conversationId, "more")).toMatchObject({ messages: [] });
    expect(agentStep).toHaveBeenCalledTimes(1);
    expect((await getConversationDetail(conversationId)).conversation.status).toBe("opted_out");
  });
});

describe("reminders and reporting", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("schedules a tick every fifteen minutes around the clock", () => {
    const config = JSON.parse(readFileSync("vercel.json", "utf8"));
    expect(config.schedules["follow-up"].schedule).toBe("*/15 * * * *");
  });

  it("recovers queued messages and reconciles pending writes on an overnight cron tick", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-27T23:00:00+05:30") });
    vi.stubEnv("CRON_SECRET", "cron");
    vi.stubEnv("TMS_API_KEY", undefined);
    const queued = await start();
    const write = await startConversation({ awb, channel: "eval", tmsApiKey: randomUUID() });
    await db.insert(messages).values({
      conversationId: queued.conversationId, role: "customer", channel: "eval", text: "Evening",
      queuedTurn: { takeoverVersion: 0, stop: false },
    });
    vi.mocked(agentStep).mockResolvedValueOnce({ state: initial, actions: [], replies: ["Which day?"] });
    await db.insert(tmsWrites).values({
      conversationId: write.conversationId, awb, action: "reattempt", payload: scheduled.body.next_attempt,
      idempotencyKey: ndr.ndr_id + ":reattempt", attempts: 1, updatedAt: new Date(Date.now() - 121_000),
    });
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb }));
    const response = await tick(new Request("https://app.test", { headers: { Authorization: "Bearer cron" } }));
    expect(await response.json()).toEqual({ reminders: 0, voiceDue: [], ingested: 0 });
    expect((await getConversationDetail(queued.conversationId)).messages.at(-1)?.text).toBe("Which day?");
    expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "ok", attempts: 2 }]);
  });

  it.each([
    ["08:59", false], ["09:00", true], ["20:59", true], ["21:00", false],
  ] as const)("polls at %s IST and limits only scheduled outreach to daytime", async (time, daytime) => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(`2026-12-27T${time}:00+05:30`) });
    const { conversationId } = await startConversation({ awb, tmsApiKey, channel: "web" });
    const waiting = await startConversation({ awb, tmsApiKey: randomUUID(), channel: "web" });
    const now = new Date();
    const contact = new Date(now.getTime() - 5 * 60_000);
    await db.update(conversations).set({ firstContactAt: contact });
    expect(await sendReminderIfDue(conversationId, new Date(+contact + 119_999))).toBe(false);
    const reminder = () => sendReminderIfDue(conversationId, new Date(+contact + 120_000));
    expect((await Promise.all([reminder(), reminder()])).sort()).toEqual([false, true]);
    vi.stubEnv("CRON_SECRET", "cron");
    expect((await tick(new Request("https://app.test"))).status).toBe(401);
    fetchMock.mockResolvedValueOnce(Response.json({ data: [ndrList.body.data[0]], next_page: null }));
    const response = await tick(new Request("https://app.test", { headers: { Authorization: "Bearer cron" } }));
    expect(await response.json()).toEqual({
      reminders: daytime ? 1 : 0, voiceDue: daytime ? [conversationId] : [], ingested: 1,
    });
    expect(fetchMock.mock.calls[2][0]).toContain("status=open");
    if (!daytime) {
      expect(await db.select().from(schema.voiceCalls)).toEqual([]);
      expect((await getConversationDetail(waiting.conversationId)).conversation.reminderSentAt).toBeNull();
      vi.stubEnv("TMS_API_KEY", undefined);
      await tickIfDue();
    }
    expect((await getConversationDetail(waiting.conversationId)).conversation.reminderSentAt).toEqual(now);
    const detail = await getConversationDetail(conversationId);
    expect(detail.conversation.voiceCallAt).toBeInstanceOf(Date);
    expect(detail.conversation.agentState.reminderSent).toBe(true);
    expect(detail.timeline.some(e => e.type === "voice_call_started")).toBe(true);
    expect(detail.messages.map(m => m.text)).toEqual(["When can we deliver?", "Still there?"]);
  });

  it("skips reminders in takeover and after a customer reply", async () => {
    const { conversationId } = await startConversation({ awb, tmsApiKey, channel: "web" });
    const now = new Date(Date.now() + 20 * 60_000);
    await setTakeover(conversationId, true);
    expect(await sendReminderIfDue(conversationId, now)).toBe(false);
    await send(conversationId);
    await setTakeover(conversationId, false);
    expect(await sendReminderIfDue(conversationId, now)).toBe(false);
    expect(reminderMessage).not.toHaveBeenCalled();
  });

  it("counts replies by source and only includes replied rescues in their rescue rate", async () => {
    await start();
    const [row] = await db.select().from(conversations);
    const demoNdr = { ...row.ndr, customer: { ...row.ndr.customer, name: "Demo Customer" } };
    const lastCustomerAt = new Date();
    await db.update(conversations).set({ ndr: demoNdr, lastCustomerAt, status: "handed_off", outcome: "prepaid" });
    await db.insert(conversations).values([
      { ...row, id: "demo", token: "demo", channel: "web", ndr: demoNdr, lastCustomerAt },
      { ...row, id: "feed", token: "feed", channel: "web", status: "resolved" },
      { ...row, id: "other", token: "other", channel: "voice" },
      { ...row, id: "silent", token: "silent", channel: "web" },
    ]);
    expect(await computeMetrics()).toMatchObject({
      contacted: 5, replied: 2, resolved: 2, rescuedPct: 40, rescuedReplies: 1, rescuedOfRepliedPct: 50,
      bySource: {
        eval: { contacted: 1, replied: 1, resolved: 1, rescuedReplies: 1 },
        demo: { contacted: 1, replied: 1, resolved: 0, rescuedReplies: 0 },
        feed: { contacted: 3, replied: 0, resolved: 1, rescuedReplies: 0 },
      },
    });
  });

  it("groups issues by the language in the queue, across statuses and repeated brands", async () => {
    const entries = [
      ["hi", "ADDRESS_ISSUE", "active"],
      ["hi", "ADDRESS_ISSUE", "resolved"],
      ["hi", "CUSTOMER_REFUSED", "rto"],
      ["kn", "ADDRESS_ISSUE", "active"],
    ] as const;
    for (const [lang, reasonCode, status] of entries) {
      const { conversationId } = await startConversation({ awb, tmsApiKey: randomUUID(), channel: "web" });
      await db.update(conversations).set({ lang, reasonCode, status }).where(eq(conversations.id, conversationId));
    }
    const { reasonsByLanguage, byLanguage } = await computeMetrics();
    expect(byLanguage).toEqual({ hi: 3, kn: 1 });
    expect(reasonsByLanguage).toEqual({
      hi: { ADDRESS_ISSUE: 2, CUSTOMER_REFUSED: 1 },
      kn: { ADDRESS_ISSUE: 1 },
    });
    expect((await listConversations({ lang: "hi", reason: "ADDRESS_ISSUE" })).total).toBe(reasonsByLanguage.hi.ADDRESS_ISSUE);
    const cookie = await opsCookie();
    expect(await (await brands(new NextRequest("https://app.test", { headers: { cookie } }))).json())
      .toEqual({ brands: [], shipmentBrands: [ndr.brand] });
  });

  it("counts only the replied rescue even when two rescues share the same source and status", async () => {
    await start();
    await db.update(conversations).set({ status: "resolved" });
    const [row] = await db.select().from(conversations);
    await db.insert(conversations).values({ ...row, id: "replied", token: "replied", lastCustomerAt: new Date() });
    expect(await computeMetrics()).toMatchObject({
      resolved: 2, replied: 1, rescuedReplies: 1, rescuedOfRepliedPct: 100,
      bySource: { eval: { resolved: 2, replied: 1, rescuedReplies: 1 } },
    });
  });

  it("uses the median from first contact and all usage cost per rescue, including unsuccessful turns", async () => {
    expect(await computeMetrics()).toMatchObject({
      contacted: 0, resolved: 0, rescuedPct: 0, medianMinutesToResolve: 0, costPerRescueInr: null,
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
      replied: 0, rescuedReplies: 0, rescuedOfRepliedPct: 0,
      bySource: {
        feed: { contacted: 5, replied: 0, resolved: 4, rescuedReplies: 0 },
        demo: { contacted: 0, replied: 0, resolved: 0, rescuedReplies: 0 },
        eval: { contacted: 0, replied: 0, resolved: 0, rescuedReplies: 0 },
      },
      byStatus: { resolved: 4, rto: 1 }, byReason: { [ndr.reason_code]: 5 }, byLanguage: { en: 5 },
      reasonsByLanguage: { en: { [ndr.reason_code]: 5 } },
      optedOut: 0, handedOff: 0, noReply: 0, awaitingReply: 0, repeatedWritesPrevented: 0,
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
  it("closes a handoff only during authenticated takeover, without inventing a rescue", async () => {
    const { conversationId } = await start();
    const ctx = params(conversationId);
    const cookie = await opsCookie();
    const close = () => closeOps(request({}, cookie), ctx);
    await db.update(conversations).set({ status: "handed_off", outcome: "handoff" });
    expect((await close()).status).toBe(409);
    await setTakeover(conversationId, true);
    expect((await closeOps(request({}), ctx)).status).toBe(401);
    await withLease(conversationId, Date.now() + 1000, async () => {
      expect((await close()).status).toBe(409);
    });
    expect(await (await close()).json()).toEqual({ status: "closed", humanTakeover: false });
    const detail = await getConversationDetail(conversationId);
    expect(detail.conversation).toMatchObject({
      status: "closed", humanTakeover: false, takeoverVersion: 2, agentState: { phase: "closed" },
    });
    expect(detail.timeline.at(-1)).toMatchObject({ type: "takeover_off", data: { closed: true } });
    expect(await computeMetrics()).toMatchObject({ handedOff: 0, resolved: 0 });
    expect(await db.select().from(tmsWrites)).toEqual([]);
    expect((await close()).status).toBe(409);
  });

  it("keeps an existing rescue when closing a later handoff and refuses a pending opt-out", async () => {
    const { conversationId } = await start();
    const cookie = await opsCookie();
    const close = () => closeOps(request({}, cookie), params(conversationId));
    const resolvedAt = new Date();
    await setTakeover(conversationId, true);
    await db.update(conversations).set({ optedOut: true });
    expect((await close()).status).toBe(409);
    await db.update(conversations).set({ optedOut: false, status: "handed_off", outcome: "reattempt", resolvedAt });
    expect((await close()).status).toBe(200);
    expect((await getConversationDetail(conversationId)).conversation)
      .toMatchObject({ status: "closed", outcome: "reattempt", resolvedAt });
    expect(await computeMetrics()).toMatchObject({ handedOff: 0, resolved: 1 });
  });

  it("requires ops login and reads only shipment history with the conversation key and a short deadline", async () => {
    const ctx = params((await start()).conversationId);
    const auth = request(undefined, await opsCookie(), "GET");
    expect((await shipmentOps(request(undefined, undefined, "GET"), ctx)).status).toBe(401);
    expect((await shipmentOps(auth, params("missing"))).status).toBe(404);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { status, next_attempt, timeline } = shipment.body;
    fetchMock.mockResolvedValueOnce(Response.json({
      ...shipment.body, awb, next_attempt: { ...next_attempt, extra: "private" },
      timeline: [timeline[0], { ...timeline[1], detail: next_attempt, extra: "private" }],
    }));
    const result = await shipmentOps(auth, ctx);
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({
      shipment: {
        status, nextAttempt: next_attempt, paymentMode: "COD", optedOut: false,
        location: { city: shipment.body.address.city, pincode: shipment.body.address.pincode },
      },
      timeline: [timeline[0], { ...timeline[1], detail: JSON.stringify(next_attempt) }],
      attemptNo: ndr.attempt_no, courierRemark: ndr.courier_remark,
    });
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe(`https://tms.test/v1/shipments/${awb}`);
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${tmsApiKey}`);
    expect(timeout.mock.calls[0][0]).toBeLessThanOrEqual(8_000);
  });

  it("returns the same plain shipment error for a TMS failure or a different AWB", async () => {
    const auth = request(undefined, await opsCookie(), "GET");
    const ctx = params((await start()).conversationId);
    fetchMock.mockResolvedValueOnce(Response.json({ error: { code: "BAD_KEY" } }, { status: 403 }))
      .mockResolvedValueOnce(Response.json(shipment.body));
    for (let i = 0; i < 2; i++) {
      const response = await shipmentOps(auth, ctx);
      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({ error: "Could not load shipment history. Please try again." });
    }
  });

  it("retries a random TMS failure when the console reads the shipment, at most twice", async () => {
    const ctx = params((await start()).conversationId);
    const auth = request(undefined, await opsCookie(), "GET");
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ ...shipment.body, awb }));
    expect((await shipmentOps(auth, ctx)).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockClear();
    fetchMock.mockImplementation(async () => new Response(null, { status: 500 }));
    expect((await shipmentOps(auth, ctx)).status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("ends shipment retries at the original eight-second deadline", async () => {
    const ctx = params((await start()).conversationId);
    const auth = request(undefined, await opsCookie(), "GET");
    const startTime = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(startTime);
    fetchMock.mockImplementationOnce(async () => {
      clock.mockReturnValue(startTime + 8_000);
      throw new Error("TMS timeout");
    });
    const result = await shipmentOps(auth, ctx);
    expect(result.status).toBe(502);
    expect(await result.json()).toEqual({ error: "Could not load shipment history. Please try again." });
    expect(fetchMock).toHaveBeenCalledTimes(2); // Opening lookup and one shipment GET.
  });

  it("projects the NDR and only the customer-facing fields of a proposal into chat", async () => {
    const { token, conversationId } = await start();
    const ctx = { params: Promise.resolve({ token }) };
    const get = async () => (await readChat(request({}), ctx)).json();
    const opening = await get();
    expect(opening.conversation).toMatchObject({
      codAmount: ndr.cod_amount, city: ndr.address.city, attemptedAt: ndr.attempted_at,
      phase: "collect_slot", pending: null,
    });
    const proposal = async (phase: AgentState["phase"], pending: AgentState["pending"]) => {
      await db.update(conversations).set({
        status: "awaiting_confirmation",
        agentState: { ...initial, phase, pending, collected: { line1: "private draft" } },
      }).where(eq(conversations.id, conversationId));
      const chat = await get();
      expect(chat.conversation.phase).toBe(phase);
      for (const hidden of [ndr.customer.phone, "Customer", tmsApiKey, "private draft", "agentState", "tmsKeyEnc", "internal"]) {
        expect(JSON.stringify(chat)).not.toContain(hidden);
      }
      return chat.conversation.pending;
    };
    const id = expect.stringMatching(/^[A-Za-z0-9_-]{8,32}$/);
    expect(await proposal("collect_slot", { ...action, date: "", note: "internal" }))
      .toEqual({ id, type: "reattempt", slot: action.slot });
    expect(await proposal("collect_slot", { ...action, note: "internal" }))
      .toEqual({ id, type: "reattempt", date: action.date });
    expect(await proposal("confirm_slot", { ...action, note: "internal" })).toEqual({ ...action, id });
    expect(await proposal("confirm_prepaid", { type: "payment_mode", mode: "prepaid" })).toEqual({ id, type: "payment_mode" });
    expect(await proposal("confirm_rto", { type: "rto", reason: "internal" })).toEqual({ id, type: "rto" });
    const delivery = { type: "address", line1: "Unit 6", landmark: "Library", city: "Mumbai", pincode: "400013" } as const;
    const addressCard = await proposal("confirm_address", delivery);
    expect(addressCard).toEqual({ ...delivery, id });
    expect((await proposal("confirm_address", { ...delivery, landmark: "School" })).id).not.toBe(addressCard.id);
    expect(await proposal("closed", { type: "opt_out" })).toBeNull();
  });

  it("shows the saved booking after confirmation clears pending, even after a fresh GET", async () => {
    const { token } = await start();
    const ctx = { params: Promise.resolve({ token }) };
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb }));
    await messageChat(request({ text: "Yes" }), ctx);
    const { conversation } = await (await readChat(request({}), ctx)).json();
    expect(conversation).toMatchObject({
      phase: "closed", pending: null, status: "resolved", outcome: "reattempt",
      scheduled: { date: action.date, slot: action.slot },
    });
  });

  it("returns the last row of each thread, capped at 80 Unicode characters, or null", async () => {
    const cookie = await opsCookie();
    const { conversationId } = await start();
    const empty = await startConversation({ awb, tmsApiKey: randomUUID(), channel: "web" });
    await db.delete(messages).where(eq(messages.conversationId, empty.conversationId));
    const createdAt = new Date();
    const text = "📦".repeat(80);
    await db.insert(messages).values([
      { conversationId, createdAt, role: "customer", text: "First", channel: "web" },
      { conversationId, createdAt, role: "ops", text: text + "more", channel: "web" },
    ]);
    const response = await listOps(new NextRequest("https://app.test/api/ops/conversations", { headers: { cookie } }));
    const { conversations: rows } = await response.json();
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: conversationId, lastMessage: { role: "ops", text, createdAt: createdAt.toISOString() } }),
      expect.objectContaining({ id: empty.conversationId, lastMessage: null }),
    ]));
    expect(JSON.stringify(rows)).not.toContain(ndr.customer.phone);
  });

  it("hides repeated customer contact details in both the chat and queue preview", async () => {
    const { token, conversationId } = await start();
    await setTakeover(conversationId, true);
    const ctx = { params: Promise.resolve({ token }) };
    await messageChat(request({ text: "Test Customer, +91 90000 00000, 400013" }), ctx);
    const chat = await (await readChat(request({}), ctx)).json();
    expect(chat.messages.at(-1).text).toBe("Test ••••, ••••, 400013");
    const cookie = await opsCookie();
    const response = await listOps(new NextRequest("https://app.test/api/ops/conversations", { headers: { cookie } }));
    expect((await response.json()).conversations[0].lastMessage).toMatchObject({
      role: "customer", text: "Test ••••, ••••, 400013",
    });
  });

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
    expect(await list.json()).toMatchObject({ conversations: [{ id: conversationId }], total: 1 });
    expect(await (await listOps(opsGet("status=rto"))).json()).toEqual({
      conversations: [], total: 0, page: 1, pageSize: 100,
    });
    expect(await (await listOps(opsGet(query + "&page=2"))).json()).toEqual({
      conversations: [], total: 1, page: 2, pageSize: 100,
    });
    for (const page of ["0", "-1", "1.5", "invalid"]) {
      expect((await listOps(opsGet("page=" + page))).status).toBe(400);
    }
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

  it("requires an open matching NDR from the configured tenant even for a correctly signed event", async () => {
    for (const data of [[], [{ ...ndr, status: "closed" }], [{ ...ndr, awb: "different" }]]) {
      fetchMock.mockResolvedValueOnce(Response.json({ data, next_page: null }));
      const result = await webhook(new Request(`https://app.test/api/webhooks/tms?sig=${webhookSignature()}`, {
        method: "POST", body: JSON.stringify({ event: "ndr.created", awb }),
      }));
      expect(result.status).toBe(404);
    }
    expect(await db.select().from(conversations)).toHaveLength(0);
  });

  it("starts from verified webhook data and polls past known shipments without exceeding the cap", async () => {
    const event = { event: "ndr.created", data: { awb } };
    const callback = (sig: string) => new Request(`https://app.test/api/webhooks/tms?sig=${sig}`, {
      method: "POST", body: JSON.stringify(event),
    });
    expect((await webhook(request(event))).status).toBe(401);
    expect((await webhook(callback("wrong"))).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await webhook(callback(webhookSignature()))).status).toBe(200);
    expect((await webhook(callback(webhookSignature()))).status).toBe(200);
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

describe("turn leases and recovery", () => {
  it("records local reuse of a confirmed write without repeating the POST", async () => {
    const { conversationId } = await start();
    const { type, ...payload } = action;
    const idempotencyKey = `${ndr.ndr_id}:${type}`;
    await db.insert(tmsWrites).values({ conversationId, idempotencyKey, awb, payload, action: type, status: "ok" });
    expect((await send(conversationId)).status).toBe("resolved");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect((await computeMetrics()).repeatedWritesPrevented).toBe(1);
    const { timeline } = await getConversationDetail(conversationId);
    expect(timeline.filter(e => e.type.startsWith("tms_write"))).toMatchObject([
      { type: "tms_write_ok", data: { idempotencyKey, action: type, replayed: true, local: true } },
    ]);
  });

  it("serializes concurrent yes messages with one write, one reply and a released lease", async () => {
    const { conversationId } = await start();
    await db.update(conversations).set({
      status: "awaiting_confirmation", agentState: { ...initial, phase: "confirm_slot", pending: action },
    });
    fetchMock.mockImplementationOnce(async () => {
      const [row] = await db.select().from(conversations);
      expect(row.lockToken).toBeTruthy();
      expect(+row.lockedUntil! - Date.now()).toBeGreaterThan(28_000);
      expect(+row.lockedUntil! - Date.now()).toBeLessThanOrEqual(30_000);
      return Response.json({ ...scheduled.body, awb });
    });
    const results = await Promise.all([send(conversationId), send(conversationId)]);
    expect(results.flatMap(r => r.messages)).toEqual([{ text: "Scheduled." }]);
    expect(results.every(r => r.finished && r.status === "resolved")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2); // one NDR read and one POST
    expect(agentStep).toHaveBeenCalledTimes(1);
    expect(await db.select().from(conversations)).toMatchObject([{
      lockToken: null, lockedUntil: null, status: "resolved",
    }]);
    expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "ok", attempts: 1 }]);
  });

  it.each(["pending", "unknown"] as const)("resumes a %s write with its existing attempts, body and key", async status => {
    const { conversationId } = await start();
    const { type, ...payload } = action;
    const idempotencyKey = `${ndr.ndr_id}:${type}`;
    await db.insert(tmsWrites).values({ idempotencyKey, awb, payload, status, action: type, attempts: 2 });
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb }, { headers: { "idempotent-replay": "true" } }));
    const result = await send(conversationId);
    expect(result).toMatchObject({ status: "resolved", finished: true });
    const [, init] = fetchMock.mock.calls[1];
    expect(new Headers(init?.headers).get("Idempotency-Key")).toBe(idempotencyKey);
    expect(JSON.parse(String(init?.body))).toEqual(payload);
    expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "ok", attempts: 3, replays: 1 }]);
    expect((await computeMetrics()).repeatedWritesPrevented).toBe(1);
  });

  it("only resends the journaled body if a later proposal differs, without confirming the new proposal", async () => {
    const { conversationId } = await start();
    const payload = { date: "2026-12-28", slot: "morning" };
    await db.insert(tmsWrites).values({
      conversationId, idempotencyKey: `${ndr.ndr_id}:reattempt`, awb, action: "reattempt", payload,
    });
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb, next_attempt: payload }));
    expect(await send(conversationId)).toMatchObject({ status: "handed_off", messages: [{ text: "An operator will help." }] });
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual(payload);
    expect(await db.select().from(tmsWrites)).toMatchObject([{ payload, status: "ok" }]);
  });

  it("does not overwrite a terminal conversation when an earlier turn finishes late", async () => {
    const { conversationId } = await start();
    vi.mocked(agentStep).mockImplementationOnce(async () => {
      await db.update(conversations).set({ status: "resolved", outcome: "reattempt" });
      return { state: initial, replies: ["Stale reply"], actions: [] };
    });
    expect(await send(conversationId)).toEqual({ status: "resolved", finished: true, messages: [] });
    expect((await getConversationDetail(conversationId)).conversation.status).toBe("resolved");
  });

  it("returns a hand-off reply and journals uncertainty when there is no time left for a write", async () => {
    const { conversationId } = await start();
    const result = await handleCustomerMessage({ conversationId, text: "yes", channel: "eval" }, Date.now() + 1500);
    expect(result).toMatchObject({ status: "handed_off", messages: [{ text: "An operator will help." }] });
    expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "unknown" }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["pending", "unknown"] as const)("reconciles an old %s write only once and repairs the timeline and outcome", async status => {
    vi.stubEnv("TMS_API_KEY", undefined);
    const { conversationId } = await start();
    const { type, ...payload } = action;
    const idempotencyKey = `${ndr.ndr_id}:${type}`;
    const now = new Date();
    await db.insert(tmsWrites).values({
      idempotencyKey, awb, action: type, status, payload, attempts: 1, updatedAt: now,
    });
    if (status === "unknown") await db.update(conversations).set({ status: "handed_off", outcome: "handoff" });
    await runTick(new Date(+now + 119_999));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb }, { headers: { "idempotent-replay": "true" } }));
    await Promise.all([runTick(new Date(+now + 120_001)), runTick(new Date(+now + 120_001))]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [, init] = fetchMock.mock.calls[1];
    expect(new Headers(init?.headers).get("Idempotency-Key")).toBe(idempotencyKey);
    expect(JSON.parse(String(init?.body))).toEqual(payload);
    const detail = await getConversationDetail(conversationId);
    expect(detail.conversation).toMatchObject({
      status: "resolved", outcome: "reattempt", agentState: { phase: "closed", outcome: "reattempt" },
    });
    expect(detail.timeline.slice(-1)).toMatchObject([{ type: "tms_write_ok", data: { reconciling: true, replayed: true } }]);
    expect(await db.select().from(tmsWrites)).toMatchObject([{ attempts: 2, status: "ok" }]);
  });

  it("only looks up an uncertain booking after withdrawal, even across later ticks", async () => {
    vi.stubEnv("TMS_API_KEY", undefined);
    const { conversationId } = await start();
    const booked = { ...shipment.body, awb };
    const stale = { ...booked, status: "NDR" };
    fetchMock.mockImplementation(async () => Response.json(stale));
    expect((await send(conversationId)).status).toBe("handed_off");
    expect((await send(conversationId, "Don't reschedule")).messages).toEqual([]);
    await send(conversationId, "Thanks");
    fetchMock.mockClear();

    await runTick(new Date(Date.now() + 121_000));
    expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "unknown", attempts: 1 }]);
    expect((await getConversationDetail(conversationId)).conversation.status).toBe("handed_off");
    fetchMock.mockResolvedValueOnce(Response.json(booked));
    await runTick(new Date(Date.now() + 242_000));
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      [`https://tms.test/v1/shipments/${awb}`, "GET"], [`https://tms.test/v1/shipments/${awb}`, "GET"],
    ]);
    expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "ok", attempts: 1 }]);
    expect(agentStep).toHaveBeenCalledOnce();
  });

  it.each([["Don't cancel", ["GET"]], ["मुझे पार्सल चाहिए, वापस मत भेजो", ["GET"]],
    ["return rehne do", ["GET"]], ["keep it", ["GET"]], ["I want it now", ["GET"]], ["no", ["GET"]],
    ["yes", ["POST"]], ["haan return kar do", ["POST"]], ["Thanks", ["POST"]]])(
    "resends an uncertain return only while the customer still agrees — %s", async (reply, methods) => {
      vi.stubEnv("TMS_API_KEY", undefined);
      const { conversationId } = await start();
      const step = await vi.mocked(agentStep).getMockImplementation()!({} as never, {} as never, "", {} as never);
      vi.mocked(agentStep).mockResolvedValueOnce({ ...step, actions: [{ type: "rto", reason: "Customer refused delivery" }] });
      const returned = { ...shipment.body, awb, status: "RTO_CONFIRMED" };
      fetchMock.mockImplementation(async () => Response.json({ ...returned, status: "NDR" }));
      expect((await send(conversationId)).status).toBe("handed_off");
      await send(conversationId, reply);
      fetchMock.mockClear();
      fetchMock.mockImplementation(async () => Response.json(returned));
      await runTick(new Date(Date.now() + 121_000));
      expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(methods);
    });

  it("blocks a recovery POST if withdrawal arrives while waiting to send", async () => {
    vi.stubEnv("TMS_API_KEY", undefined);
    const { conversationId } = await start();
    const write = TmsClient.prototype.write;
    vi.spyOn(TmsClient.prototype, "write").mockResolvedValueOnce({ status: "unknown" })
      .mockImplementationOnce(async function (this: TmsClient, ...args) {
        const input = { conversationId, text: "Do not reschedule", channel: "eval" } as const;
        await expect(handleCustomerMessage(input, Date.now())).rejects.toThrow("Conversation busy");
        return write.apply(this, args);
      });
    await send(conversationId);
    fetchMock.mockClear();
    await runTick(new Date(Date.now() + 121_000));
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(Response.json({ ...shipment.body, awb }));
    await runTick(new Date(Date.now() + 242_000));
    expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(["GET"]);
  });

  it("blocks manual outreach before an opt-out POST returns, even when recovery must finish the write", async () => {
    vi.stubEnv("TMS_API_KEY", undefined);
    const { conversationId } = await start();
    const cookie = await opsCookie();
    const real = await vi.importActual<typeof import("@/lib/agent")>("@/lib/agent");
    vi.mocked(agentStep).mockImplementation(real.agentStep);
    let callStatus: number | undefined;
    let opsStatus: number | undefined;
    vi.spyOn(TmsClient.prototype, "write").mockImplementationOnce(async () => {
      callStatus = (await callOps(request({ kind: "browser" }, cookie), params(conversationId))).status;
      opsStatus = (await messageOps(request({ text: "Hello" }, cookie), params(conversationId))).status;
      return { status: "unknown" };
    });
    const response = await send(conversationId, "STOP");
    expect(callStatus).toBe(409);
    expect(opsStatus).toBe(409);
    expect(response.status).toBe("handed_off");
    expect(response.messages).toHaveLength(1);
    expect((await send(conversationId, "STOP")).messages).toEqual([]);
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb, opted_out: true }));
    await runTick(new Date(Date.now() + 121_000));
    const detail = await getConversationDetail(conversationId);
    expect(detail.conversation.status).toBe("opted_out");
    expect(detail.timeline.filter(e => e.type === "opt_out")).toHaveLength(1);
    expect(detail.messages.filter(m => m.role === "agent")).toHaveLength(2);
  });

  it.each(["handed_off", "closed", "resolved", "no_reply", "active"] as const)(
    "honors STOP exactly once from %s, including takeover", async status => {
      const { conversationId } = await start();
      await db.update(conversations).set({
        status, humanTakeover: status === "active",
        agentState: { ...initial, phase: status === "handed_off" ? "handed_off" : "closed" },
      });
      const real = await vi.importActual<typeof import("@/lib/agent")>("@/lib/agent");
      vi.mocked(agentStep).mockImplementation(real.agentStep);
      fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb, opted_out: true }));
      // A late reply reopens no_reply, which has its own test.
      if (status !== "no_reply") expect((await send(conversationId, "Hello")).messages).toEqual([]);
      const stopped = await send(conversationId, "STOP");
      expect(stopped).toMatchObject({ status: "opted_out", finished: true });
      expect(stopped.messages).toHaveLength(1);
      expect((await send(conversationId, "STOP")).messages).toEqual([]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1][0]).toMatch(/\/opt-out$/);
      expect(createLlmExtractor).not.toHaveBeenCalled();
      expect((await computeMetrics()).optedOut).toBe(1);
    },
  );
});

describe("shared database limits", () => {
  it("atomically spends 28 tokens and pauses only the matching key", async () => {
    // Each grant opens its own transaction. Give all of them the same DB time.
    await pg.exec(`
      create function public.now() returns timestamptz language sql stable
        as $$ select '2026-12-27T12:00:59Z'::timestamptz $$;
      set search_path = public, pg_catalog;
    `);
    try {
      const waits = await Promise.all(Array.from({ length: 30 }, () => takeToken("hash")));
      expect(waits.filter(n => !n)).toHaveLength(28);
      expect(await db.select().from(schema.tmsBuckets)).toMatchObject([{ keyHash: "hash" }]);
      await pauseBucket("hash", 60_000);
      expect(await takeToken("hash")).toBe(60_000);
      expect(await takeToken("other-hash")).toBe(0);
    } finally {
      await pg.exec("reset search_path; drop function public.now()");
    }
  });

  it("throttles five failures per normalized email until the ten-minute window expires", async () => {
    const bad = () => login(request({ email: "ONE@test.dev", password: "wrong" }));
    const good = () => login(request({ email: "one@test.dev", password: "first" }));
    await Promise.all(Array.from({ length: 5 }, bad));
    expect((await good()).status).toBe(401);
    expect(await opsCookie()).toBeTruthy();
    await db.update(schema.loginFailures).set({ windowStart: new Date(Date.now() - 601_000) });
    expect((await good()).status).toBe(200);
  });

  it("schedules after successful GETs and grants only one database tick in twenty seconds", async () => {
    const { token } = await start();
    const cookie = await opsCookie();
    await readChat(request({}), { params: Promise.resolve({ token }) });
    await listOps(new NextRequest("https://app.test/api/ops/conversations", { headers: { cookie } }));
    expect(after).toHaveBeenCalledTimes(2);
    fetchMock.mockImplementation(async () => Response.json({ data: [], next_page: null }));
    await Promise.all([tickIfDue(), tickIfDue()]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await db.update(schema.jobClaims).set({ claimedAt: new Date(Date.now() - 21_000) });
    await tickIfDue();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("browser calls and follow-up", () => {
  beforeEach(() => {
    vi.stubEnv("TMS_API_KEY", undefined);
  });

  it("sends one reminder, rings once, and marks a missed call as no reply at exactly 45 seconds, excluding eval", async () => {
    const { conversationId, token } = await startConversation({ awb, tmsApiKey, channel: "web" });
    const evaluation = await startConversation({ awb, tmsApiKey: randomUUID(), channel: "eval" });
    const context = { params: Promise.resolve({ token }) };
    const startAt = Date.now();
    await db.update(conversations).set({ firstContactAt: new Date(startAt) });
    const tickAt = (ms: number) => runTick(new Date(startAt + ms));
    expect((await tickAt(119_999)).reminders).toBe(0);
    expect((await tickAt(120_000)).reminders).toBe(1);
    expect((await tickAt(239_999)).voiceDue).toEqual([]);
    expect((await tickAt(240_000)).voiceDue).toEqual([conversationId]);
    expect((await tickAt(284_999)).voiceDue).toEqual([]);
    const chat = await (await readChat(request({}), context)).json();
    expect(chat.incomingCall).toEqual({ id: expect.any(String), status: "ringing" });
    await tickAt(285_000);
    await tickAt(500_000);
    const { conversation, messages, timeline } = await getConversationDetail(conversationId);
    expect(conversation).toMatchObject({ status: "no_reply", outcome: "no_reply", agentState: { phase: "handed_off" } });
    expect(messages.map(m => m.text)).toEqual(["When can we deliver?", "Still there?"]);
    expect(timeline.map(e => e.type)).toEqual([
      "ndr_received", "message_sent", "message_sent", "reminder_sent", "voice_call_started", "voice_call_ended", "handoff",
    ]);
    expect(await db.select().from(schema.voiceCalls)).toMatchObject([{ status: "missed" }]);
    expect((await getConversationDetail(evaluation.conversationId)).timeline).toHaveLength(2);
    expect(await computeMetrics()).toMatchObject({ handedOff: 0, noReply: 1, awaitingReply: 1 });
    expect((await (await readChat(request({}), context)).json()).incomingCall).toBeNull();
  });

  it("reopens an unanswered conversation when the customer replies late, without more outreach", async () => {
    const { conversationId } = await startConversation({ awb, tmsApiKey, channel: "web" });
    await db.update(conversations).set({
      status: "no_reply", outcome: "no_reply", finishedAt: new Date(), reminderSentAt: new Date(), voiceCallAt: new Date(),
      agentState: { ...initial, phase: "handed_off", outcome: "no_reply" },
    });
    vi.mocked(agentStep).mockClear();
    vi.mocked(agentStep).mockResolvedValueOnce({ state: initial, replies: ["Which day suits you?"], actions: [] });
    const reply = await send(conversationId, "Hello");
    const [state] = vi.mocked(agentStep).mock.calls[0];
    expect(state.phase).toBe(initial.phase);
    expect(state.outcome).toBeUndefined();
    expect(reply.messages.length).toBeGreaterThan(0);
    expect(reply.finished).toBe(false);
    expect((await getConversationDetail(conversationId)).conversation).toMatchObject({ outcome: null, finishedAt: null });
    expect(await computeMetrics()).toMatchObject({ handedOff: 0, noReply: 0 });
    expect(await runTick(new Date(Date.now() + 600_000))).toMatchObject({ reminders: 0, voiceDue: [] });
  });

  it("stops a ringing follow-up on reply and waits for silence before handing off", async () => {
    const { token, conversationId } = await startConversation({ awb, tmsApiKey, channel: "web" });
    await db.update(conversations).set({ firstContactAt: new Date(Date.now() - 300_000) });
    // Both are overdue, but the call must wait for a reply to the reminder.
    expect(await runTick()).toMatchObject({ reminders: 1, voiceDue: [] });
    expect(await db.select().from(schema.voiceCalls)).toHaveLength(0);
    await runTick(new Date(Date.now() + 121_000));
    expect(await db.select().from(schema.voiceCalls)).toMatchObject([{ status: "ringing" }]);
    vi.mocked(agentStep).mockResolvedValueOnce({
      state: { ...initial, phase: "confirm_slot", pending: action },
      replies: ["Confirm?"], actions: [],
    });
    const context = { params: Promise.resolve({ token }) };
    await messageChat(request({ text: "Tomorrow evening" }), context);
    await runTick(new Date(Date.now() + 180_000));
    expect(await db.select().from(schema.voiceCalls)).toMatchObject([{ status: "ended" }]);
    const detail = await getConversationDetail(conversationId);
    expect(detail.conversation.status).toBe("awaiting_confirmation");
    expect(detail.timeline.filter(event => event.type === "handoff")).toHaveLength(0);
    await runTick(new Date(Date.now() + 600_000));
    expect((await getConversationDetail(conversationId)).conversation.status).toBe("no_reply");
    expect(await db.select().from(schema.voiceCalls)).toHaveLength(1);
  });

  it("handles start, end, decline, ringing and accept and stores spoken messages with their channel", async () => {
    const { conversationId, token } = await startConversation({ awb, tmsApiKey, channel: "web" });
    const cookie = await opsCookie();
    const context = { params: Promise.resolve({ token }) };
    const act = async (action: string) => (await callChat(request({ action }), context)).json();
    const ring = async () => (await callOps(request({ kind: "browser" }, cookie), params(conversationId))).json();
    expect(await act("start")).toMatchObject({ incomingCall: { status: "active" } });
    expect(await act("accept")).toMatchObject({ incomingCall: { status: "active" }, lang: "en", greeting: "When can we deliver?" });
    expect(await act("end")).toEqual({ incomingCall: null });
    expect(await act("accept")).toEqual({ incomingCall: null });
    expect(await ring()).toMatchObject({ incomingCall: { status: "ringing" } });
    expect(await act("decline")).toEqual({ incomingCall: null });
    const [a, b] = await Promise.all([ring(), ring()]);
    expect(a).toEqual(b);
    expect(await act("accept")).toEqual({
      incomingCall: { id: a.incomingCall.id, status: "active" }, lang: "en", greeting: "When can we deliver?",
    });
    expect((await messageChat(request({ text: "yes", channel: "eval" }), context)).status).toBe(400);
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb }));
    expect(await (await messageChat(request({ text: "yes", channel: "voice" }), context)).json())
      .toEqual({ messages: [{ text: "Scheduled." }] });
    expect((await getConversationDetail(conversationId)).messages.slice(-2).map(m => m.channel)).toEqual(["voice", "voice"]);
    expect(await db.select().from(schema.voiceCalls).orderBy(schema.voiceCalls.id))
      .toMatchObject([{ status: "ended" }, { status: "declined" }, { status: "ended" }]);
    expect((await (await readChat(request({}), context)).json()).incomingCall).toBeNull();
  });

  it("can manually remind once, expires stale rings during polling, and never contacts an opt-out", async () => {
    const { conversationId, token } = await startConversation({ awb, tmsApiKey, channel: "web" });
    const cookie = await opsCookie();
    const remind = async () => (await remindOps(request({}, cookie), params(conversationId))).json();
    expect(await remind()).toEqual({ sent: true });
    expect(await remind()).toEqual({ sent: false });
    const ring = () => callOps(request({ kind: "browser" }, cookie), params(conversationId));
    expect((await ring()).status).toBe(200);
    await db.update(schema.voiceCalls).set({ startedAt: new Date(Date.now() - 46_000) });
    const context = { params: Promise.resolve({ token }) };
    const chat = await (await readChat(request({}), context)).json();
    expect(chat.incomingCall).toBeNull();
    expect(chat.conversation.status).toBe("no_reply");
    await db.update(conversations).set({ status: "opted_out", reminderSentAt: null, voiceCallAt: null });
    expect(await remind()).toEqual({ sent: false });
    expect((await ring()).status).toBe(409);
    expect(await (await callChat(request({ action: "start" }), context)).json()).toEqual({ incomingCall: null });
    expect((await runTick(new Date(Date.now() + 600_000))).reminders).toBe(0);
    expect(await db.select().from(schema.voiceCalls)).toHaveLength(1);
  });

  it("requires an ops session and configured demo destination on both outbound paths", async () => {
    const { conversationId } = await start();
    const cookie = await opsCookie();
    vi.stubEnv("TWILIO_ACCOUNT_SID", "ACtest");
    vi.stubEnv("TWILIO_AUTH_TOKEN", "token");
    vi.stubEnv("TWILIO_FROM_NUMBER", "+15555550100");
    vi.stubEnv("DEMO_CALL_TO", undefined);
    expect((await startTwilio(request({ conversationId }))).status).toBe(401);
    for (const response of [
      await startTwilio(request({ conversationId }, cookie)),
      await callOps(request({ kind: "twilio" }, cookie), params(conversationId)),
    ]) {
      expect(response.status).toBe(409);
      expect((await response.json()).error).toContain("switched off");
    }
    expect(await db.select().from(schema.voiceCalls)).toHaveLength(0);
  });
});

describe("chat confirmation and message identity", () => {
  async function chat() {
    const { conversationId, token } = await start();
    const context = { params: Promise.resolve({ token }) };
    return {
      conversationId,
      read: async () => (await readChat(request({}), context)).json(),
      post: (body: unknown) => messageChat(request(body), context),
    };
  }

  it("reads back the current proposal when another tab confirms a stale slot", async () => {
    const { post, read } = await chat();
    async function propose(slot: "morning" | "evening") {
      await db.update(conversations).set({
        status: "awaiting_confirmation", agentState: { ...initial, phase: "confirm_slot", pending: { ...action, slot } },
      });
      return (await read()).conversation.pending.id;
    }
    const morning = await propose("morning");
    const evening = await propose("evening");
    expect(morning).not.toBe(evening);
    const stale = await post({ text: "Yes", pendingId: morning });
    expect(await stale.json()).toEqual({ messages: [{ text: expect.stringMatching(/evening/i) }] });
    expect((await read()).conversation.pending).toEqual({ ...action, id: evening });
    expect(agentStep).not.toHaveBeenCalled();
    expect(await db.select().from(tmsWrites)).toEqual([]);
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb }));
    expect(await (await post({ text: "Yes", pendingId: evening })).json()).toEqual({ messages: [{ text: "Scheduled." }] });
    expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "ok", payload: { slot: "evening" } }]);
  });

  it("returns a partial slot draft without inventing a confirmable request", async () => {
    const { post, read } = await chat();
    const real = await vi.importActual<typeof import("@/lib/agent")>("@/lib/agent");
    vi.mocked(agentStep).mockImplementation(real.agentStep);
    vi.mocked(createLlmExtractor).mockReturnValue(async () => ({ intent: "provide_slot", slot: "evening", language: "en" }));
    expect((await read()).conversation.slotDraft).toBeNull();
    await post({ text: "evening" });
    expect((await read()).conversation).toMatchObject({
      phase: "collect_slot", pending: null, slotDraft: { slot: "evening" },
    });
  });

  it("replays only the original replies to a UUID even across concurrent retries, redaction and later turns", async () => {
    const { post, read, conversationId } = await chat();
    const body = { text: "Test Customer", clientId: randomUUID() };
    expect((await post({ ...body, clientId: "invalid" })).status).toBe(400);
    vi.mocked(agentStep).mockResolvedValueOnce({ state: initial, actions: [], replies: ["One", "Two"] });
    const original = { messages: [{ text: "One" }, { text: "Two" }] };
    const responses = await Promise.all([post(body), post(body)]);
    for (const response of responses) expect(await response.json()).toEqual(original);
    await setTakeover(conversationId, true);
    const silent = { ...body, clientId: randomUUID() };
    expect(await (await post(silent)).json()).toEqual({ messages: [] });
    await setTakeover(conversationId, false);
    expect(await (await post(silent)).json()).toEqual({ messages: [] });
    expect(await (await post(body)).json()).toEqual(original);
    expect(agentStep).toHaveBeenCalledTimes(1);
    const history = (await read()).messages;
    expect(history).toHaveLength(5);
    expect(history[1]).toMatchObject({ text: "Test ••••", clientId: body.clientId });
    expect(history[4]).toMatchObject({ text: "Test ••••", clientId: silent.clientId });
    expect((await listTimeline({ conversationId })).filter(e => e.type === "message_received")).toHaveLength(2);

    tmsApiKey = randomUUID();
    const other = await chat();
    vi.mocked(agentStep).mockResolvedValueOnce({ state: initial, actions: [], replies: ["Other"] });
    expect(await (await other.post(body)).json()).toEqual({ messages: [{ text: "Other" }] });
  });
});

describe("durable turns under contention", () => {
  it("saves STOP during a slow turn, suppresses that turn and finishes STOP when the lease clears", async () => {
    const { conversationId } = await start();
    const real = await vi.importActual<typeof import("@/lib/agent")>("@/lib/agent");
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    vi.mocked(agentStep).mockImplementation(real.agentStep).mockImplementationOnce(async () => {
      started.resolve();
      await resume.promise;
      return { state: initial, replies: ["Too late"], actions: [action] };
    });
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb, opted_out: true }));
    const earlier = send(conversationId, "yes");
    await started.promise;
    const stop = send(conversationId, "STOP");
    try {
      await vi.waitFor(async () => {
        const [row] = await db.select().from(conversations);
        expect(row.optedOut).toBe(true);
        expect(row.lockToken).toBeTruthy();
      });
    } finally {
      resume.resolve();
    }
    expect((await earlier).messages).toEqual([]);
    expect((await stop).messages).toHaveLength(1);
    expect(await db.select().from(tmsWrites)).toMatchObject([{ action: "opt_out", status: "ok" }]);
    const detail = await getConversationDetail(conversationId);
    expect(detail.messages.map(m => m.role)).toEqual(["agent", "customer", "customer", "agent"]);
    expect(detail.messages.map(m => m.text)).not.toContain("Too late");
  });

  it("stores STOP before waiting, returns retryable 409, and processes it on retry exactly once", async () => {
    const { token, conversationId } = await start();
    const context = { params: Promise.resolve({ token }) };
    const clientId = randomUUID();
    const stop = () => messageChat(request({ text: "STOP", clientId }), context);
    await db.update(conversations).set({ lockToken: "other", lockedUntil: new Date(Date.now() + 30_000) });
    const deadline = Date.now() + 100;
    vi.spyOn(tms, "requestDeadline").mockReturnValueOnce(deadline);
    const busy = await stop();
    expect(Date.now()).toBeGreaterThanOrEqual(deadline);
    expect(busy.status).toBe(409);
    expect(await busy.json()).toEqual({ error: expect.any(String), retryable: true });
    const detail = await getConversationDetail(conversationId);
    expect(detail.messages.at(-1)).toMatchObject({ role: "customer", text: "STOP", clientId });
    expect(detail.conversation.optedOut).toBe(true);
    expect(agentStep).not.toHaveBeenCalled();

    await db.update(conversations).set({ lockedUntil: new Date(Date.now() - 1) });
    const real = await vi.importActual<typeof import("@/lib/agent")>("@/lib/agent");
    vi.mocked(agentStep).mockImplementation(real.agentStep);
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb, opted_out: true }));
    const result = await (await stop()).json();
    expect(result.messages).toHaveLength(1);
    expect(await (await stop()).json()).toEqual(result);
    expect(agentStep).toHaveBeenCalledTimes(1);
    expect(await db.select().from(messages)).toHaveLength(3);
    expect(await db.select().from(tmsWrites)).toMatchObject([{ action: "opt_out", status: "ok" }]);
  });

  it("returns 503 to a busy eval caller and recovers its stored message without a browser retry", async () => {
    vi.stubEnv("TMS_API_KEY", undefined);
    const { conversationId } = await start();
    await db.update(conversations).set({ lockToken: "crashed", lockedUntil: new Date(Date.now() + 30_000) });
    vi.spyOn(tms, "requestDeadline").mockReturnValueOnce(Date.now() + 50);
    const response = await messageEval(request({ text: "Evening" }), params(conversationId));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: expect.any(String) });
    expect((await getConversationDetail(conversationId)).messages.at(-1)?.text).toBe("Evening");
    await db.update(conversations).set({ lockedUntil: new Date(0) });
    vi.mocked(agentStep).mockResolvedValueOnce({ state: initial, actions: [], replies: ["Which day?"] });
    await runTick();
    await runTick();
    expect(agentStep).toHaveBeenCalledTimes(1);
    expect((await getConversationDetail(conversationId)).messages.at(-1)?.text).toBe("Which day?");
  });

  it("renews an unexpired 30-second lease while working, then stops renewing", async () => {
    const { conversationId } = await start();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      await withLease(conversationId, Date.now() + 90_000, async row => {
        await db.update(conversations).set({ lockedUntil: new Date(Date.now() + 5_000) });
        await vi.advanceTimersByTimeAsync(10_000);
        const [renewed] = await db.select().from(conversations);
        expect(renewed.lockToken).toBe(row.lockToken);
        expect(+renewed.lockedUntil! - Date.now()).toBeGreaterThan(28_000);
        expect(+renewed.lockedUntil! - Date.now()).toBeLessThanOrEqual(30_000);
      });
      expect(vi.getTimerCount()).toBe(0);
      expect(await db.select().from(conversations)).toMatchObject([{ lockToken: null, lockedUntil: null }]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("changes after a booking", () => {
  async function book() {
    const { conversationId } = await start();
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb }));
    await send(conversationId);
    const { conversation } = await getConversationDetail(conversationId);
    const real = await vi.importActual<typeof import("@/lib/agent")>("@/lib/agent");
    vi.mocked(agentStep).mockImplementation(real.agentStep);
    const { resolved, rescuedPct, medianMinutesToResolve, costPerRescueInr } = await computeMetrics();
    expect(resolved).toBe(1);
    return {
      conversationId, resolvedAt: conversation.resolvedAt,
      metrics: { resolved, rescuedPct, medianMinutesToResolve, costPerRescueInr },
    };
  }

  it("hands a change to ops once while retaining the original booking and rescue metrics", async () => {
    const { conversationId, resolvedAt, metrics } = await book();
    expect((await send(conversationId, "thanks")).messages).toEqual([]);
    const change = await send(conversationId, "Actually change to tomorrow morning");
    expect(change.messages).toEqual([{ text: expect.stringMatching(/already saved.*team/i) }]);
    expect((await send(conversationId, "Change the date please")).messages).toEqual([]);
    const detail = await getConversationDetail(conversationId);
    expect(detail.conversation).toMatchObject({
      status: "handed_off", outcome: "reattempt", resolvedAt, agentState: { phase: "handed_off" },
    });
    expect(detail.timeline.filter(e => e.type === "handoff")).toHaveLength(1);
    expect(await db.select().from(tmsWrites)).toHaveLength(1);
    expect(await computeMetrics()).toMatchObject({ ...metrics, handedOff: 1, noReply: 0 });
  });

  it.each([false, true])("counts both a rescue and a later opt-out (recovery %s)", async recover => {
    vi.stubEnv("TMS_API_KEY", undefined);
    const { conversationId, resolvedAt, metrics } = await book();
    if (recover) vi.spyOn(TmsClient.prototype, "write").mockResolvedValueOnce({ status: "unknown" });
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb, opted_out: true }));
    expect((await send(conversationId, "STOP")).messages).toHaveLength(1);
    if (recover) await runTick(new Date(Date.now() + 121_000));
    expect((await send(conversationId, "change date")).messages).toEqual([]);
    const detail = await getConversationDetail(conversationId);
    expect(detail.conversation).toMatchObject({
      outcome: "reattempt", resolvedAt, optedOut: true, agentState: { optedOut: true, outcome: "reattempt" },
    });
    expect(await computeMetrics()).toMatchObject({ ...metrics, optedOut: 1 });
    expect(detail.timeline.filter(e => e.type === "opt_out")).toHaveLength(1);
  });
});

describe("takeover races", () => {
  it("rejects an ops tab that sends after another tab released takeover", async () => {
    const { conversationId } = await start();
    const cookie = await opsCookie();
    await setTakeover(conversationId, true);
    await setTakeover(conversationId, false);
    const response = await messageOps(request({ text: "stale" }, cookie), params(conversationId));
    expect(response.status).toBe(409);
    expect((await getConversationDetail(conversationId)).messages).toHaveLength(1);
  });

  it("drops a pincode reply if ops took over, replied and released during validation", async () => {
    const { conversationId } = await start();
    const cookie = await opsCookie();
    let manual: Response | undefined;
    fetchMock.mockImplementationOnce(async () => {
      await setTakeover(conversationId, true);
      manual = await messageOps(request({ text: "I'll check this." }, cookie), params(conversationId));
      await setTakeover(conversationId, false);
      return Response.json(pincode.body);
    });
    vi.mocked(agentStep).mockImplementationOnce(async (state, _, __, deps) => {
      await deps.checkPincode("400013");
      return { state: { ...state, phase: "confirm_address" }, replies: ["Confirm?"], actions: [] };
    });
    expect((await send(conversationId, "400013")).messages).toEqual([]);
    expect(manual?.status).toBe(200);
    const detail = await getConversationDetail(conversationId);
    expect(detail.conversation).toMatchObject({ status: "active", humanTakeover: false, takeoverVersion: 2 });
    expect(detail.messages.map(m => m.role)).toEqual(["agent", "customer", "ops"]);
    expect(await db.select().from(tmsWrites)).toEqual([]);
  });

  it("suppresses a completed write's reply after takeover and release mid-request", async () => {
    const { conversationId } = await start();
    fetchMock.mockImplementationOnce(async () => {
      await setTakeover(conversationId, true);
      await setTakeover(conversationId, false);
      return Response.json({ ...scheduled.body, awb });
    });
    expect(await send(conversationId)).toMatchObject({ status: "resolved", messages: [] });
    expect((await getConversationDetail(conversationId)).conversation.outcome).toBe("reattempt");
    expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "ok" }]);
  });

  it("rechecks takeover before a TMS retry, including scheduled recovery", async () => {
    vi.stubEnv("TMS_API_KEY", undefined);
    const { conversationId } = await start();
    fetchMock.mockImplementationOnce(async () => {
      await setTakeover(conversationId, true);
      await setTakeover(conversationId, false);
      return new Response(null, { status: 503 });
    });
    expect(await send(conversationId)).toMatchObject({ status: "active", messages: [] });
    await runTick(new Date(Date.now() + 121_000));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await db.select().from(tmsWrites)).toMatchObject([{ attempts: 1 }]);
    // A new explicit confirmation after release can resume the same write.
    fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb }));
    expect(await send(conversationId)).toMatchObject({ status: "resolved", messages: [{ text: "Scheduled." }] });
    expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "ok", attempts: 2, takeoverVersion: 2 }]);
  });
});

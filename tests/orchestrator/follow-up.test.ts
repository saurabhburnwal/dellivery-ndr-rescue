import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { conversations, messages, tmsWrites, voiceCalls } from "@/lib/db/schema";
import {
  getChat, getConversationDetail, handleCustomerMessage, runTick, sendOpsMessage,
  sendReminderIfDue, setTakeover, startConversation,
} from "@/lib/orchestrator";
import byAwb from "../fixtures/tms/ndr_by_awb.json";
import returned from "../fixtures/tms/rto_confirmed.json";
import scheduled from "../fixtures/tms/reattempt_ok.json";
import { voiceDatabase } from "../voice/database";

const db = voiceDatabase();
const fetchMock = vi.fn<typeof fetch>();
const { awb } = byAwb.body.data[0];
const minute = 60_000;
const replyAt = Date.parse("2026-12-27T06:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: replyAt - 30 * minute });
  vi.stubEnv("SESSION_SECRET", "temporary follow-up test secret");
  vi.stubEnv("TMS_BASE_URL", "https://tms.test");
  for (const key of ["TMS_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY", "NEBIUS_API_KEY"]) {
    vi.stubEnv(key, undefined);
  }
  vi.stubEnv("REMINDER_AFTER_MINUTES", "2");
  vi.stubEnv("VOICE_AFTER_MINUTES", "4");
  vi.stubGlobal("fetch", fetchMock.mockReset().mockResolvedValueOnce(Response.json(byAwb.body)));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function open() {
  const channel = "web";
  const chat = await startConversation({ awb, channel, tmsApiKey: randomUUID() });
  vi.setSystemTime(replyAt);
  const { conversationId } = chat;
  return {
    ...chat,
    send: (text: string) => handleCustomerMessage({ conversationId, text, channel }),
    detail: () => getConversationDetail(conversationId),
  };
}

async function tickAfter(ms: number) {
  vi.setSystemTime(replyAt + ms);
  const result = await runTick();
  expect(result.voiceDue).toEqual([]);
  return result.reminders;
}

it("writes one confirmed return after clarification and consent, with no retry on a later tick", async () => {
  const { send, detail } = await open();
  await send("I never ordered this");
  expect((await detail()).conversation.agentState.phase).toBe("clarify_refusal");
  expect((await send("No, cancel it")).status).toBe("awaiting_confirmation");
  expect(await db.select().from(tmsWrites)).toEqual([]);
  fetchMock.mockResolvedValueOnce(Response.json({ ...returned.body, awb }));
  expect((await send("yes")).status).toBe("rto");
  await tickAfter(3 * minute);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[1][0]).toBe(`https://tms.test/v1/shipments/${awb}/rto`);
  expect(await db.select().from(tmsWrites)).toMatchObject([{ action: "rto", status: "ok", attempts: 1 }]);
});

it.each(["web", "voice"] as const)("uses only the TMS for an address and preserves the street through %s confirmation", async channel => {
  vi.stubEnv("GROQ_API_KEY", "test-key");
  const { send, detail, conversationId } = await open();
  fetchMock.mockResolvedValueOnce(Response.json({ serviceable: true }));
  const reply = await send("42 MG Road, near CMH Hospital, Bengaluru 560038");
  expect(reply.status).toBe("awaiting_confirmation");
  const pending = (await detail()).conversation.agentState.pending;
  expect(pending).toMatchObject({ type: "address", line1: "42 MG Road", city: "Bengaluru", pincode: "560038" });
  fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb, address: pending }));
  expect((await handleCustomerMessage({ conversationId, text: "yes", channel })).status).toBe("resolved");
  expect(fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
    "/v1/ndr", "/v1/pincodes/560038", `/v1/shipments/${awb}/address`,
  ]);
  expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toMatchObject({ line1: "42 MG Road" });
});

it.each([
  ["morning instead", { phase: "confirm_slot", pending: { slot: "morning" } }],
  ["no", { phase: "collect_slot" }],
  ["I never ordered this", { phase: "clarify_refusal" }],
  ["Is that confirmed?", { phase: "confirm_slot", pending: { slot: "evening" } }],
] as const)("processes '%s' saved before the evening read-back", async (text, expected) => {
  const { send, detail } = await open();
  const [, answer] = await Promise.all([send("tomorrow evening"), send(text)]);
  const { conversation, messages } = await detail();
  expect(messages.slice(1, 4).map(m => m.role)).toEqual(["customer", "customer", "agent"]);
  expect(answer.messages).toHaveLength(1);
  expect(conversation.agentState).toMatchObject({ ...expected, turns: 2 });
  expect(await db.select().from(tmsWrites)).toEqual([]);
});

it("reminds once from the last customer message, hands off once and accepts a late yes for the same slot", async () => {
  const { send, detail, token } = await open();
  expect((await send("tomorrow evening")).status).toBe("awaiting_confirmation");
  const pending = { type: "reattempt", ...scheduled.body.next_attempt };
  expect((await getChat(token)).conversation.pending).toMatchObject(pending);
  expect(await tickAfter(2 * minute - 1)).toBe(0);
  expect((await Promise.all([tickAfter(2 * minute), tickAfter(2 * minute)])).sort()).toEqual([0, 1]);
  expect(await tickAfter(6 * minute - 1)).toBe(0);
  expect((await detail()).conversation.status).toBe("awaiting_confirmation");
  await Promise.all([tickAfter(6 * minute), tickAfter(6 * minute)]);
  const silent = await detail();
  expect(silent.conversation).toMatchObject({
    status: "no_reply", outcome: "no_reply", finishedAt: new Date(replyAt + 6 * minute),
    agentState: { phase: "confirm_slot", pending, reminderSent: true },
  });
  expect(silent.messages.at(-1)).toMatchObject({ role: "agent", text: expect.stringContaining("Mon, 28 Dec, evening") });
  expect(silent.timeline.filter(e => e.type === "reminder_sent")).toHaveLength(1);
  expect(silent.timeline.filter(e => e.type === "handoff")).toMatchObject([{ data: { reason: "no_reply" } }]);
  expect(await db.select().from(voiceCalls)).toEqual([]);
  expect(await db.select().from(tmsWrites)).toEqual([]);

  fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb }));
  expect((await send("yes")).status).toBe("resolved");
  expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "ok", payload: scheduled.body.next_attempt }]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("waits the configured interval after a delayed reminder and restores an unfinished slot", async () => {
  vi.stubEnv("REMINDER_AFTER_MINUTES", "3");
  vi.stubEnv("VOICE_AFTER_MINUTES", "5");
  const { send, detail } = await open();
  expect((await send("evening")).status).toBe("active");
  expect(await tickAfter(3 * minute - 1)).toBe(0);
  expect(await tickAfter(10 * minute)).toBe(1);
  await tickAfter(15 * minute - 1);
  expect((await detail()).conversation.status).toBe("active");
  await tickAfter(15 * minute);
  expect((await detail()).conversation.status).toBe("no_reply");
  expect((await send("tomorrow")).status).toBe("awaiting_confirmation");
  expect((await detail()).conversation).toMatchObject({
    outcome: null, finishedAt: null, agentState: { pending: scheduled.body.next_attempt },
  });
  expect(await tickAfter(23 * minute - 1)).toBe(0);
  expect((await detail()).timeline.filter(e => e.type === "handoff")).toHaveLength(1);
  expect(await tickAfter(23 * minute)).toBe(0);
  expect((await detail()).conversation.status).toBe("no_reply");
});

it("restarts the quiet wait after a correction and accepts a late yes for the new slot", async () => {
  const { conversationId, send, detail } = await open();
  await send("tomorrow evening");
  expect(await tickAfter(2 * minute)).toBe(1);
  vi.setSystemTime(replyAt + 3 * minute);
  await send("morning instead");
  expect(await tickAfter(9 * minute - 1)).toBe(0);
  expect(await sendReminderIfDue(conversationId, new Date(), true)).toBe(false);
  expect((await detail()).conversation.status).toBe("awaiting_confirmation");
  expect(await tickAfter(9 * minute)).toBe(0);
  expect(await tickAfter(20 * minute)).toBe(0);
  const next_attempt = { ...scheduled.body.next_attempt, slot: "morning" };
  const { conversation, timeline } = await detail();
  expect(conversation).toMatchObject({
    status: "no_reply", outcome: "no_reply", finishedAt: new Date(replyAt + 9 * minute),
    agentState: { phase: "confirm_slot", pending: next_attempt },
  });
  expect(timeline.filter(e => e.type === "handoff")).toMatchObject([{ data: { reason: "no_reply" } }]);
  expect(timeline.filter(e => e.type === "reminder_sent")).toHaveLength(1);
  expect(await db.select().from(voiceCalls)).toEqual([]);
  expect(await db.select().from(tmsWrites)).toEqual([]);
  fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb, next_attempt }));
  expect((await send("yes")).status).toBe("resolved");
  expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "ok", payload: next_attempt }]);
});

it.each([true, false])("uses saved order when a manual reminder and customer messages tie (answered: %s)", async answered => {
  const { conversationId, send, detail } = await open();
  await send("tomorrow evening");
  expect(await sendReminderIfDue(conversationId, new Date(), true)).toBe(true);
  if (answered) await send("morning instead");
  expect(await tickAfter(4 * minute)).toBe(0);
  expect((await detail()).conversation.status).toBe(answered ? "awaiting_confirmation" : "no_reply");
  expect(await tickAfter(6 * minute)).toBe(0);
  expect((await detail()).conversation.status).toBe("no_reply");
});

it("waits for an outgoing answer and skips chats with queued customer work", async () => {
  const { conversationId, send } = await open();
  await setTakeover(conversationId, true);
  await send("hello");
  await setTakeover(conversationId, false);
  expect(await tickAfter(2 * minute)).toBe(0);
  await setTakeover(conversationId, true);
  await sendOpsMessage(conversationId, "Can you pick a slot?");
  await setTakeover(conversationId, false);
  await db.insert(messages).values([
    { conversationId, role: "customer", text: "Tomorrow", channel: "web", queuedTurn: { takeoverVersion: 4, stop: false } },
    { conversationId, role: "agent", text: "Which day?", channel: "web" },
  ]);
  expect(await sendReminderIfDue(conversationId, new Date())).toBe(false);
  await db.update(messages).set({ queuedTurn: null });
  expect(await sendReminderIfDue(conversationId, new Date())).toBe(true);
});

it.each([
  { channel: "eval" }, { humanTakeover: true }, { optedOut: true }, { status: "resolved" },
] as const)("skips reminders and handoffs for %j", async patch => {
  const { send, detail } = await open();
  await send("tomorrow evening");
  await db.update(conversations).set(patch);
  expect(await tickAfter(2 * minute)).toBe(0);
  await db.update(conversations).set({
    channel: "web", humanTakeover: false, optedOut: false, status: "awaiting_confirmation",
  });
  expect(await tickAfter(3 * minute)).toBe(1);
  await db.update(conversations).set(patch);
  await tickAfter(10 * minute);
  const { timeline } = await detail();
  expect(timeline.filter(e => e.type === "reminder_sent")).toHaveLength(1);
  expect(timeline.filter(e => e.type === "handoff")).toEqual([]);
});

it("repeats the open proposal in the reminder, because a yes to it counts", async () => {
  const { send, detail } = await open();
  await send("I never ordered this");
  await send("No, cancel it");
  expect(await tickAfter(3 * minute)).toBe(1);
  expect((await detail()).messages.at(-1)?.text).toContain("cancel and return");
  expect(await db.select().from(tmsWrites)).toEqual([]);
});

it("reads the proposal back after a takeover instead of booking on the operator's yes", async () => {
  const { conversationId, send, detail } = await open();
  await send("tomorrow evening");
  await setTakeover(conversationId, true);
  await sendOpsMessage(conversationId, "Would Wednesday suit you better?");
  await setTakeover(conversationId, false);
  await send("yes");
  expect((await detail()).conversation.status).toBe("awaiting_confirmation");
  fetchMock.mockResolvedValueOnce(Response.json({ ...scheduled.body, awb }));
  await send("yes");
  expect((await detail()).conversation.status).toBe("resolved");
});

it("refuses an operator reply that promises money", async () => {
  const { conversationId, detail } = await open();
  await setTakeover(conversationId, true);
  await expect(sendOpsMessage(conversationId, "We'll give you 10% off")).rejects.toThrow();
  expect((await detail()).messages.some(message => message.role === "ops")).toBe(false);
  expect((await sendOpsMessage(conversationId, "We can't offer a discount")).messages).toHaveLength(1);
});

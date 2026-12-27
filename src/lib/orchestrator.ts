import { and, asc, desc, eq, ilike, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import {
  agentStep, createLlmExtractor, maskPII, openingMessage, reminderMessage, writeFailedMessage,
  type AgentStepResult, type AgentState, type BrandConfig, type Lang, type LlmUsage, type NdrContext,
  type Outcome, type ReasonCode, type Slot,
} from "./agent";
import { extractKeywords } from "./agent/keywords";
import { formatIstDate } from "./agent/policy";
import { contactFilter, customerPending } from "./chat-view";
import { conversationIdFor, decrypt, encrypt } from "./crypto";
import { getDb, type Database } from "./db";
import {
  brandConfigs, conversations, jobClaims, llmUsage, messages, tmsWrites, voiceCalls,
  type Channel, type Conversation, type ConversationStatus,
} from "./db/schema";
import { getEnv, requireEnv } from "./env";
import { appendTimeline, listTimeline } from "./timeline";
import { NotFoundError, ownsLease, withLease } from "./db/lease";
import { requestDeadline, TmsClient } from "./tms/client";
import { reconcileWrites, writeAction } from "./tms/journal";
import { browserCall, closeOpenCall, expired, finished, incoming, runCalls } from "./voice/calls";
import type { NdrEvent } from "./tms/types";

export type { Channel } from "./db/schema";

type StartInput = { awb: string; tmsApiKey: string; channel: Channel };
type MessageInput = { conversationId: string; text: string; channel: Channel };
type Reference = Pick<Conversation, "id" | "awb">;

export { NotFoundError };

// Coalesce identical opening reads on this worker. The unique primary key
// protects concurrent inserts on other workers before a lease row exists.
const starts = new Map<string, Promise<{ conversationId: string; token: string; messages: { text: string }[] }>>();

function clientFor(apiKey: string, deadline = requestDeadline()) {
  return new TmsClient({ baseUrl: requireEnv("TMS_BASE_URL"), apiKey, deadline });
}

function context(ndr: NdrEvent): NdrContext {
  return {
    awb: ndr.awb,
    ndrId: ndr.ndr_id,
    reasonCode: ndr.reason_code,
    brand: ndr.brand,
    preferredLanguage: ndr.customer.preferred_language ?? null,
    codAmount: ndr.cod_amount,
    city: ndr.address.city,
    attemptNo: ndr.attempt_no,
    firstName: ndr.customer.name.trim().split(/\s+/)[0] || undefined,
  };
}

const outcomes: Record<Outcome, ConversationStatus> = {
  reattempt: "resolved", address_update: "resolved", prepaid: "resolved",
  rto: "rto", opt_out: "opted_out", close_politely: "closed", no_reply: "no_reply", handoff: "handed_off",
};

function statusFor(state: AgentState): ConversationStatus {
  if (state.outcome) return outcomes[state.outcome];
  if (state.optedOut) return "opted_out";
  if (state.phase === "closed" || state.phase === "handed_off") return state.phase;
  return state.phase.startsWith("confirm_") || state.pending ? "awaiting_confirmation" : "active";
}

function eventRef({ id, awb }: Reference) {
  return { conversationId: id, awb };
}

async function recordMessages(
  db: Database, conversation: Reference, channel: Channel,
  role: "customer" | "agent" | "ops", texts: string[], createdAt = new Date(),
) {
  if (!texts.length) return [];
  const rows = await db.insert(messages).values(texts.map(text => ({
    conversationId: conversation.id, role, text, channel, createdAt,
  }))).returning({ id: messages.id });
  await Promise.all(rows.map(({ id }) => appendTimeline({
    ...eventRef(conversation),
    createdAt,
    type: role === "customer" ? "message_received" : "message_sent",
    data: { role, channel, messageId: id },
  }, db)));
  return texts.map(text => ({ text }));
}

async function brandFor(brand: string): Promise<BrandConfig | undefined> {
  const [config] = await getDb().select().from(brandConfigs).where(eq(brandConfigs.brand, brand));
  return config;
}

async function existingStart(id: string) {
  const db = getDb();
  const [row] = await db.select({
    token: conversations.token, firstContactAt: conversations.firstContactAt,
  }).from(conversations).where(eq(conversations.id, id));
  if (!row) return null;
  // Replay only the opening, never the customer's subsequent chat history.
  const opening = row.firstContactAt ? await db.select({ text: messages.text }).from(messages)
    .where(and(eq(messages.conversationId, id), eq(messages.role, "agent"),
      eq(messages.createdAt, row.firstContactAt))).orderBy(asc(messages.id)) : [];
  return { conversationId: id, token: row.token, messages: opening };
}

async function startFromSnapshot(ndr: NdrEvent, apiKey: string, channel: Channel) {
  const id = conversationIdFor(ndr.awb, apiKey);
  if (ndr.opted_out === true || ndr.customer.opted_out === true) return null;
  const { state, replies } = openingMessage(context(ndr), await brandFor(ndr.brand));
  const firstContactAt = new Date();
  return getDb().transaction(async tx => {
    const [row] = await tx.insert(conversations).values({
      id, token: nanoid(32), awb: ndr.awb, ndrId: ndr.ndr_id, tmsKeyEnc: encrypt(apiKey),
      reasonCode: ndr.reason_code, brand: ndr.brand, lang: state.lang, channel, ndr,
      agentState: state, firstContactAt, status: statusFor(state), outcome: state.outcome,
    }).onConflictDoNothing({ target: conversations.id })
      .returning({ token: conversations.token, id: conversations.id, awb: conversations.awb });
    if (!row) return null;
    await appendTimeline({ ...eventRef(row), type: "ndr_received", data: {
      ndrId: ndr.ndr_id, reasonCode: ndr.reason_code,
    } }, tx);
    const opening = await recordMessages(tx, row, channel, "agent", replies, firstContactAt);
    return { conversationId: id, token: row.token, messages: opening };
  });
}

export async function startConversation({ awb, tmsApiKey, channel }: StartInput, deadline = requestDeadline()) {
  const id = conversationIdFor(awb, tmsApiKey);
  const running = starts.get(id);
  if (running) return running;
  const start = async () => {
    const existing = await existingStart(id);
    if (existing) return existing;
    const ndr = await clientFor(tmsApiKey, deadline).getNdrByAwb(awb);
    if (!ndr || ndr.status === "closed") throw new NotFoundError("NDR not found");
    // A webhook or concurrent start may have won the insert while we read the NDR.
    const result = await startFromSnapshot(ndr, tmsApiKey, channel) ?? await existingStart(id);
    if (!result) throw new NotFoundError("Conversation not found");
    return result;
  };
  const pending = start();
  starts.set(id, pending);
  try {
    return await pending;
  } finally {
    starts.delete(id);
  }
}

async function getConversation(id: string, db = getDb()) {
  const conversation = await db.query.conversations.findFirst({
    where: eq(conversations.id, id),
    columns: { tmsKeyEnc: false, lockToken: false, lockedUntil: false },
  });
  if (!conversation) throw new NotFoundError("Conversation not found");
  return conversation;
}

async function recordUsage(conversationId: string, usage: LlmUsage) {
  await getDb().insert(llmUsage).values({ ...usage, conversationId, costInr: String(usage.costInr) });
}

function turnResult(status: ConversationStatus, messages: { text: string }[] = []) {
  return { messages, status, finished: finished(status) };
}

export async function handleCustomerMessage(input: MessageInput, deadline = requestDeadline()) {
  // Leave time to persist the result and release the lease before the response.
  const workUntil = deadline - 1500;
  const result = await withLease(input.conversationId, deadline, row => processTurn(input, row, workUntil));
  if (result) return result;
  const row = await getConversation(input.conversationId);
  if (row.humanTakeover || finished(row.status)) return turnResult(row.status);
  return turnResult(row.status, [{ text: writeFailedMessage(row.lang) }]);
}

async function processTurn({ conversationId, text, channel }: MessageInput, lease: Conversation, deadline: number) {
  const db = getDb();
  const conversation = await db.transaction(async tx => {
    const [row] = await tx.update(conversations).set({ lastCustomerAt: new Date() })
      .where(ownsLease(lease)).returning();
    if (!row) throw new NotFoundError("Conversation not found");
    await recordMessages(tx, row, channel, "customer", [text]);
    if (channel === "web" && row.voiceCallAt) await closeOpenCall(tx, row, true);
    return row;
  });
  if (conversation.status === "opted_out" || conversation.agentState.optedOut) {
    return turnResult(conversation.status);
  }

  // Explicit opt-outs bypass both the LLM and the usual terminal/takeover guard.
  const keyword = extractKeywords(text, {
    lang: conversation.lang, phase: conversation.agentState.phase,
    reasonCode: conversation.reasonCode, today: formatIstDate(new Date()),
  });
  const stop = keyword.intent === "stop";
  if (!stop && (conversation.humanTakeover || finished(conversation.status))) return turnResult(conversation.status);

  const env = getEnv();
  const client = clientFor(decrypt(conversation.tmsKeyEnc), deadline);
  const extract = stop ? async () => keyword
    : createLlmExtractor({ geminiKey: env.GEMINI_API_KEY, groqKey: env.GROQ_API_KEY });
  const ref = eventRef(conversation);
  let extractedUsage: LlmUsage | undefined;
  const brand = await brandFor(conversation.brand);
  const step = agentStep(conversation.agentState, context(conversation.ndr), text, {
    brand,
    now: () => new Date(),
    async extract(input, ctx) {
      const extraction = await extract(maskPII(input).masked, ctx);
      extractedUsage = extraction.usage;
      return extraction;
    },
    async checkPincode(pin) {
      const { serviceable } = await client.checkPincode(pin);
      await appendTimeline({ ...ref, type: "pincode_checked", data: { serviceable } });
      return { serviceable };
    },
  });

  let result: AgentStepResult;
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Turn deadline")), Math.max(0, deadline - Date.now()));
    });
    result = await Promise.race([step, timeout]);
  } catch {
    result = {
      state: { ...conversation.agentState, phase: "handed_off", outcome: "handoff", pending: undefined },
      replies: [writeFailedMessage(conversation.lang)], actions: [],
    };
  } finally {
    clearTimeout(timer);
  }
  const usage = result.usage ?? extractedUsage;
  if (usage) await recordUsage(conversationId, usage);
  await appendTimeline({ ...ref, type: "outcome_extracted", data: {
    phase: result.state.phase, outcome: result.state.outcome, actions: result.actions.map(a => a.type),
  } });

  let { state, replies } = result;
  const optingOut = result.actions.some(action => action.type === "opt_out");
  for (const action of result.actions) {
    const [current] = await db.select({ taken: conversations.humanTakeover, status: conversations.status })
      .from(conversations).where(ownsLease(conversation));
    if (!current || (!optingOut && (current.taken || finished(current.status)))) {
      return turnResult(current?.status ?? conversation.status);
    }
    const written = await writeAction(client, conversation, action);
    if (written === "opted_out") {
      state = { ...state, phase: "closed", outcome: "opt_out", optedOut: true, pending: undefined };
      replies = [];
      break;
    }
    if (written !== "ok") {
      state = { ...state, phase: "handed_off", outcome: "handoff", pending: undefined, optedOut: optingOut };
      // Even if the TMS is unreachable, honor STOP locally and confirm it once.
      if (!optingOut) replies = [writeFailedMessage(state.lang)];
      break;
    }
  }

  const status = statusFor(state);
  return db.transaction(async tx => {
    // A successful in-flight write remains a fact after takeover. An unfinished
    // agent turn must not change state or send a reply on the operator's behalf.
    const [current] = await tx.update(conversations).set({
      agentState: state, lang: state.lang, status, outcome: state.outcome ?? null,
      resolvedAt: status === "resolved" ? conversation.resolvedAt ?? new Date() : null,
      finishedAt: finished(status) ? new Date() : null,
    }).where(and(ownsLease(conversation), eq(conversations.status, conversation.status),
      !optingOut && !result.actions.length ? eq(conversations.humanTakeover, false) : undefined,
    )).returning();
    if (!current) return turnResult((await getConversation(conversationId, tx)).status);
    if (status === "handed_off") await appendTimeline({ ...ref, type: "handoff" }, tx);
    if (state.optedOut) await appendTimeline({ ...ref, type: "opt_out" }, tx);
    if (finished(status)) await closeOpenCall(tx, current);
    if (current.humanTakeover && !optingOut) return turnResult(status);
    return turnResult(status, await recordMessages(tx, conversation, channel, "agent", replies));
  });
}

function unansweredBefore(now: Date, minutes: number) {
  return and(
    inArray(conversations.status, ["active", "awaiting_confirmation"]),
    eq(conversations.humanTakeover, false),
    sql`${conversations.agentState}->>'optedOut' is distinct from 'true'`,
    isNull(conversations.lastCustomerAt),
    lte(conversations.firstContactAt, new Date(now.getTime() - minutes * 60_000)),
  );
}

function reminderDue(now: Date, manual = false) {
  return and(unansweredBefore(now, manual ? 0 : getEnv().REMINDER_AFTER_MINUTES),
    manual ? undefined : inArray(conversations.channel, ["web", "voice", "twilio"]),
    isNull(conversations.reminderSentAt), isNull(conversations.voiceCallAt),
    or(isNull(conversations.lockedUntil), lte(conversations.lockedUntil, sql`now()`)));
}

export async function sendReminderIfDue(conversationId: string, now: Date, manual = false): Promise<boolean> {
  return getDb().transaction(async tx => {
    // Conditional update claims the reminder even if two cron ticks overlap.
    const [row] = await tx.update(conversations).set({ reminderSentAt: now })
      .where(and(eq(conversations.id, conversationId), reminderDue(now, manual))).returning();
    if (!row) return false;
    const text = reminderMessage(row.agentState, context(row.ndr));
    await tx.update(conversations).set({ agentState: { ...row.agentState, reminderSent: true } })
      .where(eq(conversations.id, conversationId));
    await recordMessages(tx, row, row.channel, "agent", [text], now);
    await appendTimeline({ ...eventRef(row), type: "reminder_sent", createdAt: now }, tx);
    return true;
  });
}

export async function runTick(now = new Date(), deadline = requestDeadline()) {
  const db = getDb();
  const due = await db.select({ id: conversations.id }).from(conversations).where(reminderDue(now));
  let reminders = 0;
  for (const { id } of due) {
    if (Date.now() >= deadline) break;
    if (await sendReminderIfDue(id, now)) reminders++;
  }
  const voiceDue = await runCalls(now, deadline);
  await reconcileWrites(now, deadline);
  const ingested = getEnv().TMS_API_KEY && Date.now() < deadline
    ? (await ingestOpenNdrs(ingestCap, deadline)).started : 0;
  return { reminders, voiceDue, ingested };
}

export async function tickIfDue(deadline = requestDeadline()) {
  const [claimed] = await getDb().insert(jobClaims).values({ name: "tick" }).onConflictDoUpdate({
    target: jobClaims.name, set: { claimedAt: sql`now()` },
    setWhere: sql`${jobClaims.claimedAt} <= now() - interval '20 seconds'`,
  }).returning();
  if (claimed) await runTick(new Date(), deadline);
}

export async function getChat(token: string) {
  const db = getDb();
  const snapshot = () => db.select({
    conversation: {
      id: conversations.id, awb: conversations.awb, brand: conversations.brand,
      lang: conversations.lang, status: conversations.status, reasonCode: conversations.reasonCode,
      humanTakeover: conversations.humanTakeover, outcome: conversations.outcome,
    },
    ndr: conversations.ndr, state: conversations.agentState,
    bookedDate: sql<string | null>`${tmsWrites.payload}->>'date'`,
    bookedSlot: sql<Slot | null>`${tmsWrites.payload}->>'slot'`,
    call: { id: voiceCalls.id, status: voiceCalls.status, startedAt: voiceCalls.startedAt },
  }).from(conversations).leftJoin(voiceCalls, and(
    eq(voiceCalls.conversationId, conversations.id), eq(voiceCalls.kind, "browser"), isNull(voiceCalls.endedAt),
  )).leftJoin(tmsWrites, and(
    eq(tmsWrites.idempotencyKey, sql`${conversations.ndrId} || ':reattempt'`),
    eq(tmsWrites.conversationId, conversations.id), eq(tmsWrites.status, "ok"),
  )).where(eq(conversations.token, token));
  let [chat] = await snapshot();
  if (!chat) throw new NotFoundError("Conversation not found");
  if (chat.call && expired(chat.call, new Date())) {
    // Expiry can also change the conversation to no_reply in the same poll.
    await browserCall(chat.conversation.id, "expire");
    [chat] = await snapshot();
  }
  const { conversation, call, ndr, state, bookedDate, bookedSlot } = chat;
  const filter = contactFilter(ndr.customer);
  const history = await db.select({
    id: messages.id, role: messages.role, text: messages.text,
    channel: messages.channel, createdAt: messages.createdAt,
  }).from(messages).where(and(eq(messages.conversationId, conversation.id),
    inArray(messages.role, ["agent", "ops", "customer"]))).orderBy(asc(messages.id));
  return {
    conversation: {
      ...conversation, codAmount: ndr.cod_amount, city: ndr.address.city, attemptedAt: ndr.attempted_at,
      phase: state.phase,
      pending: conversation.humanTakeover || finished(conversation.status) ? null : customerPending(state, filter),
      scheduled: conversation.outcome === "reattempt" && bookedDate && bookedSlot
        ? { date: bookedDate, slot: bookedSlot } : null,
    },
    messages: history.map(message => ({ ...message, text: filter(message.text) })),
    incomingCall: call ? incoming(call) : null,
  };
}

async function chatId(token: string) {
  const [row] = await getDb().select({ id: conversations.id }).from(conversations)
    .where(eq(conversations.token, token));
  if (!row) throw new NotFoundError("Conversation not found");
  return row.id;
}

export async function handleChatMessage(
  token: string, text: string, channel: "web" | "voice" = "web", deadline = requestDeadline(),
) {
  const { messages } = await handleCustomerMessage({ conversationId: await chatId(token), text, channel }, deadline);
  return { messages };
}

export async function handleChatCall(token: string, action: "start" | "accept" | "decline" | "end") {
  return browserCall(await chatId(token), action);
}

type Filters = { status?: ConversationStatus; reason?: ReasonCode; brand?: string; lang?: Lang; q?: string };

export async function listConversations({ status, reason, brand, lang, q }: Filters = {}) {
  const search = q && `%${q}%`;
  const db = getDb();
  // Use the same message order as the thread, including when timestamps tie.
  const latest = db.select({
    role: messages.role, text: messages.text, createdAt: messages.createdAt,
  }).from(messages).where(eq(messages.conversationId, conversations.id))
    .orderBy(desc(messages.id)).limit(1).as("latest");
  const rows = await db.select({
    id: conversations.id, awb: conversations.awb, ndrId: conversations.ndrId,
    reasonCode: conversations.reasonCode, brand: conversations.brand, lang: conversations.lang,
    status: conversations.status, outcome: conversations.outcome, channel: conversations.channel,
    humanTakeover: conversations.humanTakeover, createdAt: conversations.createdAt,
    firstContactAt: conversations.firstContactAt, lastCustomerAt: conversations.lastCustomerAt,
    resolvedAt: conversations.resolvedAt, customerName: sql<string>`${conversations.ndr}->'customer'->>'name'`,
    phone: sql<string>`${conversations.ndr}->'customer'->>'phone'`,
    lastMessage: { role: latest.role, text: latest.text, createdAt: latest.createdAt },
  }).from(conversations).leftJoinLateral(latest, sql`true`).where(and(
    status ? eq(conversations.status, status) : undefined,
    reason ? eq(conversations.reasonCode, reason) : undefined,
    brand ? eq(conversations.brand, brand) : undefined,
    lang ? eq(conversations.lang, lang) : undefined,
    search ? or(
      ilike(conversations.awb, search), ilike(conversations.ndrId, search), ilike(conversations.brand, search),
      ilike(sql`${conversations.ndr}->'customer'->>'name'`, search),
    ) : undefined,
  )).orderBy(desc(conversations.createdAt), asc(conversations.id));
  return rows.map(({ phone, lastMessage, ...row }) => {
    if (!lastMessage) return { ...row, lastMessage: null };
    const filter = contactFilter({ name: row.customerName, phone });
    const text = Array.from(filter(lastMessage.text)).slice(0, 80).join("");
    return { ...row, lastMessage: { ...lastMessage, text } };
  });
}

export async function getConversationDetail(conversationId: string) {
  const conversation = await getConversation(conversationId);
  const history = await getDb().select().from(messages)
    .where(eq(messages.conversationId, conversationId)).orderBy(asc(messages.id));
  return { conversation, messages: history, timeline: await listTimeline({ conversationId }) };
}

export async function setTakeover(conversationId: string, on: boolean) {
  return getDb().transaction(async tx => {
    const [row] = await tx.update(conversations).set({ humanTakeover: on })
      .where(eq(conversations.id, conversationId)).returning();
    if (!row) throw new NotFoundError("Conversation not found");
    if (on) await closeOpenCall(tx, row);
    await appendTimeline({ ...eventRef(row), type: on ? "takeover_on" : "takeover_off" }, tx);
    return { humanTakeover: on };
  });
}

export async function sendOpsMessage(conversationId: string, text: string) {
  return getDb().transaction(async tx => {
    const [conversation] = await tx.select().from(conversations)
      .where(eq(conversations.id, conversationId)).for("update");
    if (!conversation) throw new NotFoundError("Conversation not found");
    if (conversation.status === "opted_out" || conversation.agentState.optedOut) return { messages: [] };
    return { messages: await recordMessages(tx, conversation, conversation.channel, "ops", [text]) };
  });
}

export function computeMetrics() {
  // Keep status totals, durations and costs on the same snapshot during live turns.
  return getDb().transaction(readMetrics, { isolationLevel: "repeatable read", accessMode: "read only" });
}

async function readMetrics(db: Database) {
  const groups = await db.select({
    status: conversations.status, reason: conversations.reasonCode, lang: conversations.lang, count: sql<number>`count(*)::int`,
  }).from(conversations).groupBy(conversations.status, conversations.reasonCode, conversations.lang);
  const byStatus: Record<string, number> = {};
  const byReason: Record<string, number> = {};
  const byLanguage: Record<string, number> = {};
  let contacted = 0;
  for (const { status, reason, lang, count } of groups) {
    byLanguage[lang] = (byLanguage[lang] ?? 0) + count;
    byStatus[status] = (byStatus[status] ?? 0) + count;
    byReason[reason] = (byReason[reason] ?? 0) + count;
    contacted += count;
  }
  const resolved = byStatus.resolved ?? 0;
  const [times] = await db.select({
    median: sql<number>`coalesce(percentile_cont(0.5) within group (
      order by extract(epoch from (${conversations.resolvedAt} - ${conversations.firstContactAt})) / 60
    ), 0)`.mapWith(Number),
  }).from(conversations).where(eq(conversations.status, "resolved"));
  const [cost] = await db.select({ total: sql`coalesce(sum(${llmUsage.costInr}), 0)`.mapWith(Number) }).from(llmUsage);
  const [writes] = await db.select({
    replays: sql`coalesce(sum(${tmsWrites.replays}), 0)`.mapWith(Number),
  }).from(tmsWrites);
  return {
    contacted, resolved, rescuedPct: contacted ? 100 * resolved / contacted : 0,
    medianMinutesToResolve: times.median, costPerRescueInr: resolved ? cost.total / resolved : null,
    byStatus, byReason, byLanguage, optedOut: byStatus.opted_out ?? 0,
    handedOff: (byStatus.handed_off ?? 0) + (byStatus.no_reply ?? 0),
    awaitingReply: (byStatus.active ?? 0) + (byStatus.awaiting_confirmation ?? 0),
    repeatedWritesPrevented: writes.replays,
  };
}

export function listBrands() {
  return getDb().select().from(brandConfigs).orderBy(asc(brandConfigs.brand));
}

export async function saveBrand(config: BrandConfig) {
  const [saved] = await getDb().insert(brandConfigs).values(config)
    .onConflictDoUpdate({ target: brandConfigs.brand, set: { ...config, updatedAt: new Date() } }).returning();
  return saved;
}

export async function startDemoNdr(input: { reason_code: ReasonCode; language: Lang }, deadline = requestDeadline()) {
  const apiKey = requireEnv("TMS_API_KEY");
  const ndr = await clientFor(apiKey, deadline).createSandboxNdr({ ...input, customer_name: "Demo Customer" });
  const result = await startFromSnapshot(ndr, apiKey, "web")
    ?? await existingStart(conversationIdFor(ndr.awb, apiKey));
  if (!result) throw new NotFoundError("Conversation not found");
  return result;
}

const ingestCap = 10;
export async function ingestOpenNdrs(limit = ingestCap, deadline = requestDeadline()) {
  const apiKey = requireEnv("TMS_API_KEY");
  const client = clientFor(apiKey, deadline);
  const cap = Math.min(limit, ingestCap);
  let started = 0;
  let page: number | null = 1;
  while (page !== null && started < cap && Date.now() < deadline) {
    const { items, nextPage } = await client.listNdr({ status: "open", page, perPage: 50 });
    if (!items.length) break;
    const ids = items.map(ndr => conversationIdFor(ndr.awb, apiKey));
    const known = await getDb().select({ id: conversations.id }).from(conversations)
      .where(inArray(conversations.id, ids));
    const existing = new Set(known.map(row => row.id));
    for (const [i, ndr] of items.entries()) {
      if (existing.has(ids[i]) || ndr.status === "closed") continue;
      if (await startFromSnapshot(ndr, apiKey, "web")) started++;
      if (started >= cap || Date.now() >= deadline) break;
    }
    if (nextPage === null || nextPage <= page) break;
    page = nextPage;
  }
  return { started };
}

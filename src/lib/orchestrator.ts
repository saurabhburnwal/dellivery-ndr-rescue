import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import {
  openingMessage, reminderMessage, type BrandConfig, type Lang, type ReasonCode, type Slot,
} from "./agent";
import { contactFilter } from "./chat-view";
import { conversationIdFor, decrypt, encrypt } from "./crypto";
import { getDb, type Database } from "./db";
import {
  brandConfigs, conversations, jobClaims, llmUsage, messages, tmsWrites, voiceCalls,
  type Channel, type ConversationStatus,
} from "./db/schema";
import { getEnv, requireEnv } from "./env";
import { appendTimeline, listTimeline } from "./timeline";
import { NotFoundError, TakeoverRequiredError } from "./db/lease";
import { statusFor } from "./db/lifecycle";
import { checkBackgroundKeys, withBackgroundTms, type Priority } from "./tms/bucket";
import { requestDeadline, TmsClient, TmsDeferred, TmsError, tmsKeyHash } from "./tms/client";
import { reconcileWrites } from "./tms/journal";
import { browserCall, closeOpenCall, expired, incoming, runCalls } from "./voice/calls";
import type { NdrEvent } from "./tms/types";
import { brandFor, clientFor, context, eventRef, recordMessages } from "./orchestrator/shared";
import { handleCustomerMessage, resumeTurns, type ChatOptions } from "./orchestrator/inbox";
import { chatProposal } from "./orchestrator/confirmation";

export { handleCustomerMessage };
export type { Channel } from "./db/schema";

type StartInput = { awb: string; tmsApiKey: string; channel: Channel };

export { NotFoundError };

// Coalesce identical opening reads on this worker. The unique primary key
// protects concurrent inserts on other workers before a lease row exists.
const starts = new Map<string, Promise<{ conversationId: string; token: string; messages: { text: string }[] }>>();

async function existingStart(id: string) {
  const db = getDb();
  const [row] = await db.select({
    token: conversations.token, firstContactAt: conversations.firstContactAt,
  }).from(conversations).where(eq(conversations.id, id));
  if (!row) return null;
  // Replay only the opening, never the customer's subsequent chat history.
  const opening = row.firstContactAt ? await db.select({ text: messages.text }).from(messages)
    .where(and(eq(messages.conversationId, id), eq(messages.role, "agent"),
      isNull(messages.replyToId), eq(messages.createdAt, row.firstContactAt))).orderBy(asc(messages.id)) : [];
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

function unansweredBefore(now: Date, minutes: number) {
  return and(
    inArray(conversations.status, ["active", "awaiting_confirmation"]),
    eq(conversations.humanTakeover, false),
    eq(conversations.optedOut, false),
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

export function runTick(now = new Date(), deadline = requestDeadline()) {
  return withBackgroundTms(() => tick(now, deadline));
}

async function resumeWhenReady(deadline: number) {
  // The turn handler treats a failed pincode check as a handoff. Leave work
  // queued before taking a lease if its key is already paused or reserved.
  const pending = await getDb().select({ key: conversations.tmsKeyEnc }).from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(isNotNull(messages.queuedTurn)).groupBy(conversations.id)
    .orderBy(sql`min(${messages.id})`).limit(28);
  if (!pending.length) return;
  const keys = new Set(pending.map(({ key }) => tmsKeyHash(decrypt(key))));
  if (await checkBackgroundKeys([...keys])) await resumeTurns(deadline);
}

async function tick(now: Date, deadline: number) {
  const db = getDb();
  const due = await db.select({ id: conversations.id }).from(conversations).where(reminderDue(now));
  let reminders = 0;
  for (const { id } of due) {
    if (Date.now() >= deadline) break;
    if (await sendReminderIfDue(id, now)) reminders++;
  }
  const voiceDue = await runCalls(now, deadline);
  let ingested = 0;
  try {
    await resumeWhenReady(deadline);
    const writes = await reconcileWrites(now, deadline);
    if (writes === "done" && getEnv().TMS_API_KEY && Date.now() < deadline) {
      ingested = (await ingestOpenNdrs(ingestCap, deadline)).started;
    }
  } catch (error) {
    if (!(error instanceof TmsDeferred)) throw error;
  }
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
    ndr: conversations.ndr, state: conversations.agentState, optedOut: conversations.optedOut,
    bookedDate: sql<string | null>`${tmsWrites.payload}->>'date'`,
    bookedSlot: sql<Slot | null>`${tmsWrites.payload}->>'slot'`,
    call: {
      id: voiceCalls.id, status: voiceCalls.status, kind: voiceCalls.kind,
      startedAt: voiceCalls.startedAt, heartbeatAt: voiceCalls.heartbeatAt,
    },
  }).from(conversations).leftJoin(voiceCalls, and(
    eq(voiceCalls.conversationId, conversations.id), isNull(voiceCalls.endedAt),
  )).leftJoin(tmsWrites, and(
    eq(tmsWrites.idempotencyKey, sql`${conversations.ndrId} || ':reattempt'`),
    eq(tmsWrites.conversationId, conversations.id), eq(tmsWrites.status, "ok"),
  )).where(eq(conversations.token, token));
  let [chat] = await snapshot();
  if (!chat) throw new NotFoundError("Conversation not found");
  if (chat.call && (expired(chat.call, new Date()) || (chat.call.kind === "browser" && chat.call.status === "active"))) {
    // Expiry can also change the conversation to no_reply in the same poll.
    const { incomingCall } = await browserCall(chat.conversation.id, "heartbeat");
    if (!incomingCall || incomingCall.id !== String(chat.call.id)) [chat] = await snapshot();
  }
  const { conversation, call, ndr, state, bookedDate, bookedSlot } = chat;
  const filter = contactFilter(ndr.customer);
  const history = await db.select({
    id: messages.id, role: messages.role, text: messages.text, clientId: messages.clientId,
    channel: messages.channel, createdAt: messages.createdAt,
  }).from(messages).where(and(eq(messages.conversationId, conversation.id),
    inArray(messages.role, ["agent", "ops", "customer"]))).orderBy(asc(messages.id));
  return {
    conversation: {
      ...conversation, codAmount: ndr.cod_amount, city: ndr.address.city, attemptedAt: ndr.attempted_at,
      phase: state.phase,
      ...chatProposal({ ...conversation, optedOut: chat.optedOut }, state, filter),
      scheduled: conversation.outcome === "reattempt" && bookedDate && bookedSlot
        ? { date: bookedDate, slot: bookedSlot } : null,
    },
    messages: history.map(message => ({ ...message, text: filter(message.text) })),
    incomingCall: call?.kind === "browser" ? incoming(call) : null,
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
  options: ChatOptions = {},
) {
  const { messages } = await handleCustomerMessage({ conversationId: await chatId(token), text, channel, ...options }, deadline);
  return { messages };
}

export async function handleChatCall(token: string, action: "start" | "accept" | "decline" | "end") {
  return browserCall(await chatId(token), action);
}

type Filters = { status?: ConversationStatus; reason?: ReasonCode; brand?: string; lang?: Lang; q?: string };

export async function listConversations({ status, reason, brand, lang, q }: Filters = {}) {
  const search = q && `%${q}%`;
  const db = getDb();
  // Keep creation order within each priority. Limit IDs before looking up
  // message previews or extracting customer details from the NDR snapshots.
  const order = [
    desc(sql`(${conversations.humanTakeover} or ${conversations.status} = 'handed_off')`),
    desc(conversations.createdAt), asc(conversations.id),
  ];
  const queue = db.select({
    id: conversations.id, total: sql<number>`(count(*) over ())::int`.as("total"),
  }).from(conversations).where(and(
    status ? eq(conversations.status, status) : undefined,
    reason ? eq(conversations.reasonCode, reason) : undefined,
    brand ? eq(conversations.brand, brand) : undefined,
    lang ? eq(conversations.lang, lang) : undefined,
    search ? or(
      ilike(conversations.awb, search), ilike(conversations.ndrId, search), ilike(conversations.brand, search),
      ilike(sql`${conversations.ndr}->'customer'->>'name'`, search),
    ) : undefined,
  )).orderBy(...order).limit(100).as("queue");
  // Use the same message order as the thread, including when timestamps tie.
  const latest = db.select({
    role: messages.role, text: messages.text, createdAt: messages.createdAt,
  }).from(messages).where(eq(messages.conversationId, conversations.id))
    .orderBy(desc(messages.id)).limit(1).as("latest");
  const rows = await db.select({
    total: queue.total,
    row: {
      id: conversations.id, awb: conversations.awb, ndrId: conversations.ndrId,
      reasonCode: conversations.reasonCode, brand: conversations.brand, lang: conversations.lang,
      status: conversations.status, outcome: conversations.outcome, channel: conversations.channel,
      humanTakeover: conversations.humanTakeover, createdAt: conversations.createdAt,
      firstContactAt: conversations.firstContactAt, lastCustomerAt: conversations.lastCustomerAt,
      resolvedAt: conversations.resolvedAt, customerName: sql<string>`${conversations.ndr}->'customer'->>'name'`,
    },
    phone: sql<string>`${conversations.ndr}->'customer'->>'phone'`,
    lastMessage: { role: latest.role, text: latest.text, createdAt: latest.createdAt },
  }).from(queue).innerJoin(conversations, eq(queue.id, conversations.id))
    .leftJoinLateral(latest, sql`true`).orderBy(...order);
  const items = rows.map(({ row, phone, lastMessage }) => {
    if (!lastMessage) return { ...row, lastMessage: null };
    const filter = contactFilter({ name: row.customerName, phone });
    const text = Array.from(filter(lastMessage.text)).slice(0, 80).join("");
    return { ...row, lastMessage: { ...lastMessage, text } };
  });
  return { conversations: items, total: rows[0]?.total ?? 0 };
}

export async function getConversationDetail(conversationId: string) {
  const conversation = await getConversation(conversationId);
  const history = await getDb().select({
    id: messages.id, conversationId: messages.conversationId, role: messages.role,
    text: messages.text, channel: messages.channel, createdAt: messages.createdAt, clientId: messages.clientId,
  }).from(messages)
    .where(eq(messages.conversationId, conversationId)).orderBy(asc(messages.id));
  return { conversation, messages: history, timeline: await listTimeline({ conversationId }) };
}

export async function setTakeover(conversationId: string, on: boolean) {
  return getDb().transaction(async tx => {
    const [row] = await tx.update(conversations).set({
      humanTakeover: on,
      takeoverVersion: sql`${conversations.takeoverVersion} + case when ${conversations.humanTakeover} = ${on} then 0 else 1 end`,
    })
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
    if (!conversation.humanTakeover) throw new TakeoverRequiredError();
    if (conversation.optedOut || conversation.status === "opted_out") return { messages: [] };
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
  const reasonsByLanguage: Record<string, Record<string, number>> = {};
  let contacted = 0;
  for (const { status, reason, lang, count } of groups) {
    const issues = reasonsByLanguage[lang] ??= {};
    issues[reason] = (issues[reason] ?? 0) + count;
    byLanguage[lang] = (byLanguage[lang] ?? 0) + count;
    byStatus[status] = (byStatus[status] ?? 0) + count;
    byReason[reason] = (byReason[reason] ?? 0) + count;
    contacted += count;
  }
  // Use the saved outcome after handoff or STOP. Older rows may only have a status.
  const rescued = or(isNotNull(conversations.resolvedAt), eq(conversations.status, "resolved"),
    inArray(conversations.outcome, ["reattempt", "address_update", "prepaid"]));
  const [times] = await db.select({
    resolved: sql<number>`count(*) filter (where ${rescued})::int`,
    optedOut: sql<number>`count(*) filter (where ${conversations.optedOut})::int`,
    median: sql<number>`coalesce(percentile_cont(0.5) within group (
      order by extract(epoch from (${conversations.resolvedAt} - ${conversations.firstContactAt})) / 60
    ) filter (where ${rescued}), 0)`.mapWith(Number),
  }).from(conversations);
  const { resolved, optedOut } = times;
  const [cost] = await db.select({ total: sql`coalesce(sum(${llmUsage.costInr}), 0)`.mapWith(Number) }).from(llmUsage);
  const [writes] = await db.select({
    replays: sql`coalesce(sum(${tmsWrites.replays}), 0)`.mapWith(Number),
  }).from(tmsWrites);
  return {
    contacted, resolved, rescuedPct: contacted ? 100 * resolved / contacted : 0,
    medianMinutesToResolve: times.median, costPerRescueInr: resolved ? cost.total / resolved : null,
    byStatus, byReason, byLanguage, reasonsByLanguage, optedOut,
    handedOff: (byStatus.handed_off ?? 0) + (byStatus.no_reply ?? 0),
    awaitingReply: (byStatus.active ?? 0) + (byStatus.awaiting_confirmation ?? 0),
    repeatedWritesPrevented: writes.replays,
  };
}

export async function listShipmentBrands() {
  const rows = await getDb().selectDistinct({ brand: conversations.brand })
    .from(conversations).orderBy(asc(conversations.brand));
  return rows.map(row => row.brand);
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
export async function ingestOpenNdrs(limit = ingestCap, deadline = requestDeadline(), priority: Priority = "background") {
  const apiKey = requireEnv("TMS_API_KEY");
  const client = new TmsClient({ baseUrl: requireEnv("TMS_BASE_URL"), apiKey, deadline, priority });
  const db = getDb();
  const cap = Math.min(limit, ingestCap);
  const budget = { remaining: 3 }; // Includes HTTP retries during manual ingest.
  const name = `ingest:${client.keyHash}`;
  const [cursor] = await db.select({ nextPage: jobClaims.nextPage }).from(jobClaims).where(eq(jobClaims.name, name));
  let older = Math.max(2, cursor?.nextPage ?? 2);
  let started = 0;
  let page = 1;
  while (budget.remaining > 0 && started < cap && Date.now() < deadline) {
    let result;
    try {
      result = await client.listNdr({ status: "open", page, perPage: 50 }, budget);
    } catch (error) {
      if (error instanceof TmsDeferred) break;
      // A shrinking feed can invalidate a previously valid page.
      if (page > 2 && error instanceof TmsError && [400, 404].includes(error.status)) {
        older = 2;
        break;
      }
      throw error;
    }
    const { items, nextPage } = result;
    if (!items.length) {
      older = 2;
      break;
    }
    const ids = items.map(ndr => conversationIdFor(ndr.awb, apiKey));
    const known = await db.select({ id: conversations.id }).from(conversations)
      .where(inArray(conversations.id, ids));
    const existing = new Set(known.map(row => row.id));
    for (const [i, ndr] of items.entries()) {
      if (existing.has(ids[i]) || ndr.status === "closed") continue;
      if (await startFromSnapshot(ndr, apiKey, "web")) started++;
      if (started >= cap || Date.now() >= deadline) break;
    }
    // Revisit a partially consumed page. Known IDs let the next tick continue.
    if (started >= cap || Date.now() >= deadline) break;
    if (nextPage === null || nextPage <= page) {
      older = 2;
      break;
    }
    older = page === 1 ? Math.max(older, nextPage) : nextPage;
    page = older;
  }
  if (older !== (cursor?.nextPage ?? 2)) {
    // An overlapping ops poll or tick may already have advanced this cursor.
    await db.insert(jobClaims).values({ name, nextPage: older }).onConflictDoUpdate({
      target: jobClaims.name, set: { nextPage: older, claimedAt: sql`now()` },
      setWhere: sql`${jobClaims.nextPage} is not distinct from ${cursor?.nextPage ?? null}`,
    });
  }
  return { started };
}

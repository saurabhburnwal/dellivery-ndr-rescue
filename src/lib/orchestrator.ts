import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import {
  openingMessage, type BrandConfig, type Lang, type ReasonCode, type Slot,
} from "./agent";
import { promisesMoney } from "./agent/consent";
import { contactFilter } from "./chat-view";
import { conversationIdFor, decrypt, encrypt } from "./crypto";
import { getDb, type Database } from "./db";
import {
  brandConfigs, conversations, jobClaims, llmUsage, messages, tmsWrites, voiceCalls,
  type Channel, type ConversationStatus,
} from "./db/schema";
import { getEnv, requireEnv } from "./env";
import { appendTimeline, listTimeline } from "./timeline";
import { NotFoundError, PromiseError, TakeoverRequiredError } from "./db/lease";
import { canCloseChat, statusFor, transition } from "./db/lifecycle";
import { checkBackgroundKeys, withBackgroundTms, type Priority } from "./tms/bucket";
import { requestDeadline, TmsClient, TmsDeferred, TmsError, tmsKeyHash } from "./tms/client";
import { reconcileWrites } from "./tms/journal";
import { browserCall, closeOpenCall, expired, incoming, runCalls } from "./voice/calls";
import type { NdrEvent } from "./tms/types";
import { attemptsFor, blocksNewAttempt, canStart, customerOptedOut, demoCustomer } from "./orchestrator/attempts";
import { brandFor, clientFor, context, eventRef, recordMessages } from "./orchestrator/shared";
import { handleCustomerMessage, resumeTurns, type ChatOptions } from "./orchestrator/inbox";
import { runFollowUps, sendReminderIfDue } from "./orchestrator/follow-up";
import { chatProposal } from "./orchestrator/confirmation";

export { handleCustomerMessage, sendReminderIfDue };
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
  if (!row) throw new NotFoundError("Conversation not found");
  // Replay only the opening, never the customer's subsequent chat history.
  const opening = row.firstContactAt ? await db.select({ text: messages.text }).from(messages)
    .where(and(eq(messages.conversationId, id), eq(messages.role, "agent"),
      isNull(messages.replyToId), eq(messages.createdAt, row.firstContactAt))).orderBy(asc(messages.id)) : [];
  return { conversationId: id, token: row.token, messages: opening };
}

async function startFromSnapshot(ndr: NdrEvent, apiKey: string, channel: Channel) {
  const firstId = conversationIdFor(ndr.awb, apiKey);
  const brand = await brandFor(ndr.brand);
  return getDb().transaction(async tx => {
    if (await customerOptedOut(tx, ndr, channel, apiKey)) return null;
    // Serialize later attempts on the original row. Recheck after the lock in
    // case a poll and a webhook saw different snapshots at the same time.
    const [first] = await tx.select({ id: conversations.id }).from(conversations)
      .where(eq(conversations.id, firstId)).for("update");
    const prior = first ? await attemptsFor([ndr.awb], apiKey, tx) : [];
    if (!canStart(ndr, prior)) return null;
    const id = first ? conversationIdFor(ndr.awb, apiKey, ndr.ndr_id) : firstId;
    const { state, replies } = openingMessage(context(ndr), brand);
    const firstContactAt = new Date();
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

async function startOrReplay(ndr: NdrEvent, apiKey: string, channel: Channel) {
  const created = await startFromSnapshot(ndr, apiKey, channel);
  if (created) return created;
  // A simultaneous start may have won the insert.
  const prior = await attemptsFor([ndr.awb], apiKey);
  const existing = prior.find(row => row.ndrId === ndr.ndr_id) ?? prior[0];
  if (!existing) throw new NotFoundError("Conversation not found");
  return existingStart(existing.id);
}

export async function startConversation({ awb, tmsApiKey, channel }: StartInput, deadline = requestDeadline()) {
  const id = conversationIdFor(awb, tmsApiKey);
  const running = starts.get(id);
  if (running) return running;
  const start = async () => {
    const prior = await attemptsFor([awb], tmsApiKey);
    const current = prior.find(blocksNewAttempt);
    if (current) return existingStart(current.id);
    const ndr = await clientFor(tmsApiKey, deadline).getNdrByAwb(awb);
    const same = prior.find(row => row.ndrId === ndr?.ndr_id);
    if (same) return existingStart(same.id);
    if (!ndr || !canStart(ndr, prior)) {
      if (prior.length) return existingStart(prior[0].id);
      throw new NotFoundError("NDR not found");
    }
    return startOrReplay(ndr, tmsApiKey, channel);
  };
  const pending = start();
  starts.set(id, pending);
  try {
    return await pending;
  } finally {
    starts.delete(id);
  }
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

export function runMaintenanceTick(now: Date) {
  return withBackgroundTms(() => tick(now, requestDeadline(), false));
}

async function tick(now: Date, deadline: number, outreach = true) {
  const reminders = outreach ? await runFollowUps(now, deadline) : 0;
  const voiceDue = outreach ? await runCalls(now, deadline) : [];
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

type Filters = { status?: ConversationStatus; reason?: ReasonCode; brand?: string; lang?: Lang; q?: string; page?: number };

export async function listConversations({ status, reason, brand, lang, q, page = 1 }: Filters = {}) {
  const pageSize = 100;
  const search = q && `%${q}%`;
  const db = getDb();
  // Keep creation order within each priority. Limit IDs before looking up
  // message previews or extracting customer details from the NDR snapshots.
  const order = [
    desc(sql`(${conversations.humanTakeover} or ${conversations.status} = 'handed_off')`),
    desc(conversations.createdAt), asc(conversations.id),
  ];
  const filters = and(
    status ? eq(conversations.status, status) : undefined,
    reason ? eq(conversations.reasonCode, reason) : undefined,
    brand ? eq(conversations.brand, brand) : undefined,
    lang ? eq(conversations.lang, lang) : undefined,
    search ? or(
      ilike(conversations.awb, search), ilike(conversations.ndrId, search), ilike(conversations.brand, search),
      ilike(sql`${conversations.ndr}->'customer'->>'name'`, search),
    ) : undefined,
  );
  const queue = db.select({
    id: conversations.id, total: sql<number>`(count(*) over ())::int`.as("total"),
  }).from(conversations).where(filters).orderBy(...order).limit(pageSize).offset((page - 1) * pageSize).as("queue");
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
  // An offset past the end leaves no row to carry the window count.
  const total = rows[0]?.total ?? (page === 1 ? 0 : await db.$count(conversations, filters));
  return { conversations: items, total, page, pageSize };
}

export async function getConversationDetail(conversationId: string) {
  const db = getDb();
  const row = await db.query.conversations.findFirst({
    where: eq(conversations.id, conversationId),
    columns: { lockToken: false, lockedUntil: false },
  });
  if (!row) throw new NotFoundError("Conversation not found");
  const { tmsKeyEnc, ...conversation } = row;
  const history = await db.select({
    id: messages.id, conversationId: messages.conversationId, role: messages.role,
    text: messages.text, channel: messages.channel, createdAt: messages.createdAt, clientId: messages.clientId,
  }).from(messages)
    .where(eq(messages.conversationId, conversationId)).orderBy(asc(messages.id));
  const timeline = await listTimeline({ awb: conversation.awb });
  if (timeline.every(event => event.conversationId === conversationId)) {
    return { conversation, messages: history, timeline };
  }
  // A second TMS account can use the same waybill number.
  const attempts = await attemptsFor([conversation.awb], decrypt(tmsKeyEnc));
  const ids = new Set(attempts.map(attempt => attempt.id));
  return { conversation, messages: history, timeline: timeline.filter(event => ids.has(event.conversationId)) };
}

export async function getShipmentHistory(conversationId: string) {
  const deadline = Date.now() + 8_000;
  const [row] = await getDb().select({
    awb: conversations.awb, ndr: conversations.ndr, key: conversations.tmsKeyEnc,
  }).from(conversations).where(eq(conversations.id, conversationId));
  if (!row) throw new NotFoundError("Conversation not found");

  let shipment;
  try {
    shipment = await clientFor(decrypt(row.key), deadline).getShipment(row.awb);
  } catch {
    return null;
  }
  if (shipment.awb !== row.awb) return null;
  const { status, next_attempt, payment_mode, opted_out, timeline, address } = shipment;
  return {
    shipment: {
      status, nextAttempt: next_attempt && { date: next_attempt.date, slot: next_attempt.slot },
      paymentMode: payment_mode, optedOut: opted_out,
      location: { city: address.city, pincode: address.pincode },
    },
    timeline: timeline.map(({ event, at, detail }) => ({
      event, at,
      // A payment link is for the customer only.
      detail: (typeof detail === "object" && detail ? JSON.stringify(detail) : String(detail ?? ""))
        .replace(/https?:\/\/[^\s"]+/g, "[link]"),
    })),
    attemptNo: row.ndr.attempt_no,
    courierRemark: row.ndr.courier_remark ?? null,
  };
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

export async function closeChat(conversationId: string) {
  return getDb().transaction(async tx => {
    const [row] = await tx.select().from(conversations).where(eq(conversations.id, conversationId)).for("update");
    if (!row) throw new NotFoundError("Conversation not found");
    if (!canCloseChat(row) || (row.lockedUntil && row.lockedUntil > new Date())) return null;
    const update = transition(row, {
      ...row.agentState, phase: "closed", outcome: "close_politely", pending: undefined, slotDraft: undefined,
    });
    await tx.update(conversations).set({
      ...update, humanTakeover: false, takeoverVersion: row.takeoverVersion + 1,
    }).where(eq(conversations.id, conversationId));
    await appendTimeline({ ...eventRef(row), type: "takeover_off", data: { closed: true } }, tx);
    return { status: update.status, humanTakeover: false };
  });
}

export async function sendOpsMessage(conversationId: string, text: string) {
  if (promisesMoney(text)) throw new PromiseError();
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
  // Use the saved outcome after handoff or STOP. Older rows may only have a status.
  const rescued = or(isNotNull(conversations.resolvedAt), eq(conversations.status, "resolved"),
    inArray(conversations.outcome, ["reattempt", "address_update", "prepaid"]));
  const hasReply = isNotNull(conversations.lastCustomerAt);
  const bySource = {
    feed: { contacted: 0, replied: 0, resolved: 0, rescuedReplies: 0 },
    demo: { contacted: 0, replied: 0, resolved: 0, rescuedReplies: 0 },
    eval: { contacted: 0, replied: 0, resolved: 0, rescuedReplies: 0 },
  };
  const groups = await db.select({
    status: conversations.status, reason: conversations.reasonCode, lang: conversations.lang,
    source: sql<keyof typeof bySource>`case
      when ${conversations.channel} = 'eval' then 'eval'
      when ${conversations.ndr}->'customer'->>'name' = ${demoCustomer} then 'demo'
      else 'feed' end`.as("source"),
    count: sql<number>`count(*)::int`,
    replied: sql<number>`count(*) filter (where ${hasReply})::int`,
    resolved: sql<number>`count(*) filter (where ${rescued})::int`,
    rescuedReplies: sql<number>`count(*) filter (where ${rescued} and ${hasReply})::int`,
  }).from(conversations).groupBy(conversations.status, conversations.reasonCode, conversations.lang, sql`source`);
  const byStatus: Record<string, number> = {};
  const byReason: Record<string, number> = {};
  const byLanguage: Record<string, number> = {};
  const reasonsByLanguage: Record<string, Record<string, number>> = {};
  let contacted = 0;
  let replied = 0;
  let resolved = 0;
  let rescuedReplies = 0;
  for (const group of groups) {
    const { status, reason, lang, count, source } = group;
    const issues = reasonsByLanguage[lang] ??= {};
    issues[reason] = (issues[reason] ?? 0) + count;
    byLanguage[lang] = (byLanguage[lang] ?? 0) + count;
    byStatus[status] = (byStatus[status] ?? 0) + count;
    byReason[reason] = (byReason[reason] ?? 0) + count;
    bySource[source].contacted += count;
    bySource[source].replied += group.replied;
    bySource[source].resolved += group.resolved;
    bySource[source].rescuedReplies += group.rescuedReplies;
    contacted += count;
    replied += group.replied;
    resolved += group.resolved;
    rescuedReplies += group.rescuedReplies;
  }
  const [times] = await db.select({
    optedOut: sql<number>`count(*) filter (where ${conversations.optedOut})::int`,
    median: sql<number>`coalesce(percentile_cont(0.5) within group (
      order by extract(epoch from (${conversations.resolvedAt} - ${conversations.firstContactAt})) / 60
    ) filter (where ${rescued}), 0)`.mapWith(Number),
  }).from(conversations);
  const [cost] = await db.select({ total: sql`coalesce(sum(${llmUsage.costInr}), 0)`.mapWith(Number) }).from(llmUsage);
  const [writes] = await db.select({
    replays: sql`coalesce(sum(${tmsWrites.replays}), 0)`.mapWith(Number),
  }).from(tmsWrites);
  return {
    contacted, replied, resolved, rescuedPct: contacted ? 100 * resolved / contacted : 0,
    rescuedReplies, rescuedOfRepliedPct: replied ? 100 * rescuedReplies / replied : 0, bySource,
    medianMinutesToResolve: times.median, costPerRescueInr: resolved ? cost.total / resolved : null,
    byStatus, byReason, byLanguage, reasonsByLanguage, optedOut: times.optedOut,
    handedOff: byStatus.handed_off ?? 0,
    noReply: byStatus.no_reply ?? 0,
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
  const ndr = await clientFor(apiKey, deadline).createSandboxNdr({ ...input, customer_name: demoCustomer });
  return startOrReplay(ndr, apiKey, "web");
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
  let spare: NdrEvent[] = [];
  async function startBatch(items: NdrEvent[]) {
    for (const ndr of items) {
      if (started >= cap || Date.now() >= deadline) break;
      if (await startFromSnapshot(ndr, apiKey, "web")) started++;
    }
  }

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
    const known = await attemptsFor(items.map(ndr => ndr.awb), apiKey);
    const candidates = items.filter(ndr => canStart(ndr, known));
    // Reserve half the starts for older pages, then fill unused places from page 1.
    if (page === 1 && nextPage !== null) spare = candidates.splice(Math.floor(cap / 2));
    await startBatch(candidates);
    if (Date.now() >= deadline) break;
    if (nextPage === null || nextPage <= page) {
      older = 2;
      break;
    }
    // Rotate even when this page filled the cap. Pick up its remaining IDs on the next pass.
    older = page === 1 ? Math.max(older, nextPage) : nextPage;
    page = older;
  }
  await startBatch(spare);
  if (older !== (cursor?.nextPage ?? 2)) {
    // An overlapping ops poll or tick may already have advanced this cursor.
    await db.insert(jobClaims).values({ name, nextPage: older }).onConflictDoUpdate({
      target: jobClaims.name, set: { nextPage: older, claimedAt: sql`now()` },
      setWhere: sql`${jobClaims.nextPage} is not distinct from ${cursor?.nextPage ?? null}`,
    });
  }
  return { started };
}

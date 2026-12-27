import { isDeepStrictEqual } from "node:util";
import { and, asc, desc, eq, ilike, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import {
  agentStep, createLlmExtractor, maskPII, openingMessage, reminderMessage, writeFailedMessage,
  type AgentState, type BrandConfig, type Lang, type LlmUsage, type NdrContext,
  type Outcome, type ReasonCode, type TmsAction,
} from "./agent";
import { conversationIdFor, decrypt, encrypt } from "./crypto";
import { getDb, type Database } from "./db";
import {
  brandConfigs, conversations, llmUsage, messages, tmsWrites,
  type Channel, type Conversation, type ConversationStatus,
} from "./db/schema";
import { getEnv, requireEnv } from "./env";
import { appendTimeline, listTimeline } from "./timeline";
import { TmsClient, TmsError } from "./tms/client";
import type { NdrEvent } from "./tms/types";

export type { Channel } from "./db/schema";

type StartInput = { awb: string; tmsApiKey: string; channel: Channel };
type MessageInput = { conversationId: string; text: string; channel: Channel };
type Reference = Pick<Conversation, "id" | "awb">;

export class NotFoundError extends Error {}

// Serialize overlapping requests to this worker without holding a database
// connection through an LLM call or a TMS backoff. Other workers share the
// conversation primary key and the durable TMS idempotency journal.
const running = new Map<string, Promise<unknown>>();

async function inOrder<T>(id: string, work: () => Promise<T>) {
  const previous = running.get(id) ?? Promise.resolve();
  const current = previous.then(work, work);
  running.set(id, current);
  try {
    return await current;
  } finally {
    if (running.get(id) === current) running.delete(id);
  }
}

function clientFor(apiKey: string) {
  return new TmsClient({ baseUrl: requireEnv("TMS_BASE_URL"), apiKey });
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

export async function startConversation({ awb, tmsApiKey, channel }: StartInput) {
  const id = conversationIdFor(awb, tmsApiKey);
  return inOrder(id, async () => {
    const existing = await existingStart(id);
    if (existing) return existing;
    const ndr = await clientFor(tmsApiKey).getNdrByAwb(awb);
    if (!ndr) throw new NotFoundError("NDR not found");
    // A webhook or concurrent start may have won the insert while we read the NDR.
    const result = await startFromSnapshot(ndr, tmsApiKey, channel) ?? await existingStart(id);
    if (!result) throw new NotFoundError("Conversation not found");
    return result;
  });
}

async function getConversation(id: string, db = getDb()) {
  const conversation = await db.query.conversations.findFirst({
    where: eq(conversations.id, id),
    columns: { tmsKeyEnc: false },
  });
  if (!conversation) throw new NotFoundError("Conversation not found");
  return conversation;
}

async function writeAction(client: TmsClient, conversation: Conversation, action: TmsAction) {
  const db = getDb();
  const { type, ...payload } = action;
  const idempotencyKey = `${conversation.ndrId}:${type}`;
  const where = eq(tmsWrites.idempotencyKey, idempotencyKey);
  const ref = eventRef(conversation);
  const data = { action: type, idempotencyKey };

  // Commit the journal before contacting the TMS. A pending row can be
  // replayed after a crash, but the same key must never carry a new payload.
  const [created] = await db.insert(tmsWrites).values({ ...data, awb: conversation.awb, payload })
    .onConflictDoNothing().returning({ key: tmsWrites.idempotencyKey });
  if (!created) {
    const [prior] = await db.select().from(tmsWrites).where(where);
    if (prior.awb !== conversation.awb || !isDeepStrictEqual(prior.payload, payload)) {
      await appendTimeline({ ...ref, type: "tms_write_failed", data: { ...data, code: "PAYLOAD_CONFLICT" } });
      return false;
    }
    if (prior.status !== "pending") return prior.status === "ok";
  }

  let status: "ok" | "failed" | "unknown";
  let lastError: string | null = null;
  try {
    const result = await client.write(conversation.awb, action, idempotencyKey, async (attempt, previousError) => {
      await db.transaction(async tx => {
        await tx.update(tmsWrites).set({
          attempts: sql`${tmsWrites.attempts} + 1`, lastError: previousError, updatedAt: new Date(),
        }).where(where);
        await appendTimeline({
          ...ref, type: attempt === 1 ? "tms_write_attempt" : "tms_write_retry",
          data: { ...data, attempt, previousError },
        }, tx);
      });
    });
    status = result.status;
    if (status === "unknown") lastError = "UNCONFIRMED";
  } catch (error) {
    status = "failed";
    lastError = error instanceof TmsError ? error.code : "WRITE_FAILED";
  }
  await db.transaction(async tx => {
    await tx.update(tmsWrites).set({ status, lastError, updatedAt: new Date() }).where(where);
    await appendTimeline({ ...ref, type: `tms_write_${status}`, data: { ...data, code: lastError } }, tx);
  });
  return status === "ok";
}

async function recordUsage(conversationId: string, usage: LlmUsage) {
  await getDb().insert(llmUsage).values({ ...usage, conversationId, costInr: String(usage.costInr) });
}

export function handleCustomerMessage(input: MessageInput) {
  return inOrder(input.conversationId, () => processTurn(input));
}

async function processTurn({ conversationId, text, channel }: MessageInput) {
  const db = getDb();
  const conversation = await db.transaction(async tx => {
    const [row] = await tx.update(conversations).set({ lastCustomerAt: new Date() })
      .where(eq(conversations.id, conversationId)).returning();
    if (!row) throw new NotFoundError("Conversation not found");
    await recordMessages(tx, row, channel, "customer", [text]);
    return row;
  });
  if (conversation.humanTakeover || conversation.status === "opted_out" || conversation.status === "handed_off") {
    return { messages: [] };
  }

  const env = getEnv();
  const client = clientFor(decrypt(conversation.tmsKeyEnc));
  const extract = createLlmExtractor({ geminiKey: env.GEMINI_API_KEY, groqKey: env.GROQ_API_KEY });
  const ref = eventRef(conversation);
  let extractedUsage: LlmUsage | undefined;
  const result = await agentStep(conversation.agentState, context(conversation.ndr), text, {
    brand: await brandFor(conversation.brand),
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
  const usage = result.usage ?? extractedUsage;
  if (usage) await recordUsage(conversationId, usage);
  await appendTimeline({ ...ref, type: "outcome_extracted", data: {
    phase: result.state.phase, outcome: result.state.outcome, actions: result.actions.map(a => a.type),
  } });

  let { state, replies } = result;
  if (result.actions.length) {
    const [current] = await db.select({ taken: conversations.humanTakeover }).from(conversations)
      .where(eq(conversations.id, conversationId));
    if (current.taken) return { messages: [] };
  }
  for (const action of result.actions) {
    if (!await writeAction(client, conversation, action)) {
      state = { ...state, phase: "handed_off", outcome: "handoff", pending: undefined, optedOut: false };
      replies = [writeFailedMessage(state.lang)];
      break;
    }
  }

  const status = statusFor(state);
  return db.transaction(async tx => {
    const [current] = await tx.update(conversations).set({
      agentState: state, lang: state.lang, status, outcome: state.outcome ?? null,
      resolvedAt: status === "resolved" ? conversation.resolvedAt ?? new Date() : null,
    }).where(eq(conversations.id, conversationId)).returning({ taken: conversations.humanTakeover });
    if (status === "handed_off") await appendTimeline({ ...ref, type: "handoff" }, tx);
    if (status === "opted_out") await appendTimeline({ ...ref, type: "opt_out" }, tx);
    if (current.taken) return { messages: [] };
    return { messages: await recordMessages(tx, conversation, channel, "agent", replies) };
  });
}

function unansweredBefore(now: Date, minutes: number) {
  return and(
    inArray(conversations.status, ["active", "awaiting_confirmation"]),
    eq(conversations.humanTakeover, false),
    isNull(conversations.lastCustomerAt),
    lte(conversations.firstContactAt, new Date(now.getTime() - minutes * 60_000)),
  );
}

function reminderDue(now: Date) {
  return and(unansweredBefore(now, getEnv().REMINDER_AFTER_MINUTES), isNull(conversations.reminderSentAt));
}

export async function sendReminderIfDue(conversationId: string, now: Date): Promise<boolean> {
  return getDb().transaction(async tx => {
    // Conditional update claims the reminder even if two cron ticks overlap.
    const [row] = await tx.update(conversations).set({ reminderSentAt: now })
      .where(and(eq(conversations.id, conversationId), reminderDue(now))).returning();
    if (!row) return false;
    const text = reminderMessage(row.agentState, context(row.ndr));
    await tx.update(conversations).set({ agentState: { ...row.agentState, reminderSent: true } })
      .where(eq(conversations.id, conversationId));
    await recordMessages(tx, row, row.channel, "agent", [text], now);
    await appendTimeline({ ...eventRef(row), type: "reminder_sent", createdAt: now }, tx);
    return true;
  });
}

export async function onVoiceDue(conversationId: string): Promise<void> {
  // TODO: Area D will start the call and record voice_call_at only once it starts.
  void conversationId;
}

export async function runTick(now = new Date()) {
  const db = getDb();
  const env = getEnv();
  const due = await db.select({ id: conversations.id }).from(conversations).where(reminderDue(now));
  let reminders = 0;
  for (const { id } of due) {
    if (await sendReminderIfDue(id, now)) reminders++;
  }
  const rows = await db.select({ id: conversations.id }).from(conversations).where(and(
    unansweredBefore(now, env.VOICE_AFTER_MINUTES), isNull(conversations.voiceCallAt),
  ));
  const voiceDue = rows.map(row => row.id);
  for (const id of voiceDue) await onVoiceDue(id);
  const ingested = env.TMS_API_KEY ? (await ingestOpenNdrs()).started : 0;
  return { reminders, voiceDue, ingested };
}

export async function getChat(token: string) {
  const db = getDb();
  const [conversation] = await db.select({
    id: conversations.id, awb: conversations.awb, brand: conversations.brand,
    lang: conversations.lang, status: conversations.status, reasonCode: conversations.reasonCode,
    humanTakeover: conversations.humanTakeover, outcome: conversations.outcome,
  }).from(conversations).where(eq(conversations.token, token));
  if (!conversation) throw new NotFoundError("Conversation not found");
  const history = await db.select({
    id: messages.id, role: messages.role, text: messages.text,
    channel: messages.channel, createdAt: messages.createdAt,
  }).from(messages).where(and(eq(messages.conversationId, conversation.id),
    inArray(messages.role, ["agent", "ops", "customer"]))).orderBy(asc(messages.id));
  return { conversation, messages: history };
}

export async function handleChatMessage(token: string, text: string) {
  const [row] = await getDb().select({ id: conversations.id }).from(conversations)
    .where(eq(conversations.token, token));
  if (!row) throw new NotFoundError("Conversation not found");
  return handleCustomerMessage({ conversationId: row.id, text, channel: "web" });
}

type Filters = { status?: ConversationStatus; reason?: ReasonCode; brand?: string; lang?: Lang; q?: string };

export function listConversations({ status, reason, brand, lang, q }: Filters = {}) {
  const search = q && `%${q}%`;
  return getDb().select({
    id: conversations.id, awb: conversations.awb, ndrId: conversations.ndrId,
    reasonCode: conversations.reasonCode, brand: conversations.brand, lang: conversations.lang,
    status: conversations.status, outcome: conversations.outcome, channel: conversations.channel,
    humanTakeover: conversations.humanTakeover, createdAt: conversations.createdAt,
    firstContactAt: conversations.firstContactAt, lastCustomerAt: conversations.lastCustomerAt,
    resolvedAt: conversations.resolvedAt, customerName: sql<string>`${conversations.ndr}->'customer'->>'name'`,
  }).from(conversations).where(and(
    status ? eq(conversations.status, status) : undefined,
    reason ? eq(conversations.reasonCode, reason) : undefined,
    brand ? eq(conversations.brand, brand) : undefined,
    lang ? eq(conversations.lang, lang) : undefined,
    search ? or(
      ilike(conversations.awb, search), ilike(conversations.ndrId, search), ilike(conversations.brand, search),
      ilike(sql`${conversations.ndr}->'customer'->>'name'`, search),
    ) : undefined,
  )).orderBy(desc(conversations.createdAt), asc(conversations.id));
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
      .where(eq(conversations.id, conversationId)).returning({ id: conversations.id, awb: conversations.awb });
    if (!row) throw new NotFoundError("Conversation not found");
    await appendTimeline({ ...eventRef(row), type: on ? "takeover_on" : "takeover_off" }, tx);
    return { humanTakeover: on };
  });
}

export async function sendOpsMessage(conversationId: string, text: string) {
  return getDb().transaction(async tx => {
    const conversation = await getConversation(conversationId, tx);
    if (conversation.status === "opted_out") return { messages: [] };
    return { messages: await recordMessages(tx, conversation, conversation.channel, "ops", [text]) };
  });
}

export async function computeMetrics() {
  const db = getDb();
  const groups = await db.select({
    status: conversations.status, reason: conversations.reasonCode, count: sql<number>`count(*)::int`,
  }).from(conversations).groupBy(conversations.status, conversations.reasonCode);
  const byStatus: Record<string, number> = {};
  const byReason: Record<string, number> = {};
  let contacted = 0;
  for (const { status, reason, count } of groups) {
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
  return {
    contacted, resolved, rescuedPct: contacted ? 100 * resolved / contacted : 0,
    medianMinutesToResolve: times.median, costPerRescueInr: resolved ? cost.total / resolved : 0,
    byStatus, byReason,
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

export async function startDemoNdr(input: { reason_code: ReasonCode; language: Lang }) {
  const apiKey = requireEnv("TMS_API_KEY");
  const ndr = await clientFor(apiKey).createSandboxNdr({ ...input, customer_name: "Demo Customer" });
  const result = await startFromSnapshot(ndr, apiKey, "web")
    ?? await existingStart(conversationIdFor(ndr.awb, apiKey));
  if (!result) throw new NotFoundError("Conversation not found");
  return result;
}

const ingestCap = 10;
export async function ingestOpenNdrs(limit = ingestCap) {
  const apiKey = requireEnv("TMS_API_KEY");
  const client = clientFor(apiKey);
  const cap = Math.min(limit, ingestCap);
  let started = 0;
  let page: number | null = 1;
  while (page !== null && started < cap) {
    const { items, nextPage } = await client.listNdr({ status: "open", page, perPage: 50 });
    if (!items.length) break;
    const ids = items.map(ndr => conversationIdFor(ndr.awb, apiKey));
    const known = await getDb().select({ id: conversations.id }).from(conversations)
      .where(inArray(conversations.id, ids));
    const existing = new Set(known.map(row => row.id));
    for (const [i, ndr] of items.entries()) {
      if (existing.has(ids[i]) || ndr.status === "closed") continue;
      if (await startFromSnapshot(ndr, apiKey, "web")) started++;
      if (started >= cap) break;
    }
    if (nextPage === null || nextPage <= page) break;
    page = nextPage;
  }
  return { started };
}

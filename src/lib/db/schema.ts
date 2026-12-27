import { sql } from "drizzle-orm";
import {
  boolean, date, doublePrecision, index, integer, jsonb, numeric, pgEnum, pgTable, serial, text, timestamp, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";
import type { AgentState, Lang, Outcome, ReasonCode, TmsAction } from "@/lib/agent/types";
import type { NdrEvent } from "@/lib/tms/types";

export const channel = pgEnum("channel", ["web", "eval", "voice", "twilio"]);
export type Channel = (typeof channel.enumValues)[number];
export const conversationStatus = pgEnum("conversation_status", [
  "active", "awaiting_confirmation", "resolved", "rto", "opted_out",
  "handed_off", "closed", "no_reply",
]);
export type ConversationStatus = (typeof conversationStatus.enumValues)[number];
const time = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => time("created_at").notNull().defaultNow();
const updatedAt = () => time("updated_at").notNull().defaultNow();

export const conversations = pgTable("conversations", {
  id: text("id").primaryKey(),
  token: text("token").notNull().unique(),
  awb: text("awb").notNull(),
  ndrId: text("ndr_id").notNull(),
  tmsKeyEnc: text("tms_key_enc").notNull(),
  reasonCode: text("reason_code").$type<ReasonCode>().notNull(),
  brand: text("brand").notNull(),
  lang: text("lang").$type<Lang>().notNull(),
  status: conversationStatus("status").notNull().default("active"),
  outcome: text("outcome").$type<Outcome>(),
  optedOut: boolean("opted_out").notNull().default(false),
  agentState: jsonb("agent_state").$type<AgentState>().notNull(),
  humanTakeover: boolean("human_takeover").notNull().default(false),
  takeoverVersion: integer("takeover_version").notNull().default(0),
  channel: channel("channel").notNull(),
  ndr: jsonb("ndr").$type<NdrEvent>().notNull(),
  createdAt: createdAt(),
  firstContactAt: time("first_contact_at"),
  lastCustomerAt: time("last_customer_at"),
  resolvedAt: time("resolved_at"),
  reminderSentAt: time("reminder_sent_at"),
  voiceCallAt: time("voice_call_at"),
  finishedAt: time("finished_at"),
  lockToken: text("lock_token"),
  lockedUntil: time("locked_until"),
  ttsCalls: integer("tts_calls").notNull().default(0),
  ttsCharacters: integer("tts_characters").notNull().default(0),
  sttSeconds: doublePrecision("stt_seconds").notNull().default(0),
}, table => [
  index("conversations_awb_idx").on(table.awb),
  index("conversations_status_contact_idx").on(table.status, table.firstContactAt),
]);
export type Conversation = typeof conversations.$inferSelect;

const conversationId = () => text("conversation_id").notNull().references(() => conversations.id);
export const messageRole = pgEnum("message_role", ["customer", "agent", "ops", "system"]);
// Only unprocessed customer messages carry a turn. Clearing it and saving
// linked replies in one transaction makes even an empty response replayable.
export type QueuedTurn = { takeoverVersion: number; pendingId?: string; stop: boolean };
export const messages = pgTable("messages", {
  id: serial("id").primaryKey(),
  conversationId: conversationId(),
  role: messageRole("role").notNull(),
  clientId: uuid("client_id"),
  queuedTurn: jsonb("queued_turn").$type<QueuedTurn>(),
  replyToId: integer("reply_to_id"),
  text: text("text").notNull(),
  channel: channel("channel").notNull(),
  createdAt: createdAt(),
}, table => [
  index("messages_conversation_idx").on(table.conversationId, table.id),
  uniqueIndex("messages_conversation_client_idx").on(table.conversationId, table.clientId),
  index("messages_queued_idx").on(table.id).where(sql`${table.queuedTurn} is not null`),
]);

export const eventType = pgEnum("event_type", [
  "ndr_received", "message_sent", "message_received", "outcome_extracted", "pincode_checked",
  "tms_write_attempt", "tms_write_ok", "tms_write_retry", "tms_write_unknown", "tms_write_failed",
  "reminder_sent", "voice_call_started", "voice_call_ended", "handoff", "takeover_on", "takeover_off", "opt_out",
]);
export const timelineEvents = pgTable("timeline_events", {
  id: serial("id").primaryKey(),
  awb: text("awb").notNull(),
  conversationId: conversationId(),
  type: eventType("type").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
}, table => [
  index("timeline_conversation_idx").on(table.conversationId, table.id),
  index("timeline_awb_idx").on(table.awb, table.id),
]);

export const writeStatus = pgEnum("write_status", ["pending", "ok", "unknown", "failed"]);
export const tmsWrites = pgTable("tms_writes", {
  idempotencyKey: text("idempotency_key").primaryKey(),
  conversationId: text("conversation_id").references(() => conversations.id),
  awb: text("awb").notNull(),
  action: text("action").$type<TmsAction["type"]>().notNull(),
  takeoverVersion: integer("takeover_version").notNull().default(0),
  payload: jsonb("payload").$type<Omit<TmsAction, "type">>().notNull(),
  status: writeStatus("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  replays: integer("replays").notNull().default(0),
  lastError: text("last_error"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => [index("tms_writes_status_updated_idx").on(table.status, table.updatedAt)]);

export const tmsBuckets = pgTable("tms_buckets", {
  keyHash: text("key_hash").primaryKey(),
  tokens: doublePrecision("tokens").notNull(),
  updatedAt: updatedAt(),
  pausedUntil: time("paused_until"),
});

export const loginFailures = pgTable("login_failures", {
  emailHash: text("email_hash").primaryKey(),
  failures: integer("failures").notNull(),
  windowStart: time("window_start").notNull().defaultNow(),
});

export const jobClaims = pgTable("job_claims", {
  name: text("name").primaryKey(),
  claimedAt: time("claimed_at").notNull().defaultNow(),
  nextPage: integer("next_page"),
});

export const dailyCalls = pgTable("daily_calls", {
  name: text("name").primaryKey(),
  day: date("day").notNull(),
  calls: integer("calls").notNull(),
});

export const brandTone = pgEnum("brand_tone", ["friendly", "formal"]);
export const brandConfigs = pgTable("brand_configs", {
  brand: text("brand").primaryKey(),
  tone: brandTone("tone").notNull(),
  allowedActions: text("allowed_actions").array().$type<TmsAction["type"][]>().notNull(),
  languages: text("languages").array().$type<Lang[]>().notNull(),
  updatedAt: updatedAt(),
});

export const llmUsage = pgTable("llm_usage", {
  id: serial("id").primaryKey(),
  conversationId: conversationId(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  inputTokens: integer("input_tokens").notNull(),
  outputTokens: integer("output_tokens").notNull(),
  costInr: numeric("cost_inr").notNull(),
  createdAt: createdAt(),
}, table => [index("llm_usage_conversation_idx").on(table.conversationId)]);

export const voiceKind = pgEnum("voice_kind", ["browser", "twilio"]);
export const voiceCalls = pgTable("voice_calls", {
  id: serial("id").primaryKey(),
  conversationId: conversationId(),
  kind: voiceKind("kind").notNull(),
  status: text("status").notNull(),
  twilioSid: text("twilio_sid"),
  followUp: boolean("follow_up").notNull().default(false),
  startedAt: time("started_at").notNull().defaultNow(),
  heartbeatAt: time("heartbeat_at"),
  acceptedAt: time("accepted_at"),
  endedAt: time("ended_at"),
}, table => [
  index("voice_calls_conversation_idx").on(table.conversationId),
  index("voice_calls_status_started_idx").on(table.status, table.startedAt),
]);

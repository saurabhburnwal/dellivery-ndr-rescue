import { createHash } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "../db";
import { conversations, messages, voiceCalls } from "../db/schema";
import { expired, finished } from "./calls";
import { twimlHangup } from "./twilio";
import { turnReply, waitForReply, type GatherDeps } from "./twilio-flow";

// The inbox deduplicates (conversationId, clientId) across workers. Use a
// deterministic UUIDv8 so even simultaneous deliveries claim the same turn.
export function turnClientId(sid: string, turn: number) {
  const bytes = createHash("sha256").update(`twilio:${sid}:${turn}`).digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex", 0, 16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

interface Turn {
  conversationId: string;
  sid: string;
  turn: number;
  startedAt: number;
  takeoverVersion: number;
}

const reply = alias(messages, "reply");

// Read the call, consent, queued flag and linked replies in one snapshot.
// Only a new Gather with no stored message may submit speech to the inbox.
export async function storedTurn(
  { conversationId, sid, turn, startedAt, takeoverVersion }: Turn,
  mode: "gather" | "timeout" | "wait", { ttsUrl, link }: Pick<GatherDeps, "ttsUrl" | "link">,
) {
  const rows = await getDb().select({
    lang: conversations.lang, status: conversations.status, finishedAt: conversations.finishedAt,
    call: { kind: voiceCalls.kind, status: voiceCalls.status, startedAt: voiceCalls.startedAt,
      endedAt: voiceCalls.endedAt, heartbeatAt: voiceCalls.heartbeatAt },
    receivedAt: messages.createdAt, pending: messages.queuedTurn,
    text: reply.text, repliedAt: reply.createdAt,
  }).from(voiceCalls)
    .innerJoin(conversations, eq(conversations.id, voiceCalls.conversationId))
    .leftJoin(messages, and(eq(messages.conversationId, conversations.id),
      eq(messages.clientId, turnClientId(sid, turn)), eq(messages.role, "customer"), eq(messages.channel, "twilio")))
    .leftJoin(reply, and(eq(reply.conversationId, conversations.id), eq(reply.replyToId, messages.id),
      eq(reply.role, "agent"), eq(reply.channel, "twilio")))
    .where(and(eq(voiceCalls.conversationId, conversationId), eq(voiceCalls.twilioSid, sid),
      eq(voiceCalls.kind, "twilio"), eq(conversations.takeoverVersion, takeoverVersion),
      eq(conversations.humanTakeover, false), eq(conversations.optedOut, false)))
    .orderBy(asc(reply.id));
  const row = rows[0];
  if (!row || row.status === "opted_out" || expired(row.call, new Date())) return twimlHangup();

  // A successful booking closes the call and saves its final reply in the
  // same transaction. Only that reply can still be played on the ended call.
  if (row.call.endedAt || finished(row.status)) {
    if (!finished(row.status) || row.call.status !== "ended" || !row.finishedAt ||
        !row.repliedAt || row.repliedAt < row.finishedAt) return twimlHangup();
  }
  if (row.receivedAt && !row.pending) {
    const messages = rows.map(({ text }) => ({ text: text ?? "" }));
    return turnReply(conversationId, turn, { messages, status: row.status }, row.lang, { ttsUrl, link });
  }
  if (!row.receivedAt && mode === "gather") return null;

  // Twilio signs the redirect query. A retried Gather must not reset the clock.
  const start = row.receivedAt ? Math.min(startedAt, +row.receivedAt) : startedAt;
  const query = new URLSearchParams({
    conversationId, turn: String(turn), startedAt: String(start), version: String(takeoverVersion),
  });
  return waitForReply(link(`/api/voice/twilio/wait?${query}`), start, mode !== "wait", row.lang, ttsUrl);
}

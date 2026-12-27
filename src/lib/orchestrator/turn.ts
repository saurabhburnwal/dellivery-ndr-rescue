import { and, desc, eq, exists, gt, inArray, lt, sql } from "drizzle-orm";
import {
  agentStep, createLlmExtractor, maskPII, writeFailedMessage,
  type AgentStepResult, type BrandConfig, type LlmUsage,
} from "../agent";
import { checkExplicitConsent, isClosedBookingChangeRequest } from "../agent/consent";
import { pinDigits } from "../agent/address";
import { extractKeywords } from "../agent/keywords";
import { decrypt } from "../crypto";
import { getDb } from "../db";
import { takeDailyCall } from "../db/daily-limit";
import { canAutomate, ownsLease } from "../db/lease";
import { transition } from "../db/lifecycle";
import { conversations, llmUsage, messages, type Conversation, type QueuedTurn } from "../db/schema";
import { getEnv } from "../env";
import { hasAddressDetails } from "../privacy";
import { appendTimeline } from "../timeline";
import { TmsDeferred, type TmsClient } from "../tms/client";
import { writeAction } from "../tms/journal";
import { closeOpenCall, finished } from "../voice/calls";
import { lockShipment, optOutOtherAttempts } from "./attempts";
import { confirmAddressInChat, matchesPending, readBack } from "./confirmation";
import { brandFor, clientFor, context, eventRef, recordMessages } from "./shared";

type Message = Pick<typeof messages.$inferSelect, "id" | "text" | "channel"> & QueuedTurn;

// A takeover followed by a release still invalidates the original turn.
async function stillCurrent(row: Conversation) {
  const [current] = await getDb().select({ id: conversations.id }).from(conversations).where(canAutomate(row));
  return !!current;
}

class Interrupted extends Error {}

async function confirmationPrompt(row: Conversation, message: Message, brand?: BrandConfig) {
  if (message.pendingId && !matchesPending(row.agentState, message.pendingId)) {
    return finished(row.status) ? "" : readBack(row, brand);
  }
  const { pending, phase } = row.agentState;
  if (!pending || !phase.startsWith("confirm_")) return;
  // Only agreement needs a prior read-back. Let the agent handle edits and questions.
  if (!checkExplicitConsent(message.text, pending, new Date()).allowed) return;
  if (message.channel === "twilio" && pending.type === "address") return confirmAddressInChat[row.lang];

  // An earlier queued turn can publish its read-back after this message was saved.
  const [laterReply] = await getDb().select({ id: messages.id }).from(messages).where(and(
    eq(messages.conversationId, row.id), eq(messages.role, "agent"), gt(messages.id, message.id),
  )).limit(1);
  if (laterReply) return readBack(row, brand);

  // After a takeover, "yes" may answer the operator. Read the proposal back again.
  const [previous] = await getDb().select({ role: messages.role }).from(messages).where(and(
    eq(messages.conversationId, row.id), inArray(messages.role, ["agent", "ops"]), lt(messages.id, message.id),
  )).orderBy(desc(messages.id)).limit(1);
  if (previous?.role === "ops") return readBack(row, brand);
}

async function runAgent(
  row: Conversation, message: Message, client: TmsClient, brand: BrandConfig | undefined, deadline: number,
) {
  const env = getEnv();
  const local = message.stop || finished(row.status);
  const extract = local ? extractKeywords
    : createLlmExtractor({
      geminiKey: env.GEMINI_API_KEY, groqKey: env.GROQ_API_KEY, nebiusKey: env.NEBIUS_API_KEY,
      allowNebius: () => takeDailyCall("nebius", env.NEBIUS_DAILY_LIMIT),
    });
  let usage: LlmUsage | undefined;
  const ndr = context(row.ndr);
  const step = agentStep(row.agentState, ndr, message.text, {
    brand,
    now: () => new Date(),
    async extract(input, ctx) {
      const { masked } = maskPII(pinDigits(input), ndr.fullName);
      const last = ctx.lastAgentMessage;
      const lastAgentMessage = last && maskPII(pinDigits(last), ndr.fullName).masked;
      // Keep fragmented addresses local too, even a bare building name.
      const address = ctx.phase === "collect_address" || ctx.phase === "confirm_address"
        || hasAddressDetails(masked) || hasAddressDetails(lastAgentMessage ?? "");
      const result = address ? extractKeywords(masked, ctx) : await extract(masked, {
        ...ctx, lastAgentMessage, pendingRequest: ctx.pendingRequest, missingAddressFields: ctx.missingAddressFields,
      });
      usage = result.usage;
      if (!await stillCurrent(row)) throw new Interrupted();
      return result;
    },
    async checkPincode(pin) {
      if (!await stillCurrent(row)) throw new Interrupted();
      const { serviceable } = await client.checkPincode(pin);
      await appendTimeline({ ...eventRef(row), type: "pincode_checked", data: { serviceable } });
      if (!await stillCurrent(row)) throw new Interrupted();
      return { serviceable };
    },
  });

  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Turn deadline")), Math.max(0, deadline - Date.now()));
    });
    const result = await Promise.race([step, timeout]);
    usage = result.usage ?? usage;
    return result;
  } catch (error) {
    if (error instanceof Interrupted) return;
    if (error instanceof TmsDeferred) {
      // Persist two retries on this turn so another worker can resume it.
      const db = getDb();
      const retries = sql<number>`coalesce((${messages.queuedTurn}->>'pincodeRetries')::int, 0)`;
      const [queued] = await db.update(messages).set({
        queuedTurn: sql`jsonb_set(${messages.queuedTurn}, '{pincodeRetries}', to_jsonb(${retries} + 1))`,
      }).where(and(eq(messages.id, message.id), lt(retries, 2),
        exists(db.select().from(conversations).where(canAutomate(row))))).returning({ id: messages.id });
      if (queued) return "deferred" as const;
    }
    return {
      state: { ...row.agentState, phase: "handed_off", outcome: "handoff", pending: undefined },
      replies: [writeFailedMessage(row.lang)], actions: [],
    } satisfies AgentStepResult;
  } finally {
    clearTimeout(timer);
    if (usage) {
      await getDb().insert(llmUsage).values({ ...usage, conversationId: row.id, costInr: String(usage.costInr) });
    }
  }
}

export async function processTurn(row: Conversation, message: Message, deadline: number) {
  const { stop, takeoverVersion } = message;
  const change = (row.status === "resolved" || row.status === "rto") && isClosedBookingChangeRequest(message.text);
  if (!stop && (row.humanTakeover || row.takeoverVersion !== takeoverVersion || row.optedOut
    || row.agentState.optedOut || (finished(row.status) && !change))) {
    return complete(row, message);
  }

  const brand = await brandFor(row.brand);
  if (!stop && !await stillCurrent(row)) return complete(row, message);
  const text = stop ? undefined : await confirmationPrompt(row, message, brand);
  if (text !== undefined) {
    return complete(row, message, { state: row.agentState, replies: text ? [text] : [], actions: [] });
  }

  const client = clientFor(decrypt(row.tmsKeyEnc), deadline);
  const result = await runAgent(row, message, client, brand, deadline);
  if (result === "deferred") return;
  if (!result) return complete(row, message);
  await appendTimeline({ ...eventRef(row), type: "outcome_extracted", data: {
    phase: result.state.phase, outcome: result.state.outcome, actions: result.actions.map(a => a.type),
  } });

  let applied = false;
  for (const action of result.actions) {
    if (!stop && !await stillCurrent(row)) return complete(row, message);
    const written = await writeAction(client, row, action);
    if (written === "cancelled") return complete(row, message);
    if (written === "opted_out") {
      result.state = { ...result.state, phase: "closed", outcome: "opt_out", optedOut: true, pending: undefined };
      result.replies = [];
      applied = true;
      break;
    }
    if (written !== "ok") {
      result.state = { ...result.state, phase: "handed_off", outcome: "handoff", pending: undefined, optedOut: stop };
      // Honor STOP locally even while the journal needs reconciliation.
      if (!stop) result.replies = [writeFailedMessage(result.state.lang)];
      break;
    }
    applied = true;
  }
  return complete(row, message, result, applied);
}

// Lock just long enough to check the version and publish the state and
// replies together. A successful write remains a fact even after takeover.
async function complete(row: Conversation, message: Message, result?: AgentStepResult, applied = false) {
  return getDb().transaction(async tx => {
    // Explicit STOP already blocked every attempt at arrival. The TMS may
    // also report an opt-out during an unrelated write.
    const remoteOptOut = !message.stop && result?.state.optedOut;
    if (remoteOptOut) await lockShipment(tx, row.id);
    const [current] = await tx.select().from(conversations).where(ownsLease(row)).for("update");
    if (!current) return;
    await tx.update(messages).set({ queuedTurn: null }).where(eq(messages.id, message.id));
    if (!result || current.status !== row.status) return current.status;

    const { stop, takeoverVersion } = message;
    const interrupted = current.takeoverVersion !== takeoverVersion || (!stop && (current.humanTakeover || current.optedOut));
    if (interrupted && !applied && !stop) return current.status;

    const { state, replies } = result;
    const update = transition(current, state);
    const { status } = update;
    const [saved] = await tx.update(conversations).set(update)
      .where(eq(conversations.id, row.id)).returning();
    if (status === "handed_off") await appendTimeline({ ...eventRef(row), type: "handoff" }, tx);
    if (state.optedOut) await appendTimeline({ ...eventRef(row), type: "opt_out" }, tx);
    if (remoteOptOut) await optOutOtherAttempts(tx, saved);
    if (finished(status)) await closeOpenCall(tx, saved);
    if (!interrupted) await recordMessages(tx, row, message.channel, "agent", replies, new Date(), message.id);
    return status;
  });
}

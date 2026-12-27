import { and, eq, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { reminderMessage } from "../agent";
import { getDb } from "../db";
import { conversations, messages, voiceCalls } from "../db/schema";
import { getEnv } from "../env";
import { appendTimeline } from "../timeline";
import { readBack } from "./confirmation";
import { context, eventRef, recordMessages } from "./shared";

const available = and(
  inArray(conversations.status, ["active", "awaiting_confirmation"]),
  eq(conversations.humanTakeover, false),
  eq(conversations.optedOut, false),
  or(isNull(conversations.lockedUntil), lte(conversations.lockedUntil, sql`now()`)),
);
const outsideEval = inArray(conversations.channel, ["web", "voice", "twilio"]);

// An older turn may have replied while a newer message is still queued.
const quietChat = and(
  outsideEval,
  isNotNull(conversations.lastCustomerAt),
  sql`(select ${messages.role} from ${messages} where ${messages.conversationId} = ${conversations.id}
       order by ${messages.id} desc limit 1) in ('agent', 'ops')`,
  sql`not exists (select 1 from ${messages} where ${messages.conversationId} = ${conversations.id}
       and ${messages.queuedTurn} is not null)`,
  sql`not exists (select 1 from ${voiceCalls} where ${voiceCalls.conversationId} = ${conversations.id}
       and ${voiceCalls.endedAt} is null)`,
);

function reminderDue(now: Date, manual = false) {
  const minutes = manual ? 0 : getEnv().REMINDER_AFTER_MINUTES;
  const cutoff = new Date(+now - minutes * 60_000);
  const unanswered = and(
    isNull(conversations.lastCustomerAt), lte(conversations.firstContactAt, cutoff),
    isNull(conversations.voiceCallAt), manual ? undefined : outsideEval,
  );
  const waitingForCustomer = and(quietChat, lte(conversations.lastCustomerAt, cutoff));
  return and(available, isNull(conversations.reminderSentAt), or(unanswered, waitingForCustomer));
}

export async function sendReminderIfDue(conversationId: string, now: Date, manual = false): Promise<boolean> {
  return getDb().transaction(async tx => {
    // Conditional update claims the reminder even if two cron ticks overlap.
    const [row] = await tx.update(conversations).set({ reminderSentAt: now })
      .where(and(eq(conversations.id, conversationId), reminderDue(now, manual))).returning();
    if (!row) return false;
    // A yes to this reminder counts for the open proposal, so show the proposal again.
    const proposal = row.agentState.pending && row.agentState.phase.startsWith("confirm_");
    const text = proposal ? await readBack(row) : reminderMessage(row.agentState, context(row.ndr));
    await tx.update(conversations).set({ agentState: { ...row.agentState, reminderSent: true } })
      .where(eq(conversations.id, conversationId));
    await recordMessages(tx, row, row.channel, "agent", [text], now);
    await appendTimeline({ ...eventRef(row), type: "reminder_sent", createdAt: now }, tx);
    return true;
  });
}

function handoffDue(now: Date) {
  const { REMINDER_AFTER_MINUTES, VOICE_AFTER_MINUTES } = getEnv();
  // A late tick still gives the customer the full interval after the reminder.
  const cutoff = new Date(+now - VOICE_AFTER_MINUTES * 60_000);
  // A reply restarts both waits, but the single reminder has already been sent.
  const quietCutoff = new Date(+cutoff - REMINDER_AFTER_MINUTES * 60_000);
  // Only the opening and reminder are unlinked agent messages. Compare their
  // IDs with customer messages so even a reply in the same millisecond counts.
  const unanswered = and(
    lte(conversations.lastCustomerAt, conversations.reminderSentAt),
    sql`(select ${messages.role} from ${messages} where ${messages.conversationId} = ${conversations.id}
         and ${messages.replyToId} is null and ${messages.role} in ('customer', 'agent')
         order by ${messages.id} desc limit 1) = 'agent'`);
  const answered = and(lte(conversations.reminderSentAt, conversations.lastCustomerAt),
    lte(conversations.lastCustomerAt, quietCutoff));
  return and(available, quietChat, lte(conversations.reminderSentAt, cutoff), or(unanswered, answered));
}

async function handoffIfDue(id: string, now: Date) {
  await getDb().transaction(async tx => {
    const [row] = await tx.select().from(conversations)
      .where(and(eq(conversations.id, id), handoffDue(now))).for("update");
    if (!row) return;
    // Keep the phase and proposal so a late reply can continue this turn.
    await tx.update(conversations).set({
      status: "no_reply", outcome: "no_reply", finishedAt: now,
      agentState: { ...row.agentState, outcome: "no_reply" },
    }).where(eq(conversations.id, id));
    await appendTimeline({ ...eventRef(row), type: "handoff", data: { reason: "no_reply" }, createdAt: now }, tx);
  });
}

export async function runFollowUps(now: Date, deadline: number) {
  const due = await getDb().select({ id: conversations.id, reminded: conversations.reminderSentAt })
    .from(conversations).where(or(reminderDue(now), handoffDue(now)));
  let reminders = 0;
  for (const { id, reminded } of due) {
    if (Date.now() >= deadline) break;
    if (reminded) await handoffIfDue(id, now);
    else if (await sendReminderIfDue(id, now)) reminders++;
  }
  return reminders;
}

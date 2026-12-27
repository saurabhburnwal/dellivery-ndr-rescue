import type { AgentState, Outcome } from "../agent";
import type { Conversation, ConversationStatus } from "./schema";

export function finished(status: ConversationStatus) {
  return status !== "active" && status !== "awaiting_confirmation";
}

export function canCloseChat(row: Pick<Conversation, "humanTakeover" | "optedOut" | "status">) {
  return row.humanTakeover && !row.optedOut
    && (!finished(row.status) || row.status === "handed_off" || row.status === "no_reply");
}

const outcomes: Record<Outcome, ConversationStatus> = {
  reattempt: "resolved", address_update: "resolved", prepaid: "resolved",
  rto: "rto", opt_out: "opted_out", close_politely: "closed", no_reply: "no_reply", handoff: "handed_off",
};

export function statusFor(state: AgentState): ConversationStatus {
  if (state.outcome) return outcomes[state.outcome];
  if (state.optedOut) return "opted_out";
  if (state.phase === "closed" || state.phase === "handed_off") return state.phase;
  return state.phase.startsWith("confirm_") || state.pending ? "awaiting_confirmation" : "active";
}

// Both live turns and journal recovery can change the queue status after a
// booking. Neither should erase the saved outcome or restart the rescue clock.
export function transition(row: Conversation, next: AgentState) {
  const status = statusFor(next);
  const booked = row.outcome && ["resolved", "rto"].includes(outcomes[row.outcome]);
  const outcome = booked ? row.outcome : next.outcome ?? null;
  return {
    status, outcome, lang: next.lang, optedOut: row.optedOut || next.optedOut,
    agentState: { ...next, outcome: outcome ?? undefined },
    resolvedAt: row.resolvedAt ?? (status === "resolved" ? new Date() : null),
    finishedAt: row.finishedAt ?? (finished(status) ? new Date() : null),
  };
}

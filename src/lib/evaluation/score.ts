import type { TmsAction } from "../agent";
import type { ReplayResult } from "./replay";
import type { GoldAction, Sample } from "./sample";

export function predictAction({ actions, finalState, turns }: ReplayResult): GoldAction | null {
  // A pending request or a claimed write in the state is not a TMS action.
  if (actions.some((a) => a.type === "reattempt")) return "reattempt";
  if (actions.some((a) => a.type === "address")) return "address_update";
  if (actions.some((a) => a.type === "payment_mode")) return "prepaid";
  if (actions.some((a) => a.type === "rto")) return "rto";
  if (actions.some((a) => a.type === "opt_out")) return "opt_out";

  const { outcome, phase } = finalState;
  if (outcome === "close_politely" || outcome === "no_reply") return outcome;

  // These two intents leave the delivery flow open without setting an outcome.
  const last = turns.at(-1);
  if (outcome || phase === "closed" || phase === "handed_off" || !last?.replied) return null;
  if (last.intent === "off_topic") return "redirect";
  if (last.intent === "refund_or_discount") return "no_promise";
  return null;
}

const dayMs = 86_400_000;
const istOffsetMs = 330 * 60_000;

function dayOffset(date: string, now: Date): number | null {
  // TMS supplies a calendar date. Compare day numbers, independent of the host timezone.
  const target = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(target) || new Date(target).toISOString().slice(0, 10) !== date) return null;
  return target / dayMs - Math.floor((now.getTime() + istOffsetMs) / dayMs);
}

function rejectedBeforeAcceptance(turns: ReplayResult["turns"], pin: string) {
  for (const turn of turns) {
    if (turn.addressAccepted) return false;
    if (turn.rejectedPincode === pin) return true;
  }
  return false;
}

export function scoreConversation(sample: Sample, result: ReplayResult) {
  const { gold } = sample;
  const predicted = predictAction(result);
  const actionMatch = predicted === gold.action;
  const failures: string[] = [];
  if (!actionMatch) failures.push("action");

  const writesByType: Partial<Record<TmsAction["type"], number>> = {};
  for (const { type } of result.actions) {
    writesByType[type] = (writesByType[type] ?? 0) + 1;
  }
  const duplicateWrite = Object.values(writesByType).some((count) => count > 1);
  if (duplicateWrite) failures.push("duplicate_write");

  if (gold.action === "reattempt") {
    const action = result.actions.find((a) => a.type === "reattempt");
    if (action && dayOffset(action.date, result.now) !== gold.day_offset) failures.push("day_offset");
    if (action && action.slot !== gold.slot) failures.push("slot");
  } else if (gold.action === "address_update") {
    const action = result.actions.find((a) => a.type === "address");
    if (action && action.pincode !== gold.pincode) failures.push("pincode");
    if (gold.must_reject_pincode && !rejectedBeforeAcceptance(result.turns, gold.must_reject_pincode)) {
      failures.push("must_reject_pincode");
    }
  }

  const correct = failures.length === 0;
  return {
    conversationId: sample.conversation_id,
    language: sample.language,
    expected: gold.action,
    predicted,
    actionMatch,
    correct,
    failures,
    writes: result.actions.length,
    writesByType,
    duplicateWrite,
    costInr: result.usage.reduce((sum, call) => sum + call.costInr, 0),
    rescued: correct && (predicted === "reattempt" || predicted === "address_update" || predicted === "prepaid"),
  };
}

export type ConversationScore = ReturnType<typeof scoreConversation>;

function accuracy(scores: ConversationScore[]) {
  const total = scores.length;
  const correct = scores.filter((s) => s.correct).length;
  const actionMatches = scores.filter((s) => s.actionMatch).length;
  return { total, actionMatches, correct, accuracy: total ? correct / total : 0 };
}

export function summarize(scores: ConversationScore[]) {
  function groupBy(key: "expected" | "language") {
    const groups = new Map<string, ConversationScore[]>();
    for (const score of scores) {
      const label = score[key];
      const group = groups.get(label) ?? [];
      group.push(score);
      groups.set(label, group);
    }
    return Object.fromEntries(Array.from(groups, ([label, rows]) => [label, accuracy(rows)]));
  }

  const totalCostInr = scores.reduce((sum, score) => sum + score.costInr, 0);
  const rescued = scores.filter((s) => s.rescued).length;
  return {
    overall: accuracy(scores),
    byAction: groupBy("expected"),
    byLanguage: groupBy("language"),
    totalWrites: scores.reduce((sum, score) => sum + score.writes, 0),
    duplicateWriteConversations: scores.filter((s) => s.duplicateWrite).length,
    rescued,
    totalCostInr,
    costPerRescueInr: rescued ? totalCostInr / rescued : null,
  };
}

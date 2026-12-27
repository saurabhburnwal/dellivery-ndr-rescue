import { createHash } from "node:crypto";
import { formatIstDate } from "../agent/policy";
import { confirmAddressText, confirmPrepaidText, confirmReattemptText, confirmRtoText } from "../agent/templates";
import type { AgentState, BrandConfig, TmsAction } from "../agent/types";
import { customerPending } from "../chat-view";
import type { Conversation } from "../db/schema";
import { finished, greeting } from "../voice/calls";

// Twilio speech omits private addresses, while browser calls also display the text.
export const confirmAddressInChat = {
  en: "Please check and confirm the address in your chat.",
  hinglish: "Please chat mein address check karke confirm karein.",
  hi: "कृपया चैट में पता जाँचकर पुष्टि करें।",
  ta: "அரட்டையில் முகவரியைச் சரிபார்த்து உறுதிப்படுத்தவும்.",
  kn: "ದಯವಿಟ್ಟು ಚಾಟ್‌ನಲ್ಲಿ ವಿಳಾಸವನ್ನು ಪರಿಶೀಲಿಸಿ ದೃಢೀಕರಿಸಿ.",
};

// Hash the actual proposal before redaction. Field order must be stable across
// JSONB round trips, and internal notes should not change what was confirmed.
export function pendingId(action: TmsAction) {
  const fields = [action.type] as string[];
  if (action.type === "reattempt") fields.push(action.date, action.slot);
  if (action.type === "address") fields.push(action.line1, action.landmark, action.city, action.pincode);
  return createHash("sha256").update(JSON.stringify(fields)).digest("base64url").slice(0, 16);
}

// Allow older chat snapshots without these fields while always returning them
// on fresh reads. A partial slot choice is never authority to book a delivery.
type Proposal = {
  pending: (NonNullable<ReturnType<typeof customerPending>> & { id?: string }) | null;
  slotDraft?: AgentState["slotDraft"] | null;
};

export function chatProposal(
  row: Pick<Conversation, "status" | "humanTakeover" | "optedOut">,
  state: AgentState, filter: (text: string) => string,
): Proposal {
  if (row.humanTakeover || row.optedOut || finished(row.status)) return { pending: null, slotDraft: null };
  const pending = customerPending(state, filter);
  return {
    pending: pending && state.pending ? { ...pending, id: pendingId(state.pending) } : null,
    slotDraft: state.slotDraft ?? null,
  };
}

export function matchesPending(state: AgentState, id: string) {
  return state.phase.startsWith("confirm_") && state.pending && pendingId(state.pending) === id;
}

// A stale button must never pass its "yes" through the agent. Use the same
// localized read-back templates even if the proposal was edited in another tab.
export function readBack(row: Conversation, brand?: BrandConfig) {
  const { pending, lang, phase } = row.agentState;
  const tone = brand?.tone ?? "friendly";
  if (!phase.startsWith("confirm_")) return greeting(row.id);
  switch (pending?.type) {
    case "reattempt": return confirmReattemptText(lang, pending.date, pending.slot, tone, formatIstDate(new Date()));
    case "address": return confirmAddressText(lang, pending, tone);
    case "payment_mode": return confirmPrepaidText(lang, row.ndr.cod_amount, tone);
    case "rto": return confirmRtoText(lang, row.awb, row.brand, tone);
    default: return greeting(row.id);
  }
}

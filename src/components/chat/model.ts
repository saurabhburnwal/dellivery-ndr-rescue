import type { AgentState, Lang, Slot } from "@/lib/agent/types";
import { addDaysIst, formatIstDate } from "@/lib/agent/policy";
import { slotLabel } from "@/lib/agent/templates";
import type { getChat } from "@/lib/orchestrator";
import { labels, locales } from "./labels";

type Conversation = Awaited<ReturnType<typeof getChat>>["conversation"];
type Proposal =
  | { type: "reattempt"; date?: string; slot?: Slot }
  | { type: "address"; line1: string; landmark: string; city: string; pincode: string }
  | { type: "payment_mode" | "rto" };

export type ChatInfo = Omit<Conversation, "pending" | "slotDraft"> & {
  pending?: (Proposal & { id?: string }) | null;
  slotDraft?: AgentState["slotDraft"] | null;
};
export type Message = {
  id: number;
  clientId?: string | null;
  role: "customer" | "agent" | "ops";
  text: string;
  createdAt: string;
};
export type IncomingCall = { id: string; status: "ringing" | "active" };
export type Chat = {
  conversation: ChatInfo;
  incomingCall: IncomingCall | null;
  messages: Message[];
};
export type Send = (text: string, options?: { pendingId?: string }) => void;

export function maskedId(awb: string) {
  return "••••" + (awb.length > 4 ? awb.slice(-4) : "");
}

export function displayText(text: string, awb: string) {
  return awb ? text.replaceAll(awb, maskedId(awb)) : text;
}

export function amountFor({ conversation }: Chat) {
  return "₹" + conversation.codAmount.toLocaleString("en-IN");
}

export function clockTime(timestamp: string) {
  return new Date(timestamp).toLocaleTimeString("en-US", {
    timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true,
  });
}

export function dayLabel(date: string, lang: Lang, full = false) {
  const today = formatIstDate(new Date());
  if (!full && date === today) return labels[lang].today;
  if (!full && date === addDaysIst(today, 1)) return labels[lang].tomorrow;
  return new Date(date).toLocaleDateString(lang === "hinglish" ? "en-IN" : locales[lang], {
    timeZone: "Asia/Kolkata", day: "numeric", month: "short",
    ...(full && { weekday: "long", year: "numeric" }),
  });
}

export const slots: Slot[] = ["morning", "afternoon", "evening"];

export function slotText(date: string, slot: Slot, lang: Lang) {
  const name = slotLabel(lang, slot);
  return name.charAt(0).toUpperCase() + name.slice(1) + ", " + date;
}

export function addressText(line: string, landmark: string, pin: string, lang: Lang) {
  const near = labels[lang].near;
  const place = lang === "en" ? near + " " + landmark : landmark + " " + near;
  return [line, place, pin].join(", ");
}

export function finalState({ status, outcome }: ChatInfo) {
  if (status === "opted_out") return "opt_out";
  if (status === "rto") return "rto";
  if (status === "closed") return "closed";
  if (status !== "resolved") return null;
  if (outcome === "reattempt" || outcome === "address_update" || outcome === "prepaid") return outcome;
  return "resolved";
}

export function canAssist({ status, humanTakeover }: ChatInfo) {
  return !humanTakeover && (status === "active" || status === "awaiting_confirmation");
}

// A partial draft also has awaiting_confirmation status. Only a matching
// confirmation phase and proposal can authorize a Yes button.
export function nextAction({ conversation }: Chat) {
  if (!canAssist(conversation)) return null;
  const { phase, pending } = conversation;
  switch (phase) {
    case "collect_slot":
    case "collect_address":
    case "offer_prepaid":
      return phase;
    case "confirm_slot":
      return pending?.type === "reattempt" && pending.date && pending.slot ? "confirm" : null;
    case "confirm_address":
      return pending?.type === "address" ? "confirm" : null;
    case "confirm_prepaid":
      return pending?.type === "payment_mode" ? "confirm" : null;
    case "confirm_rto":
      return pending?.type === "rto" ? "confirm" : null;
    default:
      return null;
  }
}

export function currentPendingId(chat?: Chat) {
  return chat && nextAction(chat) === "confirm" ? chat.conversation.pending?.id : undefined;
}

export function readbackText(chat: Chat, lang: Lang) {
  const { pending, brand, awb } = chat.conversation;
  switch (pending?.type) {
    case "reattempt":
      return pending.date && pending.slot
        ? dayLabel(pending.date, lang, true) + " · " + slotLabel(lang, pending.slot)
        : "";
    case "address":
      return [pending.line1, pending.landmark, pending.city, pending.pincode].join(", ");
    case "payment_mode":
      return labels[lang].pay + " · " + amountFor(chat);
    case "rto":
      return labels[lang].returnOrder + " · " + brand + " #" + maskedId(awb);
    default:
      return "";
  }
}

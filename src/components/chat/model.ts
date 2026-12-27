import type { AgentState, Lang, Phase, Slot, TmsAction } from "@/lib/agent/types";
import type { Conversation } from "@/lib/db/schema";
import { addDaysIst, formatIstDate, parseTimeSlot } from "@/lib/agent/policy";
import { confirmAddressText, confirmPrepaidText, confirmReattemptText, confirmRtoText, slotLabel } from "@/lib/agent/templates";
import { labels, locales } from "./labels";

export type ChatInfo = Pick<Conversation,
  "id" | "awb" | "brand" | "reasonCode" | "status" | "lang" | "humanTakeover" | "outcome"
> & {
  codAmount?: number;
  attemptedAt?: string;
  phase?: Phase;
  pending?: TmsAction;
  agentState?: Pick<AgentState, "phase" | "pending">;
};
export type Message = {
  id: number;
  role: "customer" | "agent" | "ops";
  text: string;
  createdAt: string;
};
export type IncomingCall = { id: string; status: "ringing" | "active" };
export type Chat = {
  conversation: ChatInfo;
  incomingCall?: IncomingCall | null;
  messages: Message[];
};
export type Send = (text: string) => void;

export function maskedId(awb: string) {
  return "••••" + (awb.length > 4 ? awb.slice(-4) : "");
}

export function displayText(text: string, awb: string) {
  return awb ? text.replaceAll(awb, maskedId(awb)) : text;
}

export function amountFor({ conversation, messages }: Chat) {
  // Older responses include the amount only in some agent messages.
  const quoted = messages.find(m => m.role === "agent" && /₹\s*\d/.test(m.text));
  const value = quoted?.text.match(/₹\s*([\d,]+(?:\.\d+)?)/)?.[1].replaceAll(",", "");
  const amount = conversation.codAmount ?? Number(value);
  return Number.isFinite(amount) ? "₹" + amount.toLocaleString("en-IN") : "";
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
    ...(full && { weekday: "short", year: "numeric" }),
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

export function lastAgent(messages: Message[]) {
  return messages.findLast(m => m.role === "agent");
}

export function readbackText(c: ChatInfo, prompt: string, lang: Lang) {
  const pending = c.pending ?? c.agentState?.pending;
  // Use the agent's exact wording, including when the UI language changes.
  switch (pending?.type) {
    case "address": return confirmAddressText(lang, pending, "friendly");
    case "reattempt": return confirmReattemptText(lang, pending.date, pending.slot, "friendly");
    case "rto": return confirmRtoText(lang, c.awb, c.brand, "friendly");
    case "payment_mode":
      if (c.codAmount != null) return confirmPrepaidText(lang, c.codAmount, "friendly");
  }
  return prompt;
}

export function slotDraft({ conversation: c, messages }: Chat) {
  const pending = c.pending ?? c.agentState?.pending;
  if (pending?.type === "reattempt") return { date: pending.date, slot: pending.slot };
  const prompt = lastAgent(messages)?.text ?? "";
  const dates = prompt.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
  const times = slots.filter(s => prompt.toLowerCase().includes(slotLabel(c.lang, s)));
  return {
    date: dates.length === 1 ? dates[0] : undefined,
    slot: times.length === 1 ? times[0] : undefined,
  };
}

// getChat currently omits phase. A partial slot also sets awaiting_confirmation,
// so never turn the agent's date/time questions into a Yes button.
export function nextAction({ conversation: c, messages }: Chat) {
  if (c.humanTakeover || !["active", "awaiting_confirmation"].includes(c.status)) return null;
  const phase = c.phase ?? c.agentState?.phase;
  if (phase && phase !== "opening") return phase.startsWith("confirm_") ? "confirm" : phase;

  const prompt = lastAgent(messages)?.text ?? "";
  const dateCount = prompt.match(/\d{4}-\d{2}-\d{2}/g)?.length ?? 0;
  const offersAllTimes = slots.every(s => prompt.toLowerCase().includes(slotLabel(c.lang, s)));
  if (dateCount > 1 || (dateCount === 1 && offersAllTimes)) return "collect_slot";
  if (c.status === "awaiting_confirmation") return "confirm";
  if (c.reasonCode === "ADDRESS_ISSUE") return "collect_address";
  if (c.reasonCode === "COD_NOT_READY") return "offer_prepaid";
  if (c.reasonCode !== "CUSTOMER_REFUSED") return "collect_slot";
  return null;
}

export function scheduledSlot(text: string) {
  const date = text.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  const slot = parseTimeSlot(text);
  return date && slot ? { date, slot } : null;
}

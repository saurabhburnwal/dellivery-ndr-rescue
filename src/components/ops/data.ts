import type { Lang, ReasonCode } from "@/lib/agent/types";
import type { ConversationStatus } from "@/lib/db/schema";
import type { computeMetrics, getConversationDetail, listConversations } from "@/lib/orchestrator";

// These endpoints return the orchestrator results as JSON, with ISO timestamps.
type JsonDates<T> = T extends Date ? string : T extends object ? { [K in keyof T]: JsonDates<T[K]> } : T;
type Detail = Awaited<ReturnType<typeof getConversationDetail>>;
export type ConversationList = JsonDates<Awaited<ReturnType<typeof listConversations>>> & {
  page: number;
  pageSize: number;
};
export type ConversationRow = ConversationList["conversations"][number];
export type Message = JsonDates<Detail["messages"][number]>;
export type ShipmentEvent = JsonDates<Detail["timeline"][number]>;
export type ConversationDetail = {
  conversation: JsonDates<Detail["conversation"]>;
  messages: Message[];
  timeline: ShipmentEvent[];
};
export type ShipmentHistory = {
  shipment: {
    status: string;
    nextAttempt: { date: string; slot: string } | null;
    paymentMode: string;
    optedOut: boolean;
  };
  timeline: { event: string; at: string; detail: string }[];
  attemptNo: number;
  courierRemark?: string | null;
};
export type Counts = Record<string, number>;
export type Metrics = Awaited<ReturnType<typeof computeMetrics>> & {
  replied: number;
  rescuedOfRepliedPct: number;
  bySource: Record<"feed" | "demo" | "eval", { contacted: number; replied: number; resolved: number }>;
};

export const statuses: Record<ConversationStatus, string> = {
  active: "Active", awaiting_confirmation: "Awaiting confirmation", resolved: "Resolved",
  rto: "RTO", opted_out: "Opted out", handed_off: "Handed off", closed: "Closed", no_reply: "No reply",
};
export const reasons: Record<ReasonCode, string> = {
  ADDRESS_ISSUE: "Address issue",
  CUSTOMER_NOT_REACHABLE: "Not reachable",
  COD_NOT_READY: "COD not ready",
  CUSTOMER_REFUSED: "Refused",
  FUTURE_DELIVERY_REQUESTED: "Future delivery",
};
export const languages: Record<Lang, string> = {
  en: "English", hi: "Hindi", ta: "Tamil", kn: "Kannada", hinglish: "Hinglish",
};
export const languageCodes = Object.keys(languages) as Lang[];
export const shortLang = (lang: Lang) => lang === "hinglish" ? "Hinglish" : lang.toUpperCase();

export function maskPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 2 ? "•••• •••• " + digits.slice(-2) : "Phone unavailable";
}

// Customers sometimes repeat their contact number in a message.
export function maskContact(text: string, phone: string) {
  const local = phone.replace(/\D/g, "").slice(-10);
  if (local.length !== 10) return text;
  const number = local.split("").join("[ ()-]*");
  // Preserve the leading separator without requiring lookbehind on Safari 16.
  const pattern = new RegExp("(^|\\D)(?:\\+?91[ ()-]*)?" + number + "(?!\\d)", "g");
  return text.replace(pattern, "$1" + maskPhone(phone));
}

export function label(value: unknown) {
  if (typeof value !== "string") return "";
  return value.replaceAll("_", " ").toLowerCase().replace(/^./, c => c.toUpperCase());
}

const timeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit",
});
export const time = (stamp: string) => timeFormat.format(new Date(stamp));
export function age(stamp: string) {
  const minutes = Math.floor((Date.now() - new Date(stamp).getTime()) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes + "m ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h ago";
  return Math.floor(minutes / 1440) + "d ago";
}

export function conversationUrl(id: string) {
  return "/api/ops/conversations/" + encodeURIComponent(id);
}

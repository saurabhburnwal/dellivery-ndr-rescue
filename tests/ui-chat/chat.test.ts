import { describe, expect, it } from "vitest";
import { extractKeywords } from "@/lib/agent/keywords";
import { getAllowedReattemptDates } from "@/lib/agent/policy";
import { askDayOnlyText, askSlotOnlyText, confirmReattemptText, reattemptDoneText } from "@/lib/agent/templates";
import type { ExtractContext, Lang } from "@/lib/agent/types";
import { labels } from "@/components/chat/labels";
import { received, uniqueMessages, type Outgoing } from "@/components/chat/merge";
import {
  addressText, amountFor, displayText, nextAction, readbackText, scheduledSlot, slotDraft, slots, slotText,
  type Chat, type Message,
} from "@/components/chat/model";

const now = new Date("2026-12-26T18:30:00Z");
const dates = getAllowedReattemptDates(now);
const message: Message = { id: 1, role: "agent", text: "", createdAt: now.toISOString() };
const chat: Chat = {
  conversation: {
    id: "test", awb: "TEST-PARCEL", brand: "Store", lang: "en", status: "awaiting_confirmation",
    reasonCode: "CUSTOMER_NOT_REACHABLE", humanTakeover: false, outcome: null,
  },
  messages: [message],
};

it("uses IST midnight and skips Sundays without extending the three-day limit", () => {
  expect(getAllowedReattemptDates(new Date(+now - 1))).toEqual(["2026-12-26", "2026-12-28", "2026-12-29"]);
  expect(dates).toEqual(["2026-12-28", "2026-12-29", "2026-12-30"]);
});

it("masks shipment references and never invents the COD amount", () => {
  expect(displayText("Parcel TEST-PARCEL", chat.conversation.awb)).toBe("Parcel ••••RCEL");
  expect(amountFor(chat)).toBe("");
  expect(amountFor({ ...chat, messages: [{ ...message, role: "customer", text: "₹100" }] })).toBe("");
  expect(amountFor({ ...chat, messages: [{ ...message, text: "COD ₹1200" }] })).toBe("₹1,200");
});

it("reconciles only matching new customer rows, preserving legitimate repeated text", () => {
  const outgoing: Outgoing = { afterId: 2, text: "Yes", channel: "web", createdAt: message.createdAt, state: "sending" };
  const customer: Message = { ...message, role: "customer", text: "Yes" };
  const history = [customer, { ...message, id: 2 }, { ...message, id: 3, text: "Yes" }];
  expect(received(history, outgoing)).toBe(false);
  const newRow = { ...customer, id: 4 };
  const merged = uniqueMessages([...history, newRow, newRow]);
  expect(merged.map(m => m.id)).toEqual([1, 2, 3, 4]);
  expect(received(merged, outgoing)).toBe(true);
});

it("respects explicit phase and support takeover", () => {
  const conversation = { ...chat.conversation, phase: "collect_slot" as const };
  expect(nextAction({ ...chat, conversation })).toBe("collect_slot");
  expect(nextAction({ ...chat, conversation: { ...conversation, humanTakeover: true } })).toBeNull();
});

it("uses the structured slot when present and otherwise keeps the agent's read-back", () => {
  const pending = { type: "reattempt", date: dates[1], slot: "evening" } as const;
  const conversation = { ...chat.conversation, pending, phase: "confirm_slot" as const };
  expect(nextAction({ ...chat, conversation })).toBe("confirm");
  expect(readbackText(conversation, "", "hi")).toBe(confirmReattemptText("hi", dates[1], "evening", "friendly"));
  expect(readbackText(chat.conversation, "Please confirm.", "en")).toBe("Please confirm.");
});

it("offers slots after keeping cash even if the reason is still COD_NOT_READY", () => {
  const conversation = { ...chat.conversation, reasonCode: "COD_NOT_READY" as const, status: "active" as const };
  expect(nextAction({ ...chat, conversation })).toBe("offer_prepaid");
  const text = askDayOnlyText("en", "evening", dates, "friendly");
  expect(nextAction({ conversation, messages: [{ ...message, text }] })).toBe("collect_slot");
});

describe.each(Object.keys(labels) as Lang[])("%s quick replies with the real keyword extractor", lang => {
  const t = labels[lang];
  const ctx: ExtractContext = { lang, phase: "collect_slot", reasonCode: "CUSTOMER_NOT_REACHABLE", today: dates[0] };
  it.each(slots)("sends the selected date and %s slot", slot => {
    expect(extractKeywords(slotText(dates[1], slot, lang), ctx)).toMatchObject({
      intent: "provide_slot", language: lang, date: dates[1], slot,
    });
    expect(scheduledSlot(reattemptDoneText(lang, dates[1], slot, "friendly"))).toEqual({ date: dates[1], slot });
  });

  it("distinguishes a partial draft from a read-back", () => {
    const prompt = (text: string) => ({ conversation: { ...chat.conversation, lang }, messages: [{ ...message, text }] });
    const action = (text: string) => nextAction(prompt(text));
    expect(action(askSlotOnlyText(lang, dates[0], "friendly"))).toBe("collect_slot");
    expect(action(askDayOnlyText(lang, "evening", dates, "friendly"))).toBe("collect_slot");
    expect(action(confirmReattemptText(lang, dates[1], "afternoon", "friendly"))).toBe("confirm");
    expect(slotDraft(prompt(askDayOnlyText(lang, "evening", dates, "friendly"))).slot).toBe("evening");
    expect(slotDraft(prompt(askSlotOnlyText(lang, dates[1], "friendly"))).date).toBe(dates[1]);
  });

  it("sends all address fields as one message", () => {
    const text = addressText("Market Road", "Library", "600001", lang);
    expect(extractKeywords(text, { ...ctx, phase: "collect_address", reasonCode: "ADDRESS_ISSUE" })).toMatchObject({
      intent: "provide_address", language: lang, line1: "Market Road", landmark: "Library", pincode: "600001",
    });
  });

  it("keeps cash, requests a link, confirms and changes as distinct intents", () => {
    const offer = { ...ctx, phase: "offer_prepaid" as const, reasonCode: "COD_NOT_READY" as const };
    expect(extractKeywords(t.cashText, offer)).toMatchObject({ intent: "confirm_no", language: lang });
    expect(extractKeywords(t.onlineText, offer)).toMatchObject({ intent: "want_prepaid", language: lang });
    const confirm = { ...ctx, phase: "confirm_address" as const, reasonCode: "ADDRESS_ISSUE" as const };
    expect(extractKeywords(t.yes, confirm)).toMatchObject({ intent: "confirm_yes", language: lang });
    expect(extractKeywords(t.no, confirm)).toMatchObject({ intent: "confirm_no", language: lang });
  });
});

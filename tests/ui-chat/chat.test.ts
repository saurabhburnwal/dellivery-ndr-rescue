import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { extractKeywords } from "@/lib/agent/keywords";
import { getAllowedReattemptDates } from "@/lib/agent/policy";
import { slotLabel } from "@/lib/agent/templates";
import type { ExtractContext, Lang } from "@/lib/agent/types";
import { labels, languages, locales } from "@/components/chat/labels";
import { ChatHeader } from "@/components/chat/Brand";
import { languageCodes } from "@/components/languages";
import { ConfirmCard } from "@/components/chat/Actions";
import { CallScreen } from "@/components/call/CallScreen";
import { Summary } from "@/components/chat/Summary";
import { Thread } from "@/components/chat/Thread";
import { received, reconcile, uniqueMessages } from "@/components/chat/merge";
import { outgoingMessage } from "@/components/chat/send";
import {
  addressText, amountFor, canAssist, clockTime, dayLabel, displayText, finalState, nextAction, readbackText, slots, slotText,
  type Chat, type ChatInfo, type Message,
} from "@/components/chat/model";

const now = new Date("2026-12-26T18:30:00Z");
const dates = getAllowedReattemptDates(now);
const message: Message = { id: 1, role: "agent", text: "", createdAt: now.toISOString() };
const chat: Chat = {
  conversation: {
    id: "test", awb: "TEST-PARCEL", brand: "Store", lang: "en", status: "awaiting_confirmation",
    reasonCode: "CUSTOMER_NOT_REACHABLE", humanTakeover: false, outcome: null,
    city: "Mumbai", codAmount: 1200, attemptedAt: now.toISOString(),
    phase: "collect_slot", pending: null, scheduled: null,
  },
  incomingCall: null, messages: [message],
};

function withState(changes: Partial<ChatInfo>): Chat {
  return {
    ...chat, conversation: { ...chat.conversation, ...changes },
    messages: [{ ...message, text: "₹500, 2025-01-01 2025-02-02 morning afternoon evening" }],
  };
}

function renderThread(chat: Chat, lang: Lang) {
  return renderToStaticMarkup(createElement(Thread, {
    chat, lang, send: async () => undefined, sending: false, visible: true, editFailed: () => {},
  }));
}

it("shows just the current language in the chat header and hides the picker on the summary", () => {
  const header = (lang: Lang, back?: () => void) => renderToStaticMarkup(createElement(ChatHeader, {
    lang, back, changeLanguage: vi.fn(), awb: chat.conversation.awb, amount: amountFor(chat),
  }));
  for (const lang of languageCodes) {
    const html = header(lang);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain(labels[lang].language);
    expect(html).toContain(languages[lang]);
    for (const other of languageCodes.filter(code => code !== lang)) expect(html).not.toContain(languages[other]);
  }
  expect(header("en", vi.fn())).not.toContain("Language");
});

it("uses IST midnight and skips Sundays without extending the three-day limit", () => {
  expect(getAllowedReattemptDates(new Date(+now - 1))).toEqual(["2026-12-26", "2026-12-28", "2026-12-29"]);
  expect(dates).toEqual(["2026-12-28", "2026-12-29", "2026-12-30"]);
});

it("masks shipment references and never invents the COD amount", () => {
  expect(displayText("Parcel TEST-PARCEL", chat.conversation.awb)).toBe("Parcel ••••RCEL");
  expect(amountFor(withState({}))).toBe("₹1,200");
  expect(amountFor(withState({ codAmount: 0 }))).toBe("₹0");
  expect(clockTime(chat.conversation.attemptedAt)).toBe("12:00 AM");
});

it("matches only the customer client ID, even after a lost response and redaction", () => {
  const outgoing = outgoingMessage("Yes");
  const customer: Message = { ...message, role: "customer", text: "Yes" };
  const history = [customer, { ...customer, id: 2, clientId: "another-tab" }, { ...message, id: 3, clientId: outgoing.clientId }];
  expect(received(history, outgoing)).toBe(false);
  expect(received(history, { ...outgoing, state: "sent" })).toBe(false);
  const newRow = { ...customer, id: 4, clientId: outgoing.clientId, text: "••••" };
  const merged = uniqueMessages([...history, newRow, newRow]);
  expect(merged.map(m => m.id)).toEqual([1, 2, 3, 4]);
  expect(reconcile({ ...chat, messages: merged }, { ...outgoing, state: "failed" })).toBeUndefined();
  expect(reconcile(chat, outgoing)).toBe(outgoing);
  expect(reconcile(chat, { ...outgoing, state: "sent" })).toBeUndefined();
  const mixed = { ...chat, messages: [history[1], customer] };
  expect(reconcile(mixed, { ...outgoing, state: "sent" })).toBeUndefined();
  expect(reconcile(mixed, { ...outgoing, state: "failed" })).toMatchObject({ clientId: outgoing.clientId });
});

it("binds Confirm to the displayed request and retires its retry when another tab changes it", () => {
  const proposal = (slot: "morning" | "evening", id?: string) => withState({
    phase: "confirm_slot", pending: { type: "reattempt", date: dates[1], slot, id },
  });
  const send = vi.fn();
  const confirm = (chat: Chat) => ConfirmCard({ chat, lang: "en", send }).props.children
    .find((child: { type: string }) => child.type === "button").props;
  const morning = proposal("morning", "first");
  const evening = proposal("evening", "second");
  confirm(morning).onClick();
  expect(send).toHaveBeenCalledWith("Yes", { pendingId: "first" });
  const failed = { ...outgoingMessage("Yes", { pendingId: "first" }), state: "failed" as const };
  expect(reconcile(morning, failed)).toBe(failed);
  expect(reconcile(evening, failed)).toBeUndefined();
  confirm(evening).onClick();
  expect(send).toHaveBeenLastCalledWith("Yes", { pendingId: "second" });
  expect(confirm(proposal("morning")).disabled).toBe(true);
});

it("keeps the readback and locks both buttons while its confirmation is sending", () => {
  const chat = withState({
    phase: "confirm_slot", pending: { type: "reattempt", date: dates[1], slot: "evening", id: "slot" },
  });
  const outgoing = outgoingMessage("Yes", { pendingId: "slot" });
  const html = renderToStaticMarkup(createElement(Thread, {
    chat, lang: "en", send: async () => undefined, sending: true, outgoing, visible: true, editFailed: () => {},
  }));
  expect(html).toContain(readbackText(chat, "en"));
  expect(html).toMatch(/<button[^>]*disabled[^>]*aria-busy="true"[^>]*>.*Sending…<\/button>/);
  expect(html).toMatch(/<button[^>]*disabled[^>]*>Change<\/button>/);
});

it("preselects the agent's partial slot and ignores an out-of-window draft date", () => {
  const allowed = getAllowedReattemptDates(new Date());
  const view = (date: string) => renderThread(withState({
    slotDraft: { slot: "evening", date }, pending: { type: "reattempt", slot: "morning" },
  }), "en");
  const html = view(allowed[1]);
  expect(html).toMatch(/aria-pressed="true"[^>]*><span[^>]*>evening</);
  expect(html).toContain(`aria-pressed="true" title="${dayLabel(allowed[1], "en", true)}"`);
  expect(view("2020-01-01")).toContain(`aria-pressed="true" title="${dayLabel(allowed[0], "en", true)}"`);
});

it("labels keyboard scroll regions and visibly marks a busy send", () => {
  const html = renderToStaticMarkup(createElement(Thread, {
    chat: withState({ humanTakeover: true }), lang: "en", send: async () => undefined,
    sending: true, outgoing: outgoingMessage("Hello"), visible: true, editFailed: () => {},
  }));
  expect(html).toMatch(/role="log"[^>]*tabindex="0"[^>]*aria-label="Messages"/i);
  expect(html).toContain(">Sending…");
  const call = renderToStaticMarkup(createElement(CallScreen, {
    chat, lang: "en", session: { mode: "live", greeting: "Hello", lang: "en", audio: null },
    send: async () => undefined, connect: () => {}, close: () => {},
  }));
  expect(call).toMatch(/role="log"[^>]*tabindex="0"[^>]*aria-label="Live captions"/i);
});

it("shows the outcome when takeover leaves a question as the last agent message", () => {
  const chat = withState({ phase: "closed", status: "resolved", outcome: "prepaid", humanTakeover: true });
  chat.messages[0].text = "Switch to prepaid? Reply Yes to confirm.";
  const html = renderToStaticMarkup(createElement(Summary, { chat, lang: "en", outcome: "prepaid", back: () => {} }));
  expect(html).toContain(labels.en.prepaid);
  expect(html).not.toMatch(/\?|Reply Yes/i);
  expect(html).toMatch(/role="region"[^>]*tabindex="0"[^>]*aria-label="View summary"/i);
});

it("chooses actions from the phase even when the message and NDR suggest another action", () => {
  const reasonCode = "COD_NOT_READY";
  expect(nextAction(withState({ reasonCode, phase: "offer_prepaid" }))).toBe("offer_prepaid");
  expect(nextAction(withState({ reasonCode, phase: "collect_slot" }))).toBe("collect_slot");
  expect(nextAction(withState({ reasonCode, phase: "collect_address" }))).toBe("collect_address");
  expect(nextAction(withState({ reasonCode, phase: "clarify_refusal" }))).toBeNull();
  expect(nextAction(withState({ phase: "opening" }))).toBeNull();
});

it("requires the correct proposal and both slot fields for confirmation", () => {
  const partial = { type: "reattempt", date: dates[0] } as const;
  expect(nextAction(withState({ pending: partial }))).toBe("collect_slot");
  expect(nextAction(withState({ phase: "confirm_slot", pending: partial }))).toBeNull();
  expect(nextAction(withState({ phase: "confirm_slot", pending: null }))).toBeNull();
  expect(nextAction(withState({ phase: "confirm_address", pending: { type: "payment_mode" } }))).toBeNull();
  const address = withState({
    phase: "confirm_address",
    pending: { type: "address", line1: "Flat 1", landmark: "Park", city: "Pune", pincode: "411001" },
  });
  expect(nextAction(address)).toBe("confirm");
  expect(readbackText(address, "hi")).toBe("Flat 1, Park, Pune, 411001");
  const payment = withState({ phase: "confirm_prepaid", pending: { type: "payment_mode" } });
  expect(nextAction(payment)).toBe("confirm");
  expect(readbackText(payment, "ta")).toContain("₹1,200");
  const rto = withState({ phase: "confirm_rto", pending: { type: "rto" } });
  expect(nextAction(rto)).toBe("confirm");
  expect(readbackText(rto, "kn")).toContain(labels.kn.returnOrder);
  expect(readbackText(rto, "kn")).not.toContain(chat.conversation.awb);
});

it("disables actions and calls on takeover or any finished status", () => {
  expect(canAssist(chat.conversation)).toBe(true);
  expect(nextAction(withState({ humanTakeover: true }))).toBeNull();
  expect(canAssist(withState({ humanTakeover: true }).conversation)).toBe(false);
  for (const status of ["resolved", "opted_out", "closed", "rto", "handed_off", "no_reply"] as const) {
    const done = withState({ status });
    expect(nextAction(done)).toBeNull();
    expect(canAssist(done.conversation)).toBe(false);
  }
  for (const outcome of ["reattempt", "prepaid", "address_update"] as const) {
    expect(finalState(withState({ status: "resolved", outcome }).conversation)).toBe(outcome);
  }
  expect(finalState(withState({ status: "opted_out" }).conversation)).toBe("opt_out");
});

describe.each(Object.keys(labels) as Lang[])("%s quick replies with the real keyword extractor", lang => {
  const t = labels[lang];
  const ctx: ExtractContext = { lang, phase: "collect_slot", reasonCode: "CUSTOMER_NOT_REACHABLE", today: dates[0] };
  it("renders the correct controls with unrelated messages and a partial or complete slot", () => {
    const draft = renderThread(withState({ pending: { type: "reattempt", slot: "evening" } }), lang);
    expect(draft).toContain(t.sendSlot);
    expect(draft).toContain("12:00 AM");
    expect(draft).not.toContain(t.confirm);
    const confirmation = withState({ phase: "confirm_slot", pending: { type: "reattempt", date: dates[1], slot: "evening" } });
    const card = renderThread(confirmation, lang);
    expect(card).toContain(readbackText(confirmation, lang));
    expect(card).toContain(t.confirm);
    expect(card).toContain(t.change);
    expect(card).not.toContain(t.sendSlot);
    expect(renderThread(withState({ phase: "collect_address" }), lang)).toContain(t.sendAddress);
    expect(renderThread(withState({ phase: "offer_prepaid" }), lang)).toContain(t.pay);
  });

  it("renders the confirmed schedule from the saved booking", () => {
    const chat = withState({
      phase: "closed", status: "resolved", outcome: "reattempt", scheduled: { date: dates[0], slot: "afternoon" },
    });
    const html = renderToStaticMarkup(createElement(Summary, { chat, lang, outcome: "reattempt", back: () => {} }));
    expect(html).toContain(t.reattempt);
    expect(html).toContain(slotLabel(lang, "afternoon"));
    expect(html).toContain(dayLabel(dates[0], lang, true));
    expect(html).not.toContain("2025-01-01");
  });

  it.each(slots)("sends the selected date and %s slot", slot => {
    expect(extractKeywords(slotText(dates[1], slot, lang), ctx)).toMatchObject({
      intent: "provide_slot", language: lang, date: dates[1], slot,
    });
    const confirmation = withState({ phase: "confirm_slot", pending: { type: "reattempt", date: dates[1], slot } });
    const locale = lang === "hinglish" ? "en-IN" : locales[lang];
    const date = new Date(dates[1]).toLocaleDateString(locale, {
      timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "short", year: "numeric",
    });
    expect(nextAction(confirmation)).toBe("confirm");
    expect(readbackText(confirmation, lang)).toBe(date + " · " + slotLabel(lang, slot));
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
    expect(t.no.length).toBeGreaterThan(8);
    expect(extractKeywords(t.no, confirm)).toMatchObject({ intent: "confirm_no", language: lang });
  });
});

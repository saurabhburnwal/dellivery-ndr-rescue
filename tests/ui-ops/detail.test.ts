import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { ShipmentHistory } from "@/components/ops/data";
import { Detail } from "@/components/ops/Detail";

const conversation = {
  id: "order", awb: "ORDER-42", brand: "Store", status: "resolved", outcome: "reattempt",
  optedOut: false, humanTakeover: true, lang: "ta", reasonCode: "CUSTOMER_NOT_REACHABLE",
  ndr: {
    cod_amount: 399, customer: { name: "Test", phone: "0000000042" },
    address: { city: "Chennai", pincode: "600001" },
  },
};
const timeline: { id: number; conversationId: string; type: string; data: Record<string, unknown>; createdAt: string }[] = [
  { id: 1, conversationId: conversation.id, type: "message_received", data: {}, createdAt: "2026-12-27T10:00:00Z" },
  { id: 2, conversationId: conversation.id, type: "tms_write_ok", data: { action: "reattempt" }, createdAt: "2026-12-27T10:02:00Z" },
];
const detail = {
  conversation, timeline,
  messages: [{ id: 1, role: "customer", text: "Tomorrow evening", createdAt: timeline[0].createdAt }],
};
const shipment = {
  shipment: {
    status: "REATTEMPT_SCHEDULED", paymentMode: "COD", optedOut: false,
    nextAttempt: { date: "2026-12-28", slot: "evening" },
    location: { city: "Bengaluru", pincode: "560034" },
  },
  attemptNo: 2, courierRemark: "Gate locked",
  timeline: [
    { event: "REATTEMPT_SCHEDULED", at: "2026-12-27T15:31:00+05:30", detail: "Evening slot" },
    { event: "DELIVERY_FAILED", at: "2026-12-27T09:59:00Z", detail: "CUSTOMER_NOT_REACHABLE" },
  ],
};

const readShipment = vi.fn();
let chat = detail;
vi.mock("@/components/ops/api", () => ({
  useAction: () => ({}),
  useResource(path: string, interval: number, revision: string) {
    if (path === "/api/ops/conversations/order") return { data: chat };
    return readShipment(path, interval, revision);
  },
}));

function render(data = detail, result: { data?: ShipmentHistory; error?: string } = { data: shipment }) {
  chat = data;
  readShipment.mockReturnValue({ ...result, refresh: vi.fn() });
  return renderToStaticMarkup(createElement(Detail, {
    id: conversation.id, draft: { text: "Draft reply", change: vi.fn() }, back: vi.fn(), refreshQueue: vi.fn(),
  }));
}

it("merges shipment history by time and labels only the remote events as TMS", () => {
  const html = render();
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toContain("Shipment (from the TMS) Status Delivery rescheduled Next attempt 2026-12-28 · Evening");
  expect(text).toContain("Payment Cash on delivery Attempt 2 Courier remark Gate locked");
  expect(text).toContain("Shipment &amp; timeline (4)");
  const events = html.split("<aside")[1];
  const headings = Array.from(events.matchAll(/<h3[^>]*>(.*?)<\/h3>/g), match =>
    match[1].replace(/<[^>]+>/g, " ").trim());
  expect(headings).toEqual(["TMS Delivery failed", "Customer replied", "TMS Delivery rescheduled", "TMS write OK"]);
  expect(events).toContain("Evening slot");
  expect(events).toContain("Customer not reachable");
});

it("uses the confirmed return label for both shipment state and history", () => {
  const html = render(detail, { data: {
    ...shipment, shipment: { ...shipment.shipment, status: "RTO_CONFIRMED", nextAttempt: null },
    timeline: [{ ...shipment.timeline[0], event: "RTO_CONFIRMED", detail: "" }],
  } });
  expect(html.match(/Return to sender confirmed/g)).toHaveLength(2);
});

it("describes a failed delivery without inventing an attempt date or a courier remark", () => {
  const html = render(detail, { data: {
    ...shipment, timeline: [], courierRemark: null,
    shipment: { ...shipment.shipment, status: "NDR", nextAttempt: null },
  } });
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toContain("Status Delivery failed Next attempt Not scheduled");
  expect(text).toContain("Courier remark None");
});

it("keeps the chat and local timeline available while loading or retrying a failed shipment read", () => {
  const loading = render(detail, {});
  expect(loading).toContain("Loading shipment");
  const failed = render(detail, { error: "TMS timed out" });
  expect(failed).toContain("The TMS is busy");
  expect(failed).toContain(">Try now</button>");
  for (const html of [loading, failed]) {
    expect(html).toContain("Tomorrow evening");
    expect(html).toContain("Customer replied");
    expect(html).toContain("Shipment &amp; timeline (2)");
  }
});

it("reads the shipment without polling and changes its revision only for status, outcome or write results", () => {
  function revision(data = detail) {
    render(data);
    const [path, interval, key] = readShipment.mock.lastCall!;
    expect(path).toBe("/api/ops/conversations/order/shipment");
    expect(interval).toBe(0);
    return key;
  }
  const initial = revision();
  expect(revision({ ...detail, timeline: [...timeline] })).toBe(initial);
  for (const type of ["message_received", "tms_write_attempt", "tms_write_retry"]) {
    const next = { ...timeline[0], id: 3, type };
    expect(revision({ ...detail, timeline: [...timeline, next] })).toBe(initial);
  }
  for (const type of ["tms_write_ok", "tms_write_failed", "tms_write_unknown"]) {
    const next = { ...timeline[0], id: 3, type };
    expect(revision({ ...detail, timeline: [...timeline, next] })).not.toBe(initial);
  }
  expect(revision({ ...detail, conversation: { ...conversation, status: "handed_off" } })).not.toBe(initial);
  expect(revision({ ...detail, conversation: { ...conversation, outcome: "prepaid" } })).not.toBe(initial);
});

it.each(["tms_write_unknown", "tms_write_failed"])("clears the %s warning after recovery, keeping history", type => {
  const failure = { ...timeline[0], type };
  const warning = "Check the shipment before promising an update";
  expect(render({ ...detail, timeline: [failure] })).toContain(warning);
  const recovered = render({ ...detail, timeline: [failure, timeline[1]] });
  expect(recovered).not.toContain(warning);
  expect(recovered).toContain(type === "tms_write_unknown" ? "TMS write uncertain" : "TMS write failed");
  expect(render({ ...detail, timeline: [{ ...failure, conversationId: "older" }] })).not.toContain(warning);
});

it("shows Close chat only for eligible takeovers and distinguishes unanswered follow-up", () => {
  const handoff = { ...conversation, status: "handed_off" };
  expect(render({ ...detail, conversation: handoff })).toContain("Close chat");
  expect(render({ ...detail, conversation: { ...handoff, humanTakeover: false } })).not.toContain("Close chat");
  expect(render()).not.toContain("Close chat");
  const event = { ...timeline[0], type: "handoff", data: { reason: "no_reply" } };
  expect(render({ ...detail, timeline: [event] })).toContain("No reply");
});

it("blocks contact after a booked customer opts out, even during takeover", () => {
  const html = render({ ...detail, conversation: { ...conversation, optedOut: true } });
  expect(html).toContain("Customer opted out");
  expect(html).not.toContain("Bot paused");
  // The redesigned footer removes reply and takeover controls entirely on opt-out.
  expect(html).not.toContain("<input");
  expect(html).not.toContain("Send reply");
  expect(html).not.toMatch(/Take over|End takeover|Close chat/);
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="Call customer"/);
  const enabled = render();
  expect(enabled).toContain("End takeover");
  expect(enabled).toContain('value="Draft reply"');
  expect(enabled).toContain("Send reply");
  expect(enabled.replace(/<svg.*?<\/svg>/g, "")).not.toMatch(/<button[^>]*disabled=""[^>]*>Send reply/);
});

it("shows the corrected location from the TMS and falls back to the failed delivery's address", () => {
  expect(render()).toContain("Bengaluru 560034");
  expect(render()).not.toContain("Chennai 600001");
  expect(render(detail, { error: "Unavailable" })).toContain("Chennai 600001");
});

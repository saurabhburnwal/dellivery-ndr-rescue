import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import MetricsPage from "@/app/(ops)/console/metrics/page";
import { MetricsProvider } from "@/components/ops/MetricsProvider";
import { Workspace } from "@/components/ops/Workspace";
import { useReplyDraft } from "@/components/ops/drafts";
import { Thread } from "@/components/ops/Thread";
import { BrandIcon } from "@/components/ops/BrandIcon";

let total = 1;
let query = "";
const metrics = {
  contacted: 20, replied: 10, resolved: 8, rescuedReplies: 8, rescuedPct: 40, rescuedOfRepliedPct: 80,
  medianMinutesToResolve: 1, costPerRescueInr: 0.5,
  bySource: {
    feed: { contacted: 12, replied: 3, resolved: 2, rescuedReplies: 2 },
    demo: { contacted: 5, replied: 4, resolved: 3, rescuedReplies: 3 },
    eval: { contacted: 3, replied: 3, resolved: 3, rescuedReplies: 3 },
  },
  byReason: { COD_NOT_READY: 20 }, reasonsByLanguage: { ta: { COD_NOT_READY: 13 }, hi: { COD_NOT_READY: 7 } },
  byStatus: { active: 6, resolved: 3, handed_off: 4, no_reply: 5, opted_out: 2 }, byLanguage: { ta: 13, hi: 7 },
  optedOut: 2, handedOff: 4, noReply: 5, awaitingReply: 6, repeatedWritesPrevented: 3,
};
let noReplies = false;
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(query) }));
vi.mock("@/components/ops/api", () => ({
  useResource(path: string) {
    if (path === "/api/ops/metrics") {
      const empty = { contacted: 0, replied: 0, resolved: 0, rescuedReplies: 0 };
      return { data: noReplies ? {
        ...metrics, replied: 0, resolved: 0, rescuedReplies: 0, rescuedPct: 0, rescuedOfRepliedPct: 0, costPerRescueInr: null,
        bySource: { feed: { ...empty, contacted: 20 }, demo: empty, eval: empty },
      } : metrics };
    }
    if (path.startsWith("/api/ops/conversations")) {
      const page = Number(new URL(path, "https://example.test").searchParams.get("page") ?? 1);
      const offset = (page - 1) * 100;
      const conversations = Array.from({ length: Math.min(total - offset, 100) }, (_, i) => ({
        id: String(offset + i), awb: "ORDER-42", customerName: "Private Name", brand: "Store", lang: "hi",
        reasonCode: "COD_NOT_READY", status: "active", createdAt: "2026-12-27T10:00:00Z",
        lastMessage: { role: "customer", text: "कल सुबह", createdAt: "2026-12-27T10:05:00Z" },
      }));
      return { data: { total, page, pageSize: 100, conversations } };
    }
    return {};
  },
}));

it("shows the latest message and its time in place of the customer's name", () => {
  const html = renderToStaticMarkup(createElement(MetricsProvider, null, createElement(Workspace)));
  expect(html).toContain("Customer · कल सुबह");
  expect(html).toContain("Hindi / हिन्दी");
  expect(html).toContain("2026-12-27T10:05:00Z");
  expect(html).not.toContain("Private Name");
  expect(html).toMatch(/aria-label="Live conversations"[^>]*tabindex="0"/i);
  const thread = renderToStaticMarkup(createElement(Thread, { messages: [], phone: "" }));
  expect(thread).toMatch(/role="log"[^>]*aria-label="Chat messages"[^>]*tabindex="0"/i);
});

it("shows the matching range and page limits only for a multi-page queue", () => {
  const render = () => renderToStaticMarkup(createElement(MetricsProvider, null, createElement(Workspace)));
  try {
    total = 100;
    const single = render();
    expect(single).not.toContain("Conversation pages");
    expect(single).not.toContain("1–100 of 100");
    expect(single).not.toContain("Showing ");
    total = 268;
    const first = render();
    expect(first).toContain("1–100 of 268");
    expect(first).toMatch(/<button[^>]*disabled=""[^>]*>Previous/);
    expect(first).not.toMatch(/<button[^>]*disabled=""[^>]*>Next/);
    query = "page=2";
    const middle = render();
    expect(middle).toContain("101–200 of 268");
    expect(middle).not.toMatch(/<button[^>]*disabled=""[^>]*>(Previous|Next)/);
    query = "page=3";
    const last = render();
    expect(last).toContain("201–268 of 268");
    expect(last).not.toMatch(/<button[^>]*disabled=""[^>]*>Previous/);
    expect(last).toMatch(/<button[^>]*disabled=""[^>]*>Next/);
    query = "page=4";
    expect(render()).toContain("Go to first page");
  } finally {
    total = 1;
    query = "";
  }
});

function metricsText() {
  return renderToStaticMarkup(createElement(MetricsProvider, null, createElement(MetricsPage)))
    .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

it("distinguishes the two rescue rates and shows the source breakdown", () => {
  const text = metricsText();
  expect(text).toContain("Rescue rate 80% 8 of 10 who replied Contacted 20 Median time to resolve 1 min Cost per rescue ₹0.50");
  expect(text).toContain("Repeated writes prevented 3");
  expect(text).toContain("20 contacted · 10 not answered yet · 8 rescued, 40% of contacted");
  expect(text).toContain("Live feed 12 3 2 66.7% Demo 5 4 3 75% Judge API 3 3 3 100%");
  expect(text).toContain("does not send the link by SMS or WhatsApp");
});

it("counts only rescues with a reply in the headline and source rates", () => {
  const original = { ...metrics };
  try {
    Object.assign(metrics, {
      contacted: 100, replied: 61, resolved: 57, rescuedReplies: 54, rescuedPct: 57, rescuedOfRepliedPct: 5400 / 61,
      bySource: { ...metrics.bySource, feed: { contacted: 92, replied: 54, resolved: 51, rescuedReplies: 48 } },
    });
    const text = metricsText();
    expect(text).toContain("Rescue rate 88.5% 54 of 61 who replied");
    expect(text).toContain("100 contacted · 39 not answered yet · 57 rescued, 57% of contacted");
    expect(text).toContain("Live feed 92 54 51 88.9%");
  } finally {
    Object.assign(metrics, original);
  }
});

it("shows no rescue rate for a zero reply count, including empty sources", () => {
  noReplies = true;
  try {
    const text = metricsText();
    expect(text).toContain("Rescue rate — No replies yet");
    expect(text).toContain("Live feed 20 0 0 — Demo 0 0 0 — Judge API 0 0 0 —");
    expect(text).not.toMatch(/NaN|Infinity/);
  } finally {
    noReplies = false;
  }
});

it("keeps a separate draft for each conversation and clears only the sent one", () => {
  const steps = [
    { id: "a", expected: "", edit: "First reply" },
    { id: "b", expected: "", edit: "Second reply" },
    { id: "a", expected: "First reply", edit: "" },
    { id: "b", expected: "Second reply" },
    { id: "a", expected: "" },
  ];
  function SwitchThreads() {
    const [index, advance] = useState(0);
    const { id, expected, edit } = steps[index];
    const draft = useReplyDraft(id);
    expect(draft.text).toBe(expected);
    if (edit !== undefined) draft.change(edit);
    if (index < steps.length - 1) advance(index + 1);
    return String(index);
  }
  expect(renderToStaticMarkup(createElement(SwitchThreads))).toBe("4");
});

it("renders language and follow-up totals directly from the metrics response", () => {
  const html = renderToStaticMarkup(createElement(MetricsProvider, null, createElement(MetricsPage)));
  expect(html).toContain('href="/console?lang=ta"');
  expect(html).toContain('href="/console?reason=COD_NOT_READY"');
  expect(html).toContain('aria-label="Delivery issues by language"');
  expect(html).not.toContain("Includes no reply");
  const text = html.replace(/<[^>]+>/g, " ");
  for (const pair of ["Tamil / தமிழ் 13 65%", "Hindi / हिन्दी 7 35%", "Kannada / ಕನ್ನಡ 0 0%", "Opted out 2", "Handed off 4", "No reply 5", "Awaiting reply 6", "Repeated writes prevented 3"]) {
    expect(text.replace(/\s+/g, " ")).toContain(pair);
  }
});

it("uses local brand artwork and falls back to initials for custom names", () => {
  const icon = (name: string) => renderToStaticMarkup(createElement(BrandIcon, { name }));
  expect(icon("  boAt  ")).toContain('src="/brands/boat.png"');
  expect(icon("Lenskart Lite")).toContain('src="/brands/lenskart.png"');
  expect(icon("Example Shop")).toContain(">ES<");
  expect(icon("Example Shop")).not.toContain("<img");
});

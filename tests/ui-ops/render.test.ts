import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import MetricsPage from "@/app/(ops)/console/metrics/page";
import { MetricsProvider } from "@/components/ops/Metrics";
import { Workspace } from "@/components/ops/Workspace";
import { useReplyDraft } from "@/components/ops/drafts";
import { Thread } from "@/components/ops/Thread";

let total = 1;
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/ops/api", () => ({
  useResource(path: string) {
    if (path === "/api/ops/metrics") return { data: {
      contacted: 20, resolved: 8, rescuedPct: 40, medianMinutesToResolve: 1, costPerRescueInr: 0.5,
      byReason: {}, byStatus: {}, byLanguage: { ta: 13, hi: 7 },
      optedOut: 2, handedOff: 4, awaitingReply: 6, repeatedWritesPrevented: 3,
    } };
    if (path === "/api/ops/conversations") {
      const conversations = Array.from({ length: Math.min(total, 100) }, (_, i) => ({
        id: String(i), awb: "ORDER-42", customerName: "Private Name", brand: "Store", lang: "hi",
        reasonCode: "COD_NOT_READY", status: "active", createdAt: "2026-12-27T10:00:00Z",
        lastMessage: { role: "customer", text: "कल सुबह", createdAt: "2026-12-27T10:05:00Z" },
      }));
      return { data: { total, conversations } };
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

it("shows the matching count only when the queue is truncated", () => {
  const render = () => renderToStaticMarkup(createElement(MetricsProvider, null, createElement(Workspace)));
  try {
    total = 100;
    expect(render()).not.toContain("Showing ");
    total = 268;
    expect(render()).toContain("Showing 100 of 268");
  } finally {
    total = 1;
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
  const text = html.replace(/<[^>]+>/g, " ");
  for (const pair of ["Tamil / தமிழ் 13 65%", "Hindi / हिन्दी 7 35%", "Kannada / ಕನ್ನಡ 0 0%", "Opted out 2", "Handed off 4", "Awaiting reply 6", "Repeated writes prevented 3"]) {
    expect(text.replace(/\s+/g, " ")).toContain(pair);
  }
});

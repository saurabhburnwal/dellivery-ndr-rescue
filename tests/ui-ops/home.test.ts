import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import DemoPage from "@/app/(ops)/console/demo/page";
import Home from "@/app/page";
import { samples } from "@/components/home/sample";
import { languages } from "@/components/ops/data";
import { MetricsProvider } from "@/components/ops/Metrics";

let query = "";
let signedIn = true;
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(query) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: signedIn ? "valid" : "expired" }) }) }));
vi.mock("@/lib/auth", () => ({ sessionCookie: "session", isValidSession: async (token?: string) => token === "valid" }));
vi.mock("@/components/ops/ops.css", () => ({}));
vi.mock("@/components/home/home.css", () => ({}));

const wording = {
  en: { yes: "Yes", day: "Monday", booked: "is booked", updated: "Address updated" },
  hinglish: { yes: "Haan", day: "Monday", booked: "book ho gayi", updated: "Address update ho gaya" },
  hi: { yes: "हाँ", day: "सोमवार", booked: "बुक हो गई", updated: "पता अपडेट हो गया" },
  ta: { yes: "ஆம்", day: "திங்கள்", booked: "பதிவு செய்யப்பட்டது", updated: "முகவரி புதுப்பிக்கப்பட்டது" },
  kn: { yes: "ಹೌದು", day: "ಸೋಮವಾರ", booked: "ಬುಕ್ ಆಗಿದೆ", updated: "ವಿಳಾಸ ನವೀಕರಿಸಲಾಗಿದೆ" },
};

it("covers every scenario and language and reads back the change before accepting a yes", () => {
  expect(samples.map(sample => sample.reason)).toEqual(["CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "CUSTOMER_REFUSED"]);
  for (const { reason, conversations } of samples) {
    expect(conversations.map(chat => chat.language).sort()).toEqual(Object.keys(languages).sort());
    for (const { language, messages } of conversations) {
      const { day, yes, updated, booked } = wording[language];
      const [opening, reply, readBack, consent, done] = messages;
      expect(messages.map(message => message.role)).toEqual(["agent", "customer", "agent", "customer", "agent"]);
      expect(opening.text.trim()).toBeTruthy();
      const address = reason === "ADDRESS_ISSUE";
      const detail = address ? "411001" : day;
      expect(reply.text).toContain(detail);
      expect(readBack.text).toContain(detail);
      expect(readBack.text).toContain(yes);
      expect(consent.text).toBe(yes);
      const result = address ? updated : booked;
      for (const line of messages.slice(0, -1)) expect(line.text).not.toContain(result);
      expect(done.text).toContain(result);
      expect(done.text).toContain(detail);
    }
  }
});

it("renders the whole sample, pause control and demo link before hydration", async () => {
  const html = renderToStaticMarkup(await Home());
  expect(html).toContain("Sample conversation");
  expect(html).toContain('aria-label="Pause sample conversation"');
  expect(html).toContain('aria-live="off"');
  for (const message of samples[0].conversations[0].messages) expect(html).toContain(message.text);
  expect(html).toContain('href="/console/demo?reason=CUSTOMER_NOT_REACHABLE&amp;language=en"');
  expect(html.indexOf("Try the demo")).toBeLessThan(html.indexOf("Open ops console"));
});

it("takes the picker values from the URL, as after Back or without JavaScript", async () => {
  query = "reason=CUSTOMER_REFUSED&language=ta";
  const html = renderToStaticMarkup(await Home());
  query = "reason=toString&language=xx";
  expect(renderToStaticMarkup(await Home())).toContain('href="/console/demo?reason=CUSTOMER_NOT_REACHABLE&amp;language=en"');
  query = "";
  expect(html).toContain('href="/console/demo?reason=CUSTOMER_REFUSED&amp;language=ta"');
  expect(html).toContain("என்ன காரணம்?");
  expect(html).toContain('name="reason" value="CUSTOMER_REFUSED"');
  expect(html).toContain('name="language" value="ta"');
});

it("passes only the public test login and keeps a real login link for visitors with an expired session", async () => {
  signedIn = false;
  vi.stubEnv("OPS_USERS", "staff@example.org:private,demo@example.test:example");
  try {
    const home = await Home();
    expect(home.props.login).toEqual({ email: "demo@example.test", password: "example" });
    const html = renderToStaticMarkup(home);
    expect(html).toContain('href="/login?next=demo"');
    vi.stubEnv("OPS_USERS", "staff@example.org:private");
    expect((await Home()).props.login).toBeUndefined();
  } finally {
    signedIn = true;
    vi.unstubAllEnvs();
  }
});

it("preselects valid demo options independently and leaves unknown options at their defaults", () => {
  function selected(search: string) {
    query = search;
    const html = renderToStaticMarkup(createElement(MetricsProvider, null, createElement(DemoPage)));
    return Array.from(html.matchAll(/<option value="([^"]+)" selected=""/g), match => match[1]);
  }
  // With no reason specified, the browser selects the first option as before.
  expect(selected("")).toEqual(["hi"]);
  expect(selected("reason=CUSTOMER_REFUSED&language=kn")).toEqual(["CUSTOMER_REFUSED", "kn"]);
  expect(selected("reason=COD_NOT_READY&language=unknown")).toEqual(["COD_NOT_READY", "hi"]);
  expect(selected("reason=unknown&language=ta")).toEqual(["ta"]);
  expect(selected("reason=constructor&language=toString")).toEqual(selected(""));
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { testLogin } from "@/app/login/test-login";
import { requestCall, requestReminder, send } from "@/components/ops/api";
import { updateFilter } from "@/components/ops/Filters";
import { maskContact, maskPhone } from "@/components/ops/data";
import { describeEvent, writeProblem } from "@/components/ops/events";

describe("login hint", () => {
  it("returns nothing for missing users, ordinary accounts, or a suffix in the password", () => {
    expect(testLogin()).toBeUndefined();
    expect(testLogin("ops@example.org:demo.test,ops@example.test.org:value")).toBeUndefined();
    expect(testLogin("invalid.test:password,ops@example.test:")).toBeUndefined();
  });

  it("selects only the first test address and preserves password punctuation", () => {
    const users = "ops@example.org:other, demo@example.test:with:colon,desk@example.test:second";
    expect(testLogin(users)).toEqual({ email: "demo@example.test", password: "with:colon" });
  });
});

describe("conversation data", () => {
  it("displays only the final two phone digits", () => {
    expect(maskPhone("+91 00000-00042").replace(/\D/g, "")).toBe("42");
    expect(maskPhone("")).toBe("Phone unavailable");
  });

  it("also masks a contact repeated in chat without changing other numbers", () => {
    const phone = "+91 00000-00042";
    expect(maskContact("Call 00000 00042 or " + phone + " at 5 pm", phone))
      .toBe("Call •••• •••• 42 or •••• •••• 42 at 5 pm");
    expect(maskContact("0000000042,0000000042 50000000042", phone))
      .toBe("•••• •••• 42,•••• •••• 42 50000000042");
  });
});

describe("manual replies", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubQueue() {
    const location = { href: "https://example.test/console?id=selected&brand=Store" };
    const history = { replaceState: (_data: unknown, _title: string, url: URL) => { location.href = url.href; } };
    vi.stubGlobal("window", { location, history });
    return () => Object.fromEntries(new URL(location.href).searchParams);
  }

  it("preserves the selected conversation when changing, searching and clearing filters", () => {
    const params = stubQueue();
    updateFilter("status", "active");
    updateFilter("q", "an order");
    updateFilter("brand", "");
    expect(params()).toEqual({
      id: "selected", status: "active", q: "an order",
    });
  });

  it("keeps the selection and filters while paging, then resets the page on filter or search", () => {
    const params = stubQueue();
    updateFilter("page", "3");
    expect(params()).toEqual({ id: "selected", brand: "Store", page: "3" });
    updateFilter("lang", "ta");
    expect(params()).toEqual({ id: "selected", brand: "Store", lang: "ta" });
    updateFilter("page", "2");
    updateFilter("q", "ORDER");
    expect(params()).toEqual({ id: "selected", brand: "Store", lang: "ta", q: "ORDER" });
  });

  it("explains how to send after a takeover conflict, regardless of response format", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ error: "Conflict" }, { status: 409 }))
      .mockResolvedValueOnce(new Response("Conflict", { status: 409 })));
    const reply = () => send("/api/ops/conversations/selected/messages", { text: "Hello" });
    await expect(reply()).rejects.toThrow("Turn on Take over first");
    await expect(reply()).rejects.toThrow("Turn on Take over first");
  });
});

describe("demo controls", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("requests the reminder and both kinds of call on the selected conversation", async () => {
    const post = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ sent: true }))
      .mockResolvedValueOnce(Response.json({ incomingCall: { id: "2", status: "ringing" } }))
      .mockResolvedValueOnce(Response.json({ sid: "test" }));
    vi.stubGlobal("fetch", post);
    await expect(requestReminder("test/id")).resolves.toEqual({ sent: true });
    await expect(requestCall("test/id", "browser")).resolves.toContain("Ringing");
    await expect(requestCall("test/id", "twilio")).resolves.toContain("verified demo phone");
    const path = "/api/ops/conversations/test%2Fid";
    expect(post.mock.calls.map(([url, init]) => [url, init?.method, init?.body])).toEqual([
      [path + "/remind", "POST", undefined],
      [path + "/call", "POST", JSON.stringify({ kind: "browser" })],
      [path + "/call", "POST", JSON.stringify({ kind: "twilio" })],
    ]);
  });

  it("preserves the server's Twilio setup instructions on a 409", async () => {
    const error = "Phone calls are switched off here. Use the browser call instead.";
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ error }, { status: 409 }))
      .mockResolvedValueOnce(new Response(error, { status: 409 })));
    await expect(requestCall("test", "twilio")).rejects.toThrow(error);
    await expect(requestCall("test", "twilio")).rejects.toThrow(error);
  });
});

describe("shipment updates", () => {
  it("keeps a retry distinct from a confirmed replay", () => {
    const retry = describeEvent("tms_write_retry", { attempt: 2, previousError: "TIMEOUT" });
    expect(retry.detail).toContain("Attempt #2");
    expect(retry.detail).toContain("Timeout");
    expect(describeEvent("tms_write_ok", { idempotencyKey: "key" }).title).toBe("TMS write OK");
    expect(describeEvent("tms_write_ok", { replayed: true, action: "reattempt" }).title)
      .toBe("Replay prevented a double booking");
    expect(describeEvent("tms_write_ok", { replayed: false }).title).toBe("TMS write OK");
    expect(describeEvent("tms_write_ok", { idempotentReplay: true }).title).toBe("Replay prevented a double booking");
    expect(describeEvent("tms_write_ok", { "idempotent-replay": "false" }).title).toBe("TMS write OK");
    expect(describeEvent("tms_write_replay", {}).title).toBe("Replay prevented a double booking");
  });

  it("flags failed and uncertain writes without treating retries as failures", () => {
    expect(writeProblem("tms_write_failed")).toBe(true);
    expect(writeProblem("tms_write_unknown")).toBe(true);
    expect(writeProblem("tms_write_retry")).toBe(false);
    expect(writeProblem("tms_write_ok")).toBe(false);
  });
});

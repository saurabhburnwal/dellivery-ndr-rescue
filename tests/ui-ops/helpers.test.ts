import { describe, expect, it } from "vitest";
import { testLogin } from "@/app/login/test-login";
import { languageCounts, maskContact, maskPhone } from "@/components/ops/data";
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
  });

  it("counts one language per conversation", () => {
    expect(languageCounts([{ lang: "hi" }, { lang: "en" }, { lang: "hi" }])).toEqual({ hi: 2, en: 1 });
    expect(languageCounts([])).toEqual({});
  });
});

describe("shipment updates", () => {
  it("keeps a retry distinct from a confirmed replay", () => {
    const retry = describeEvent("tms_write_retry", { attempt: 2, previousError: "TIMEOUT" });
    expect(retry.detail).toContain("Attempt #2");
    expect(retry.detail).toContain("Timeout");
    expect(describeEvent("tms_write_ok", { idempotencyKey: "key" }).title).toBe("TMS write OK");
    expect(describeEvent("tms_write_ok", { idempotentReplay: true }).title).toBe("Idempotent replay");
    expect(describeEvent("tms_write_ok", { "idempotent-replay": "false" }).title).toBe("TMS write OK");
    expect(describeEvent("tms_write_replay", {}).title).toBe("Idempotent replay");
  });

  it("flags failed and uncertain writes without treating retries as failures", () => {
    expect(writeProblem("tms_write_failed")).toBe(true);
    expect(writeProblem("tms_write_unknown")).toBe(true);
    expect(writeProblem("tms_write_retry")).toBe(false);
    expect(writeProblem("tms_write_ok")).toBe(false);
  });
});

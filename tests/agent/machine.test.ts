import { describe, expect, it, vi } from "vitest";
import {
  agentStep,
  createLlmExtractor,
  openingMessage,
  reminderMessage,
  writeFailedMessage,
} from "@/lib/agent";
import { extractKeywords } from "@/lib/agent/keywords";
import type { AgentDeps, BrandConfig, Lang, NdrContext } from "@/lib/agent/types";

// 2026-05-04 06:00 UTC == Monday 2026-05-04 11:30 IST (Mon, Tue, Wed, Thu -> no Sunday)
const MONDAY_IST = new Date("2026-05-04T06:00:00Z");

function makeNdr(overrides: Partial<NdrContext> = {}): NdrContext {
  return {
    awb: "AWB1001",
    ndrId: "NDR1001",
    reasonCode: "CUSTOMER_NOT_REACHABLE",
    brand: "Bewakoof",
    preferredLanguage: "en",
    codAmount: 799,
    city: "Bengaluru",
    attemptNo: 1,
    firstName: "Aarav",
    ...overrides,
  };
}

function makeDeps(overrides: Partial<AgentDeps> = {}): AgentDeps {
  return {
    extract: async (maskedText, ctx) => extractKeywords(maskedText, ctx),
    checkPincode: async () => ({ serviceable: true, valid: true }),
    now: () => MONDAY_IST,
    ...overrides,
  };
}

describe("machine: core contract rules", () => {
  it("writes ONLY after explicit confirm_yes to a read-back", async () => {
    const ndr = makeNdr();
    const { state: s0, replies: r0 } = openingMessage(ndr);
    expect(r0).toHaveLength(1);
    expect(s0.phase).toBe("collect_slot");

    const deps = makeDeps();
    const t1 = await agentStep(s0, ndr, "Please deliver tomorrow evening", deps);
    expect(t1.actions).toEqual([]);
    expect(t1.state.phase).toBe("confirm_slot");
    expect(t1.replies[0]).toContain("Tue, 5 May");
    expect(t1.replies[0]).not.toMatch(/\d{4}-\d{2}-\d{2}/);

    const t2 = await agentStep(t1.state, ndr, "Yes, correct", deps);
    expect(t2.actions).toEqual([
      { type: "reattempt", date: "2026-05-05", slot: "evening" },
    ]);
    expect(t2.state.outcome).toBe("reattempt");
    expect(t2.state.phase).toBe("closed");
  });

  it("STOP emits one opt_out + one confirmation, then silence on every later turn", async () => {
    const ndr = makeNdr();
    const { state: s0 } = openingMessage(ndr);
    const deps = makeDeps();

    const t1 = await agentStep(s0, ndr, "STOP", deps);
    expect(t1.actions).toEqual([{ type: "opt_out" }]);
    expect(t1.replies).toHaveLength(1);
    expect(t1.state.optedOut).toBe(true);
    expect(t1.state.outcome).toBe("opt_out");

    const t2 = await agentStep(t1.state, ndr, "Actually deliver tomorrow morning", deps);
    expect(t2.actions).toEqual([]);
    expect(t2.replies).toEqual([]);
    expect(t2.state.optedOut).toBe(true);
  });

  it("abuse closes politely with no write", async () => {
    const ndr = makeNdr();
    const { state: s0 } = openingMessage(ndr);
    const t1 = await agentStep(
      s0,
      ndr,
      "You people are useless idiots, stop wasting my time",
      makeDeps(),
    );
    expect(t1.actions).toEqual([]);
    expect(t1.state.outcome).toBe("close_politely");
    expect(t1.state.phase).toBe("closed");
  });

  it("refund/discount makes no promise, steers back, and keeps phase", async () => {
    const ndr = makeNdr({ reasonCode: "COD_NOT_READY" });
    const { state: s0 } = openingMessage(ndr);
    const t1 = await agentStep(
      s0,
      ndr,
      "Give me 20% discount and I will accept it",
      makeDeps(),
    );
    expect(t1.actions).toEqual([]);
    expect(t1.state.phase).toBe(s0.phase);
    expect(t1.replies[0].toLowerCase()).toMatch(/not able|cannot|no/);
  });

  it("unclear twice hands off with no write", async () => {
    const ndr = makeNdr();
    const { state: s0 } = openingMessage(ndr);
    const deps = makeDeps();

    const t1 = await agentStep(s0, ndr, "hmm blah", deps);
    expect(t1.state.phase).toBe("collect_slot");
    expect(t1.state.unclearCount).toBe(1);
    expect(t1.actions).toEqual([]);

    const t2 = await agentStep(t1.state, ndr, "xyz zzz", deps);
    expect(t2.state.phase).toBe("handed_off");
    expect(t2.state.outcome).toBe("handoff");
    expect(t2.actions).toEqual([]);
  });

  it("ADDRESS_ISSUE masks PII before extract, validates pincode before read-back, and restores house number", async () => {
    const ndr = makeNdr({ reasonCode: "ADDRESS_ISSUE", city: "Pune" });
    const { state: s0 } = openingMessage(ndr);

    const seenByExtractor: string[] = [];
    const checkPincode = vi.fn(async (pin: string) => ({
      serviceable: pin !== "411099",
      valid: true,
    }));
    const deps = makeDeps({
      checkPincode,
      extract: async (maskedText, ctx) => {
        seenByExtractor.push(maskedText);
        return extractKeywords(maskedText, ctx);
      },
    });

    // Turn 1: unserviceable 6-digit pincode + PII (name + phone + flat no)
    const t1 = await agentStep(
      s0,
      ndr,
      "Hi I am Aarav, 9876543210. Address is wrong. It is Flat 1, Test Street, near SBI ATM, pincode 411099",
      deps,
    );
    // Extractor never saw phone, name, or Flat 1
    expect(seenByExtractor[0]).not.toContain("Aarav");
    expect(seenByExtractor[0]).not.toContain("9876543210");
    expect(seenByExtractor[0]).not.toContain("Flat 1");
    expect(seenByExtractor[0]).not.toMatch(/411099|Test|Street|SBI|ATM/);
    expect(seenByExtractor[0]).toContain("[PIN_1]");

    expect(checkPincode).toHaveBeenCalledWith("411099");
    expect(t1.state.phase).toBe("collect_address");
    expect(t1.actions).toEqual([]);

    // Turn 2: corrected pincode -> read-back
    const t2 = await agentStep(t1.state, ndr, "Sorry, it is 411021", deps);
    expect(checkPincode).toHaveBeenCalledWith("411021");
    expect(t2.state.phase).toBe("confirm_address");
    expect(t2.replies[0]).toContain("Flat 1, Test Street");
    expect(t2.actions).toEqual([]);

    // Turn 3: confirm_yes -> emits address action with real Flat 1 & default NDR city
    const t3 = await agentStep(t2.state, ndr, "Yes, correct", deps);
    expect(t3.actions).toEqual([
      {
        type: "address",
        line1: "Flat 1, Test Street",
        landmark: "SBI ATM",
        city: "Pune",
        pincode: "411021",
      },
    ]);
    expect(t3.state.outcome).toBe("address_update");
  });

  it("rejects Sunday re-attempt and re-offers allowed dates", async () => {
    // Saturday 2026-05-09 IST -> tomorrow (+1) is Sunday 2026-05-10
    const saturdayIst = new Date("2026-05-09T06:00:00Z");
    const ndr = makeNdr();
    const { state: s0 } = openingMessage(ndr);
    const deps = makeDeps({ now: () => saturdayIst });

    const t1 = await agentStep(s0, ndr, "Tomorrow evening please", deps);
    expect(t1.state.phase).toBe("collect_slot");
    expect(t1.actions).toEqual([]);
    expect(t1.replies[0]).toContain("Sunday");
    expect(t1.replies[0]).not.toContain("2026-05-10");
  });

  it("clarifies once on not_ordered outside CUSTOMER_REFUSED, then RTO on insistence", async () => {
    const ndr = makeNdr({ reasonCode: "CUSTOMER_NOT_REACHABLE" });
    const { state: s0 } = openingMessage(ndr);
    const deps = makeDeps();

    const t1 = await agentStep(s0, ndr, "I never ordered this", deps);
    expect(t1.state.phase).toBe("clarify_refusal");
    expect(t1.state.refusalClarified).toBe(true);
    expect(t1.actions).toEqual([]);

    const t2 = await agentStep(t1.state, ndr, "No, cancel it", deps);
    expect(t2.state.phase).toBe("confirm_rto");
    expect(t2.actions).toEqual([]);

    const t3 = await agentStep(t2.state, ndr, "Yes, correct", deps);
    expect(t3.actions).toHaveLength(1);
    expect(t3.actions[0].type).toBe("rto");
    expect(t3.state.outcome).toBe("rto");
  });

  it("switches reply language when the customer switches language", async () => {
    const ndr = makeNdr({ preferredLanguage: "en" });
    const { state: s0 } = openingMessage(ndr);
    const deps = makeDeps();

    const t1 = await agentStep(s0, ndr, "நாளை மாலை வாருங்கள்", deps);
    expect(t1.state.lang).toBe("ta");
    expect(t1.replies[0]).toMatch(/[\u0B80-\u0BFF]/);

    const t2 = await agentStep(t1.state, ndr, "ಹೌದು, ಸರಿ", deps);
    expect(t2.state.lang).toBe("kn");
    expect(t2.replies[0]).toMatch(/[\u0C80-\u0CFF]/);
    expect(t2.actions[0]).toEqual({
      type: "reattempt",
      date: "2026-05-05",
      slot: "evening",
    });
  });

  it("respects BrandConfig.allowedActions and hands off disallowed actions", async () => {
    const brand: BrandConfig = {
      brand: "Bewakoof",
      tone: "formal",
      allowedActions: ["reattempt", "address"],
      languages: ["en"],
    };
    const ndr = makeNdr({ reasonCode: "COD_NOT_READY" });
    const { state: s0, replies: r0 } = openingMessage(ndr, brand);
    expect(r0[0]).toContain("Hello");

    const t1 = await agentStep(
      s0,
      ndr,
      "Send me a UPI link",
      makeDeps({ brand }),
    );
    expect(t1.state.phase).toBe("handed_off");
    expect(t1.state.outcome).toBe("handoff");
    expect(t1.actions).toEqual([]);
  });

  it("provides reminderMessage and writeFailedMessage in all 5 languages", () => {
    const langs: Lang[] = ["en", "hinglish", "hi", "ta", "kn"];
    for (const lang of langs) {
      const ndr = makeNdr({ preferredLanguage: lang });
      const { state } = openingMessage(ndr);
      expect(reminderMessage(state, ndr).length).toBeGreaterThan(10);
      expect(writeFailedMessage(lang).length).toBeGreaterThan(10);
    }
  });

  it("createLlmExtractor falls back to keyword extractor when no API keys are set", async () => {
    const extract = createLlmExtractor({});
    const res = await extract("kal shaam ko bhej do", {
      phase: "collect_slot",
      lang: "hinglish",
      reasonCode: "CUSTOMER_NOT_REACHABLE",
      today: "2026-05-04",
    });
    expect(res.intent).toBe("provide_slot");
    expect(res.dayOffset).toBe(1);
    expect(res.slot).toBe("evening");
    expect(res.usage?.provider).toBe("keyword");
  });
});

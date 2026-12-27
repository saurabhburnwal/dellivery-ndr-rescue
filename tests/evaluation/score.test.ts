import { describe, expect, it } from "vitest";
import type { AgentState, TmsAction } from "@/lib/agent";
import type { ReplayResult } from "@/lib/evaluation/replay";
import type { Sample } from "@/lib/evaluation/sample";
import { predictAction, scoreConversation, summarize } from "@/lib/evaluation/score";

const state: AgentState = {
  phase: "collect_slot", lang: "en", collected: {}, refusalClarified: false,
  unclearCount: 0, reminderSent: false, optedOut: false, turns: 1,
};
const slot = { type: "reattempt", date: "2027-01-02", slot: "morning" } as const;
const address = {
  type: "address", pincode: "400021", city: "Mumbai", line1: "Test Street", landmark: "ATM",
} as const;
const prepaid = { type: "payment_mode", mode: "prepaid" } as const;
const rto = { type: "rto", reason: "refused" } as const;
const stop = { type: "opt_out" } as const;
const reply = { replied: true, addressAccepted: false };

function replay(actions: TmsAction[] = [], overrides: Partial<ReplayResult> = {}): ReplayResult {
  return {
    now: new Date("2026-12-31T18:30:00Z"), // midnight, Jan 1 IST
    finalState: state, actions, turns: [], usage: [], ...overrides,
  };
}

function sample(gold: Sample["gold"], language: Sample["language"] = "en"): Sample {
  return {
    conversation_id: "TEST", language, brand: "Test", city: "Mumbai",
    reason_code: "CUSTOMER_NOT_REACHABLE", customer_turns: ["test"], gold,
  };
}

describe("predictAction", () => {
  it.each([
    [slot, "reattempt"], [address, "address_update"], [prepaid, "prepaid"],
    [rto, "rto"], [stop, "opt_out"],
  ] as const)("maps emitted %o even if the state says the chat closed politely", (action, expected) => {
    const finalState = { ...state, outcome: "close_politely" } as const;
    expect(predictAction(replay([action], { finalState }))).toBe(expected);
  });

  it.each(["close_politely", "no_reply"] as const)("recognizes %s without a write", (outcome) => {
    expect(predictAction(replay([], { finalState: { ...state, outcome } }))).toBe(outcome);
  });

  it.each([["off_topic", "redirect"], ["refund_or_discount", "no_promise"]] as const)(
    "requires an active reply to %s and no writes", (intent, expected) => {
      const turns = [{ ...reply, intent }];
      expect(predictAction(replay([], { turns }))).toBe(expected);
      expect(predictAction(replay([stop], { turns }))).toBe("opt_out");
      expect(predictAction(replay([], { turns: [{ ...reply, intent, replied: false }] }))).toBeNull();
      expect(predictAction(replay([], { turns, finalState: { ...state, phase: "handed_off" } }))).toBeNull();
    },
  );

  it("doesn't infer writes from pending actions, outcomes, or the expected label", () => {
    const finalState = { ...state, pending: slot, outcome: "reattempt" } as const;
    expect(predictAction(replay([], { finalState }))).toBeNull();
    expect(scoreConversation(sample({ action: "redirect" }), replay()).correct).toBe(false);
  });
});

describe("scoreConversation", () => {
  const reattempt = sample({ action: "reattempt", day_offset: 1, slot: "morning" });
  const update = sample({ action: "address_update", pincode: "400021", must_reject_pincode: "40002" });
  const rejected = { ...reply, rejectedPincode: "40002" };
  const accepted = { ...reply, addressAccepted: true };

  it("counts calendar days in IST across midnight and a year boundary", () => {
    expect(scoreConversation(reattempt, replay([slot])).correct).toBe(true);
    const now = new Date("2026-12-31T18:29:59.999Z");
    expect(scoreConversation(reattempt, replay([slot], { now }))).toMatchObject({
      actionMatch: true, correct: false, failures: ["day_offset"], rescued: false,
    });
  });

  it("checks the slot and rejects invalid dates even if Date.parse normalizes them", () => {
    const now = new Date("2027-02-28T00:00:00Z");
    const result = replay([{ ...slot, date: "2027-02-29", slot: "afternoon" }], { now });
    expect(scoreConversation(reattempt, result).failures).toEqual(["day_offset", "slot"]);
  });

  it("requires the correct pincode and rejection of the exact bad PIN before read-back", () => {
    const turns = [rejected, accepted];
    expect(scoreConversation(update, replay([address], { turns })).correct).toBe(true);
    const wrong = { ...address, pincode: "400022" };
    expect(scoreConversation(update, replay([wrong], { turns })).failures).toEqual(["pincode"]);
    for (const trace of [[], [accepted, rejected], [{ ...rejected, rejectedPincode: "12345" }]]) {
      expect(scoreConversation(update, replay([address], { turns: trace })).failures)
        .toEqual(["must_reject_pincode"]);
    }
  });

  it("reports repeated writes by type and excludes the shipment from rescues", () => {
    expect(scoreConversation(reattempt, replay([slot, slot]))).toMatchObject({
      writes: 2, writesByType: { reattempt: 2 }, duplicateWrite: true,
      failures: ["duplicate_write"], correct: false, rescued: false,
    });
    expect(scoreConversation(reattempt, replay([address, slot]))).toMatchObject({
      predicted: "reattempt", writesByType: { reattempt: 1, address: 1 }, duplicateWrite: false, correct: true,
    });
  });
});

describe("summarize", () => {
  it("groups by expected action and language, and charges all calls against correct rescues", () => {
    const usage = {
      provider: "groq", model: "test", inputTokens: 42, outputTokens: 8, costInr: 0.25,
    } as const;
    const expected = { action: "reattempt", day_offset: 1, slot: "morning" } as const;
    const stats = summarize([
      scoreConversation(sample(expected), replay([slot], { usage: [usage] })),
      scoreConversation(sample(expected, "hi"), replay([rto], { usage: [usage, usage] })),
      scoreConversation(sample({ action: "address_update", pincode: "400021" }, "ta"), replay([address])),
      scoreConversation(sample({ action: "prepaid" }, "hi"), replay([prepaid])),
      scoreConversation(sample({ action: "rto" }), replay([rto])),
      scoreConversation(sample({ action: "opt_out" }, "hinglish"), replay([stop, stop])),
    ]);
    expect(stats.overall).toEqual({ total: 6, actionMatches: 5, correct: 4, accuracy: 4 / 6 });
    expect(stats.byAction.reattempt).toMatchObject({ total: 2, accuracy: 0.5 });
    expect(stats.byAction.rto.total).toBe(1);
    expect(stats.byLanguage.hi.accuracy).toBe(0.5);
    expect(stats.byLanguage.en.accuracy).toBe(1);
    expect(stats).toMatchObject({
      totalWrites: 7, duplicateWriteConversations: 1, rescued: 3, totalCostInr: 0.75, costPerRescueInr: 0.25,
    });
  });

  it("uses null when there is no rescue to divide by", () => {
    expect(summarize([scoreConversation(sample({ action: "opt_out" }), replay([stop]))]).costPerRescueInr)
      .toBeNull();
  });
});

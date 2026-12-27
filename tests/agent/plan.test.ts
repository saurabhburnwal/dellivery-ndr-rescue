import { describe, expect, it, vi } from "vitest";
import { agentStep, openingMessage } from "@/lib/agent/machine";
import { extractKeywords } from "@/lib/agent/keywords";
import type { AgentDeps, Extraction, NdrContext, ReasonCode } from "@/lib/agent/types";

const now = new Date("2027-02-01T11:00:00+05:30"); // Monday
const forcedYes = { intent: "confirm_yes", language: "en" } as const;
function chat(reasonCode: ReasonCode = "FUTURE_DELIVERY_REQUESTED") {
  const ndr: NdrContext = {
    reasonCode, preferredLanguage: "en", firstName: "Leena", awb: "PARCEL195", ndrId: "N1",
    attemptNo: 1, city: "Chennai", brand: "Test", codAmount: 700,
  };
  let { state } = openingMessage(ndr);
  const checkPincode = vi.fn(async (pin: string) => ({ serviceable: pin !== "600999" }));
  const deps: AgentDeps = {
    now: () => now,
    extract: async (text, context) => extractKeywords(text, context),
    checkPincode,
  };
  async function turn(text: string, answer?: Extraction) {
    const result = await agentStep(state, ndr, text, answer ? { ...deps, extract: async () => answer } : deps);
    state = result.state;
    return result;
  }
  return { turn, checkPincode };
}

describe("consent for a specific read-back", () => {
  it.each([
    "yes evening day after is perfect", "haan shaam wala final", "yes Wednesday",
    "ok at 6 pm", "हाँ परसों शाम को", "ஆமா மாலை", "ಹೌದು ಸಂಜೆ",
  ])("accepts a matching full or partial repeat: %s", async text => {
    const { turn } = chat();
    const read = await turn("Wednesday after 5");
    expect(read.actions).toEqual([]);
    expect(read.state.phase).toBe("confirm_slot");
    expect((await turn(text)).actions).toEqual([{ type: "reattempt", date: "2027-02-03", slot: "evening" }]);
  });

  it("keeps the unchanged part on each revision and requires a new yes", async () => {
    const { turn } = chat();
    await turn("today morning");
    const day = await turn("yes, tomorrow");
    expect(day.actions).toEqual([]);
    expect(day.state.pending).toMatchObject({ date: "2027-02-02", slot: "morning" });
    const time = await turn("yes, 14:30", forcedYes);
    expect(time.actions).toEqual([]);
    expect(time.state.pending).toMatchObject({ date: "2027-02-02", slot: "afternoon" });
    expect(time.replies[0]).toContain("afternoon");
    const corrected = await turn("yes morning");
    expect(corrected.actions).toEqual([]);
    expect((await turn("yep book that morning slot")).actions).toEqual([day.state.pending]);
  });

  it("uses a model-only revision to ask again", async () => {
    const { turn } = chat();
    await turn("tomorrow morning");
    const next = await turn("yes at dusk", { ...forcedYes, slot: "evening" });
    expect(next.actions).toEqual([]);
    expect(next.state.pending).toMatchObject({ date: "2027-02-02", slot: "evening" });
  });

  it.each([
    "yes, Tuesday or Wednesday", "yes, evening or morning", "yes if possible", "yes probably",
    "yes just wait", "yes, is that guaranteed", "yes, don't book", "not sure about morning",
    "yes, send me a payment link", "yes cancel this", "yes, deliver to House 44",
  ])("a model yes cannot authorize conflicting or uncertain text: %s", async text => {
    const { turn } = chat();
    await turn("Wednesday morning");
    expect((await turn(text, forcedYes)).actions).toEqual([]);
  });

  it("escalates after three blocked model confirmations without writing", async () => {
    const { turn } = chat();
    const read = await turn("Thursday at noon");
    const first = await turn("neat", forcedYes);
    expect(first.replies).toEqual(read.replies);
    expect(first.actions).toEqual([]);
    const second = await turn("lovely", forcedYes);
    expect(second.replies).toHaveLength(1);
    expect(second.replies[0]).toMatch(/yes or no\?$/i);
    expect(second.actions).toEqual([]);
    const third = await turn("brilliant", forcedYes);
    expect(third.state.phase).toBe("handed_off");
    expect(third.actions).toEqual([]);
    expect((await turn("yes")).actions).toEqual([]);
  });

  it("resets the count for a new plan, then allows an explicit yes", async () => {
    const { turn } = chat();
    await turn("Tuesday morning");
    await turn("nice", forcedYes);
    await turn("excellent", forcedYes);
    const revised = await turn("yes Wednesday", forcedYes);
    expect(revised.actions).toEqual([]);
    expect(revised.state.blockedConfirmations).toBe(0);
    const again = await turn("great", forcedYes);
    expect(again.replies).toEqual(revised.replies);
    expect((await turn("yes")).actions).toEqual([revised.state.pending]);
  });

  it("replaces an old plan before taking consent to a different action", async () => {
    const { turn } = chat();
    await turn("tomorrow afternoon");
    const prepaid = await turn("yes pay online please", forcedYes);
    expect(prepaid.actions).toEqual([]);
    expect(prepaid.state.phase).toBe("confirm_prepaid");
    expect((await turn("yes send the payment link")).actions).toEqual([{ type: "payment_mode", mode: "prepaid" }]);
  });
});

describe("address edits", () => {
  it.each(["ok go ahead with the change", "right please update it", "bilkul save kar lo", "yes, pin 600018"])(
    "accepts approval of the checked address: %s", async text => {
      const { turn } = chat("ADDRESS_ISSUE");
      await turn("Flat 73 Spring Lane 600018");
      const read = await turn("Museum");
      expect(read.state.pending).toMatchObject({ line1: "Flat 73 Spring Lane", landmark: "Museum", pincode: "600018" });
      const done = await turn(text);
      expect(done.actions).toEqual([read.state.pending]);
      if (done.state.lang === "en") expect(done.replies[0]).toMatch(/courier has the new address/i);
    },
  );

  it("checks a new PIN even on a forced yes, and preserves other fields", async () => {
    const { turn, checkPincode } = chat("ADDRESS_ISSUE");
    await turn("Flat 73 Spring Lane, near Library, 600018");
    const edit = await turn("yes near North Gate", forcedYes);
    expect(edit.actions).toEqual([]);
    expect(edit.state.pending).toMatchObject({ line1: "Flat 73 Spring Lane", landmark: "North Gate" });
    const invalid = await turn("yes pin 600999", forcedYes);
    expect(invalid.actions).toEqual([]);
    expect(invalid.state.pending).toBeUndefined();
    await turn("600011");
    expect(checkPincode.mock.calls.flat()).toEqual(["600018", "600999", "600011"]);
    const last = await turn("yes use Flat 45 River Road");
    expect(last.actions).toEqual([]);
    expect(last.state.pending).toMatchObject({ line1: "Flat 45 River Road", pincode: "600011", landmark: "North Gate" });
    expect((await turn("yes")).actions).toEqual([last.state.pending]);
  });
});

describe("safety across plan changes", () => {
  it.each(["yes use pin 12345", "yes city is Madurai", "yes, use a different address", "yes change the street"])(
    "does not save previously checked details for %s", async text => {
      const { turn } = chat("ADDRESS_ISSUE");
      await turn("Door 16 South Lane near a temple 600013");
      expect((await turn(text, forcedYes)).actions).toEqual([]);
    },
  );

  it("does not reuse an invalid replaced PIN", async () => {
    const { turn, checkPincode } = chat("ADDRESS_ISSUE");
    await turn("House 22 West Street, near the fair, 600013");
    const answer = await turn("yes 60001", forcedYes);
    expect(answer.state.phase).toBe("collect_address");
    expect(answer.actions).toEqual([]);
    expect((await turn("yes")).actions).toEqual([]);
    expect(checkPincode).toHaveBeenCalledTimes(1);
  });

  it("updates a labeled city without misplacing the street", async () => {
    const { turn } = chat("ADDRESS_ISSUE");
    await turn("House 22 West Street, near the fair, 600013");
    const answer = await turn("yes, city is Salem, pin 636001", forcedYes);
    expect(answer.actions).toEqual([]);
    expect(answer.state.pending).toMatchObject({ line1: "House 22 West Street", city: "Salem", pincode: "636001" });
  });

  it.each([
    "I don't want to cancel", "yes I want it", "yes I will keep it", "please do not return it",
    "I never said cancel", "I'm not sure I want to cancel", "I'm not saying return it",
  ])(
    "does not cancel when a customer changes their mind: %s", async text => {
      const { turn } = chat("CUSTOMER_REFUSED");
      const read = await turn("please cancel the parcel");
      expect(read.state.phase).toBe("confirm_rto");
      expect((await turn(text, forcedYes)).actions).toEqual([]);
    },
  );

  it.each([
    "I don't want to unsubscribe", "How do I opt out?", "Please don't stop my messages",
    "Do not stop the delivery", "stop sending the parcel", "remove my number from the address",
    "Please call me, cancel mat karna", "Will you message me if I stop by tomorrow?",
  ])("protects against a spurious opt-out: %s", async text => {
    const { turn } = chat();
    expect((await turn(text, { intent: "stop", language: "en" })).actions).toEqual([]);
  });
});

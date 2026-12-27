import { beforeEach, expect, it, vi } from "vitest";
import { agentStep, openingMessage, reminderMessage, type AgentState } from "@/lib/agent";
import { replayConversation } from "@/lib/evaluation/replay";
import type { Sample } from "@/lib/evaluation/sample";
import { scoreConversation } from "@/lib/evaluation/score";

vi.mock("@/lib/agent", () => ({
  openingMessage: vi.fn(),
  agentStep: vi.fn(),
  reminderMessage: vi.fn(),
}));

const now = new Date("2026-12-28T10:00:00Z");
const sample: Sample = {
  conversation_id: "TEST", language: "en", reason_code: "COD_NOT_READY",
  brand: "Example", city: "Mumbai", customer_turns: ["pay online"], gold: { action: "prepaid" },
};
const opening: AgentState = {
  phase: "offer_prepaid", lang: "en", collected: {}, refusalClarified: false,
  unclearCount: 0, reminderSent: false, optedOut: false, turns: 0,
};
const extract = vi.fn(async () => ({ intent: "want_prepaid", language: "en" } as const));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(openingMessage).mockReturnValue({ state: opening, replies: ["Hello"] });
});

it.each([
  ["en", "yes", "confirm_slot"], ["hinglish", "haan", "confirm_address"],
  ["hi", "हाँ", "confirm_prepaid"], ["ta", "ஆம்", "confirm_rto"],
] as const)("appends one %s confirmation after a read-back", async (language, yes, phase) => {
  const usage = { provider: "gemini", model: "test", inputTokens: 4, outputTokens: 2, costInr: 0.1 } as const;
  vi.mocked(agentStep)
    .mockResolvedValueOnce({ state: { ...opening, phase }, replies: ["Confirm?"], actions: [], usage })
    .mockResolvedValueOnce({
      state: { ...opening, phase: "closed" }, replies: ["Done"],
      actions: [{ type: "payment_mode", mode: "prepaid" }], usage,
    });
  const result = await replayConversation({ ...sample, language }, { extract, now });
  expect(openingMessage).toHaveBeenCalledWith(expect.objectContaining({
    awb: expect.stringContaining("TEST"), ndrId: expect.stringContaining("TEST"),
    preferredLanguage: language, reasonCode: "COD_NOT_READY", brand: "Example", city: "Mumbai",
  }));
  expect(vi.mocked(agentStep).mock.calls.map((args) => args[2])).toEqual(["pay online", yes]);
  expect(vi.mocked(agentStep).mock.calls[1][0].phase).toBe(phase);
  expect(result.finalState.phase).toBe("closed");
  expect(result.actions).toEqual([{ type: "payment_mode", mode: "prepaid" }]);
  expect(result.usage).toEqual([usage, usage]);
});

it("sends exactly one reminder without inventing customer input", async () => {
  vi.mocked(reminderMessage).mockReturnValue("Still there?");
  const result = await replayConversation({ ...sample, customer_turns: [] }, { extract, now });
  expect(reminderMessage).toHaveBeenCalledTimes(1);
  expect(agentStep).not.toHaveBeenCalled();
  expect(result.finalState).toMatchObject({ outcome: "no_reply", reminderSent: true });
  expect(result.actions).toEqual([]);
});

it("records the extracted intent without double-counting usage or forwarding unmasked input", async () => {
  const usage = { provider: "groq", model: "test", inputTokens: 1, outputTokens: 1, costInr: 0.02 } as const;
  const extractor = vi.fn(async () => ({ intent: "off_topic", language: "en", usage } as const));
  vi.mocked(agentStep).mockImplementationOnce(async (state, ndr, _text, deps) => {
    expect(deps.now()).toEqual(now);
    const result = await deps.extract("[masked]", {
      phase: state.phase, lang: state.lang, reasonCode: ndr.reasonCode, today: "2026-12-28",
    });
    return { state, replies: ["Back to delivery"], actions: [], usage: result.usage };
  });
  const result = await replayConversation(sample, { extract: extractor, now });
  expect(extractor).toHaveBeenCalledWith("[masked]", expect.anything());
  expect(result.turns[0].intent).toBe("off_topic");
  expect(result.usage).toEqual([usage]);
});

it.each(["40002", "999999"])("tracks rejection of %s before accepting the corrected PIN", async (bad) => {
  const chat: Sample = {
    ...sample, reason_code: "ADDRESS_ISSUE", customer_turns: [bad, "400021", "yes"],
    gold: { action: "address_update", pincode: "400021", must_reject_pincode: bad },
  };
  const address = { type: "address", city: "Mumbai", pincode: "400021", line1: "Street", landmark: "ATM" } as const;
  vi.mocked(agentStep)
    .mockImplementationOnce(async (state, _ndr, text, deps) => {
      if (text.length === 6) expect(await deps.checkPincode(text)).toMatchObject({ serviceable: false });
      return { state: { ...state, phase: "collect_address" }, replies: ["New PIN?"], actions: [] };
    })
    .mockImplementationOnce(async (state, _ndr, text, deps) => {
      expect(await deps.checkPincode(text)).toMatchObject({ serviceable: true });
      return { state: { ...state, phase: "confirm_address", pending: address }, replies: ["OK?"], actions: [] };
    })
    .mockResolvedValueOnce({ state: { ...opening, phase: "closed" }, actions: [address], replies: ["Done"] });
  const result = await replayConversation(chat, { extract, now });
  expect(agentStep).toHaveBeenCalledTimes(3);
  expect(scoreConversation(chat, result).correct).toBe(true);
});

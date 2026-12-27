import { describe, expect, it } from "vitest";
import { agentStep, openingMessage, type AgentDeps, type NdrContext } from "@/lib/agent";
import { createLlmExtractor } from "@/lib/agent/llm";

const ndr: NdrContext = {
  awb: "A1", ndrId: "N1", reasonCode: "ADDRESS_ISSUE", preferredLanguage: "en",
  brand: "Plum", city: "Mumbai", codAmount: 399, attemptNo: 1,
};
const deps: AgentDeps = {
  now: () => new Date("2026-12-28T06:00:00Z"),
  extract: createLlmExtractor({}),
  checkPincode: async () => ({ valid: true, serviceable: true }),
};

async function pendingAfter(...turns: string[]) {
  let { state } = openingMessage(ndr);
  for (const text of turns) {
    const step = await agentStep(state, ndr, text, deps);
    expect(step.actions).toEqual([]);
    state = step.state;
  }
  return state.pending;
}

describe("address city", () => {
  it("follows the new pincode to another city", async () => {
    expect(await pendingAfter("Flat 12, 1st Main Road, near Udupi Grand, 560038"))
      .toMatchObject({ type: "address", city: "Bengaluru", pincode: "560038" });
  });

  it("keeps the order's city for the same or an unknown prefix", async () => {
    expect(await pendingAfter("Flat 12, Lake Road, near City Park, 400013")).toMatchObject({ city: "Mumbai" });
    expect(await pendingAfter("Flat 12, Lake Road, near City Park, 999013")).toMatchObject({ city: "Mumbai" });
  });

  it("changes the city when the pincode is corrected", async () => {
    expect(await pendingAfter("Flat 12, Lake Road, near City Park, 400013", "pincode is 560038"))
      .toMatchObject({ city: "Bengaluru", pincode: "560038" });
  });
});

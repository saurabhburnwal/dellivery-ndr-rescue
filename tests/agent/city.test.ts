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

describe("address parts in different orders", () => {
  it.each([
    [["Please update my address to Birch Towers, Malviya Nagar, Flat B-21, opp. Metro Mall, 560 034"], "Birch Towers", "B-21", "Metro Mall"],
    [["Behind Lotus School, Orchid Heights, Indiranagar, door 13, 560034"], "Orchid Heights", "13", "Lotus School"],
    [["next to Tea Point, Sun Residency, JP Nagar, 560034", "Flat 8"], "Sun Residency", "8", "Tea Point"],
    [["new address note kro: Meera Bhavan, Shanti Vihar, flat 56, PNB ke saamne 560 034"], "Meera Bhavan", "56", "PNB"],
    [["Axis Bank ke bagal mein, Neel Apartments, Anand Nagar", "ghar 25", "560 034"], "Neel Apartments", "25", "Axis Bank"],
    [["मेरा नया पता है कृष्णा टावर्स, विजय नगर, फ्लैट 31, स्कूल के पीछे, 560034"], "कृष्णा टावर्स", "31", "स्कूल"],
    [["मंदिर के सामने, गंगा भवन, आदर्श नगर", "मकान 42", "560034"], "गंगा भवन", "42", "मंदिर"],
    [["பள்ளி எதிரில், மல்லிகை இல்லம், அண்ணா நகர், வீட்டு எண் 39, 560 034"], "மல்லிகை இல்லம்", "39", "பள்ளி"],
    [["புதிய முகவரி ரோஜா டவர்ஸ், தியாகராய நகர்", "பிளாட் 58", "கோவில் பக்கத்துல 560034"], "ரோஜா டவர்ஸ்", "58", "கோவில்"],
    [["ಶಾಲೆ ಪಕ್ಕದಲ್ಲಿ, ಸಿರಿ ನಿವಾಸ, ರಾಜಾಜಿ ನಗರ, ಫ್ಲಾಟ್ 78, 560 034"], "ಸಿರಿ ನಿವಾಸ", "78", "ಶಾಲೆ"],
    [["ಹೊಸ ವಿಳಾಸ ಕಾವೇರಿ ಟವರ್ಸ್, ಜಯ ನಗರ", "ಮನೆ ಸಂಖ್ಯೆ 36", "ಬ್ಯಾಂಕ್ ಎದುರು 560034"], "ಕಾವೇರಿ ಟವರ್ಸ್", "36", "ಬ್ಯಾಂಕ್"],
    [["Flat 26", "Violet Homes, Defence Colony", "near Library 560034"], "Violet Homes", "26", "Library"],
    [["Rose Court, Whitefield, Flat 32 near Museum, 560034", "actually door number is 54"], "Rose Court", "54", "Museum"],
    [["Flat 18, Lotus Nest, next to Park Gate, 560034", "हाँ मकान 77"], "Lotus Nest", "77", "Park Gate"],
    [["Oak Manor, Koramangala", "3rd Cross, Flat 15", "opposite Eden Spa, 560 034"], "Oak Manor", "15", "Eden Spa"],
  ] as const)("saves the building, unit and landmark for %s", async (turns, building, number, landmark) => {
    let { state } = openingMessage(ndr);
    for (const text of turns) {
      const step = await agentStep(state, ndr, text, deps);
      expect(step.actions).toEqual([]);
      state = step.state;
    }
    const done = await agentStep(state, ndr, "yes", deps);
    expect(done.actions).toEqual([expect.objectContaining({
      type: "address", line1: expect.stringContaining(building), landmark, pincode: "560034",
    })]);
    expect(done.actions[0]).toMatchObject({ line1: expect.stringContaining(number) });
    expect(state.collected.line1).not.toMatch(/update|note kro|मेरा नया पता|புதிய முகவரி|ಹೊಸ ವಿಳಾಸ/iu);
  });

  it("keeps a separately numbered tower when the flat is corrected", async () => {
    expect(await pendingAfter("Pine Heights, Tower 4, Flat 21, near Town Hall 560034", "door should be 72 instead"))
      .toMatchObject({ line1: "Pine Heights, Tower 4, Flat 72", landmark: "Town Hall" });
  });
});

describe("address city", () => {
  it.each([
    [["Flat 9, Lake Road, near City Park, Bengaluru, 560001"], "Flat 9, Lake Road", "City Park", "Bengaluru"],
    [["Flat 9, Lake Road, Bengaluru 560001, near City Park"], "Flat 9, Lake Road", "City Park", "Bengaluru"],
    [["12 MG Road, Pune 411001", "near SBI bank"], "12 MG Road", "SBI bank", "Pune"],
    [["Flat 9, Pune Road, near Hotel Pune, 411001"], "Flat 9, Pune Road", "Hotel Pune", "Pune"],
    [["मकान 9, पुणे रोड, Pune 411001", "मंदिर के पास"], "मकान 9, पुणे रोड", "मंदिर", "Pune"],
  ] as const)("deduplicates only a final comma-delimited city — %s", async (turns, line1, landmark, city) => {
    expect(await pendingAfter(...turns)).toMatchObject({ line1, landmark, city });
  });
  it("distinguishes Thane from Mumbai and uses no guess for an unknown PIN", async () => {
    expect(await pendingAfter("Flat 16 Lake Road near School, 400601")).toMatchObject({ city: "Thane" });
    expect(await pendingAfter("Flat 16 Lake Road near School, 560038", "pin 560999")).toMatchObject({ city: "Mumbai" });
  });

  it.each(["near Library, Mysuru, 570001", "near Library, city is Mysuru 570001", "near Library, 570001, Mysuru"])(
    "uses a supplied city when the PIN is unknown — %s", async tail => {
      expect(await pendingAfter("Flat 16 Lake Road " + tail)).toMatchObject({ city: "Mysuru", landmark: "Library", pincode: "570001" });
    },
  );

  it.each(["560 034", "560-034"])("keeps the street after a number edit and accepts %s", async pin => {
    expect(await pendingAfter("Flat 12 MG Road near SBI, " + pin, "yes, house is 17"))
      .toEqual({ type: "address", line1: "Flat 17 MG Road", landmark: "SBI", city: "Bengaluru", pincode: "560034" });
  });

  it("keeps each numbered unit with its own field in either order", async () => {
    for (const text of ["Near Shop 4, Flat 12 MG Road, 560038", "Flat 12 MG Road, near Shop 4, 560038"]) {
      expect(await pendingAfter(text)).toMatchObject({ line1: "Flat 12 MG Road", landmark: "Shop 4" });
    }
  });

  it.each(["Lakshmi Bhawan", "Kaveri Nest", "लक्ष्मी भवन", "காவேரி இல்லம்", "ಲಕ್ಷ್ಮಿ ಭವನ"])(
    "keeps a named building without a unit number — %s", async line1 => {
      expect(await pendingAfter(line1 + " near School, 400013")).toMatchObject({ line1, landmark: "School" });
    },
  );

  it.each([
    ["MG Road near SBI", "house", "MG Road"],
    ["MG Road SBI ke paas", "ghar", "MG Road"],
    ["एमजी रोड एसबीआई के पास", "मकान", "एमजी रोड"],
    ["காந்தி தெரு வங்கி அருகில்", "வீட்டு எண்", "காந்தி தெரு"],
    ["ಗಾಂಧಿ ರಸ್ತೆ ಬ್ಯಾಂಕ್ ಹತ್ತಿರ", "ಮನೆ ಸಂಖ್ಯೆ", "ಗಾಂಧಿ ರಸ್ತೆ"],
  ])("asks for a house number in the customer's language — %s", async (text, prompt, line) => {
    const first = await agentStep(openingMessage(ndr).state, ndr, text + ", 400013", deps);
    expect(first.state.phase).toBe("collect_address");
    expect(first.state.pending).toBeUndefined();
    expect(first.replies[0]).toContain(prompt);
    const next = await agentStep(first.state, ndr, "17", deps);
    expect(next.state.pending).toMatchObject({ line1: "17 " + line, pincode: "400013" });
  });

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

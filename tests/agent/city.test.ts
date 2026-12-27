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
    "asks for the house number of a named building and keeps its name — %s", async line1 => {
      expect(await pendingAfter(line1 + " near School, 400013")).toBeUndefined();
      expect(await pendingAfter(line1 + " near School, 400013", "Flat 4"))
        .toMatchObject({ line1: "Flat 4 " + line1, landmark: "School", pincode: "400013" });
    },
  );

  it.each([
    ["Kaveri Nest near School, flat 4, 400013", "flat 4 Kaveri Nest", "School"],
    ["MG Road near SBI, house 12, Mumbai 400013", "house 12 MG Road", "SBI"],
    ["the rider went to the wrong lane, address is Kaveri Nest, near School, flat 4, 400013", "flat 4 Kaveri Nest", "School"],
    ["12 MG Road near Shop 4, Block 3, 400013", "12 MG Road", "Shop 4, Block 3"],
  ])("reads a house number given after the landmark — %s", async (text, line1, landmark) => {
    expect(await pendingAfter(text)).toMatchObject({ line1, landmark, pincode: "400013" });
  });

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

describe("keyword address read-back", () => {
  async function read(text: string) {
    const result = await agentStep(openingMessage(ndr).state, ndr, text, deps);
    expect(result.state.phase).toBe("confirm_address");
    expect(result.actions).toEqual([]);
    return result.state;
  }

  it.each([
    ["14B", "typo, it is 14C not 14B", "14C", "14C is right now, please confirm"],
    ["310", "galti se 310 likh diya, flat 315 hai", "315", "ab sahi hai, 315 hi update kar do"],
    ["54", "54 नहीं 55 है", "55", "हाँ अब 55 सही है, सेव कर दो"],
    ["30A", "30A இல்ல 31A", "31A", "சரி 31A தான் சேவ் பண்ணுங்க"],
    ["86", "86 ಅಲ್ಲ 87", "87", "ಹೌದು 87 ಸರಿಯಾಗಿದೆ, ಸೇವ್ ಮಾಡಿ"],
    ["21", "yes, actually flat 24", "24", "all correct, save this one"],
  ])("corrects only the unit in %s and needs a fresh confirmation", async (old, correction, next, yes) => {
    const state = await read("Flat " + old + ", Elm Heights, Lake Road near Town Hall, 560038");
    const revised = await agentStep(state, ndr, correction, deps);
    const action = { ...state.pending, line1: "Flat " + next + ", Elm Heights, Lake Road" };
    expect(revised.actions).toEqual([]);
    expect(revised.state.pending).toEqual(action);
    expect(revised.replies[0]).toContain(action.line1);
    expect((await agentStep(revised.state, ndr, yes, deps)).actions).toEqual([action]);
  });

  it.each([
    "correct, go ahead and update it", "yes Elm Heights", "Lake Road is correct", "yes near Town Hall",
    "yes, 17 Elm Heights", "yes save this exact address",
    "haan Bengaluru sahi hai", "हाँ 560038 सही है", "சரி இந்த முகவரியை சேமிங்க", "ಹೌದು ಈ ವಿಳಾಸವನ್ನು ಬಳಸಿ",
  ])("agrees to the same details — %s", async yes => {
    const state = await read("Flat 17, Elm Heights, Lake Road near Town Hall, 560038");
    expect((await agentStep(state, ndr, yes, deps)).actions).toEqual([state.pending]);
  });

  it.each([
    "yes, change to Oak Heights", "correct, save Pune", "yes near New Library", "save it if possible",
    "हाँ 560034 सही है", "சரி 22 தான்", "ಹೌದು ಆದರೆ 26", "please don't save 17", "is 17 correct?",
  ])("does not authorize the old address — %s", async text => {
    const state = await read("Flat 17, Elm Heights, Lake Road near Town Hall, 560038");
    expect((await agentStep(state, ndr, text, deps)).actions).toEqual([]);
  });

  it.each(["17 or 19?", "17 not 19", "is it 19?"])("does not adopt a doubtful number — %s", async text => {
    const state = await read("Flat 17, Elm Heights, Lake Road near Town Hall, 560038");
    const step = await agentStep(state, ndr, text, deps);
    expect(step.actions).toEqual([]);
    expect(step.state.pending).toEqual(state.pending);
  });

  it.each([
    ["Oh the label got cut off, building is Elm Heights, Lake Road near Pine Station", "Flat 23", "Elm Heights", "Pine Station"],
    ["Courier went to the old street, kindly update address to Oak Manor, Bay Road, next to Market", "Flat 4", "Oak Manor", "Market"],
    ["Forgot to add, it's Blue Nest, Park Road, Willow Bus Stop", "House 81", "Blue Nest", "Willow Bus Stop"],
    ["सॉरी, नया पता गंगा भवन, मेन रोड, रेलवे स्टेशन", "मकान 35", "गंगा भवन", "रेलवे स्टेशन"],
    ["மன்னிக்கவும், புதிய முகவரி ரோஜா இல்லம், பாரதி தெரு, பள்ளி அருகில்", "வீடு 92", "ரோஜா இல்லம்", "பள்ளி"],
    ["ಕ್ಷಮಿಸಿ, ಹೊಸ ವಿಳಾಸ ಸಿರಿ ನಿವಾಸ, ನೆಹರು ರಸ್ತೆ, ಶಾಲೆ ಹತ್ತಿರ", "ಮನೆ 12", "ಸಿರಿ ನಿವಾಸ", "ಶಾಲೆ"],
  ])("keeps the building and landmark across turns — %s", async (first, unit, name, landmark) => {
    const pending = await pendingAfter(first, unit + ", 560034");
    expect(pending).toMatchObject({ line1: expect.stringContaining(name), landmark, pincode: "560034" });
    expect(pending).toMatchObject({ line1: expect.stringContaining(unit) });
    expect(JSON.stringify(pending)).not.toMatch(/label|courier|forgot|sorry|सॉरी|மன்னிக்கவும்|ಕ್ಷಮಿಸಿ/i);
  });

  it("keeps both directions before the building and street", async () => {
    const proposal = await pendingAfter("Behind Atlas Mall, next to Maya Chemist on Lake Road, Blue Heights, flat 405, Adyar Chennai 600020");
    expect(proposal).toMatchObject({ landmark: "Atlas Mall, next to Maya Chemist", line1: "Lake Road, Blue Heights, flat 405, Adyar Chennai" });
  });
});

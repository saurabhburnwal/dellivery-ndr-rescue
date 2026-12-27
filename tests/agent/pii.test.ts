import { describe, expect, it } from "vitest";
import { maskPII, maskPIIWithMap, unmaskHouseNumbers } from "@/lib/agent/pii";
import { agentStep, openingMessage } from "@/lib/agent/machine";
import type { AgentDeps, Lang, NdrContext } from "@/lib/agent/types";

describe("pii: maskPII", () => {
  it("masks phone numbers, emails and six-digit pincodes", () => {
    const input =
      "Call me at +91 98765 43210 or 9123456789, email rahul.k@example.com, pincode 560038";
    const { masked, found } = maskPII(input);
    expect(masked).not.toContain("98765");
    expect(masked).not.toContain("9123456789");
    expect(masked).not.toContain("rahul.k@example.com");
    expect(masked).toContain("[PHONE]");
    expect(masked).toContain("[EMAIL]");
    expect(masked).not.toContain("560038");
    expect(masked).toContain("[PIN_1]");
    expect(found).toContain("phone");
    expect(found).toContain("email");
  });

  it("masks house/flat numbers inside address lines and restores them via unmaskHouseNumbers", () => {
    const input =
      "The address is wrong. It is Flat 1, Test Street, near SBI ATM, pincode 560038";
    const res = maskPIIWithMap(input);
    expect(res.masked).toContain("[HOUSE]");
    expect(res.masked).not.toContain("Flat 1");
    expect(res.masked).not.toMatch(/560038|Test|Street|SBI|ATM/);
    expect(res.masked).toContain("[PIN_1]");
    expect(res.found).toContain("house");
    expect(unmaskHouseNumbers("[HOUSE], Test Street", res.houseOriginals)).toBe(
      "Flat 1, Test Street",
    );
  });

  it("keeps the missing-house explanation but masks even an invalid pincode", () => {
    const input =
      "House no is missing. Full address: Flat 12B, MG Road, landmark City Mall, 40002";
    const { masked } = maskPII(input);
    expect(masked).toContain("House no is missing");
    expect(masked).toContain("[HOUSE]");
    expect(masked).not.toContain("Flat 12B");
    expect(masked).not.toContain("40002");
  });

  it("masks provided customer name", () => {
    const input = "Hi, I am Priya calling about my order to 411021";
    const { masked, found } = maskPII(input, "Priya");
    expect(masked).not.toContain("Priya");
    expect(masked).toContain("[NAME]");
    expect(masked).not.toContain("411021");
    expect(found).toContain("name");
  });
});

function conversation(lang: Lang, extract?: AgentDeps["extract"]) {
  const ndr: NdrContext = {
    awb: "PRIVATE-1234", ndrId: "N1", brand: "Store", city: "Mumbai", preferredLanguage: lang,
    reasonCode: "ADDRESS_ISSUE", codAmount: 100, attemptNo: 1, firstName: "Kavya", fullName: "Kavya Sharma",
  };
  let { state } = openingMessage(ndr);
  const prompts: string[] = [];
  async function turn(text: string) {
    const step = await agentStep(state, ndr, text, {
      now: () => new Date("2026-12-28T03:00:00Z"),
      checkPincode: async pin => ({ serviceable: pin !== "110099" }),
      extract: async (input, ctx) => {
        prompts.push([input, ctx.lastAgentMessage, ctx.pendingRequest].join("\n"));
        return extract ? extract(input, ctx) : { intent: "unclear", language: lang };
      },
    });
    state = step.state;
    return step;
  }
  return { turn, prompts };
}

describe("address privacy at the extraction boundary", () => {
  it.each([
    ["en", "42 MG Road", "SBI", "near", "110001"],
    ["en", "Flat 78 Church Street", "Sun Bakery", "opposite", "560 034"],
    ["en", "Flat 5 Lakshmi Bhawan", "Orchid Mall", "behind", "400013"],
    ["hinglish", "Makan 53 Gulab Gali", "Moti Hospital", "ke paas", "400021"],
    ["hinglish", "Ghar 75 Neel Nagar", "Lotus Mandir", "ke samne", "411001"],
    ["hinglish", "Flat 9 Kaveri Nest", "Udupi Hotel", "ke piche", "560-034"],
    ["hi", "मकान ४२ राम मार्ग", "शिव मंदिर", "के पास", "११००१६"],
    ["hi", "फ्लैट ३२ लाल गली", "नीली दुकान", "के सामने", "११००१९"],
    ["hi", "फ्लैट ५ शांति भवन", "पीपल स्कूल", "के पीछे", "११०००१"],
    ["ta", "வீடு ௪௨ பாரதி தெரு", "மலர் பள்ளி", "அருகில்", "௬௦௦௦௪௦"],
    ["ta", "கதவு 75 காந்தி சாலை", "பால் கடை", "பக்கத்தில்", "600020"],
    ["ta", "கதவு 5 காவேரி இல்லம்", "தாமரை வங்கி", "எதிரில்", "600040"],
    ["kn", "ಮನೆ ೪೨ ಶಾಂತಿ ರಸ್ತೆ", "ಶಿವ ಶಾಲೆ", "ಹತ್ತಿರ", "೫೬೦೦೩೮"],
    ["kn", "ಫ್ಲಾಟ್ 23 ನೆಹರು ರಸ್ತೆ", "ಕಮಲ ಬ್ಯಾಂಕ್", "ಪಕ್ಕದಲ್ಲಿ", "560034"],
    ["kn", "ಫ್ಲಾಟ್ 5 ಲಕ್ಷ್ಮಿ ಭವನ", "ಮಲ್ಲಿಗೆ ಆಸ್ಪತ್ರೆ", "ಎದುರು", "560071"],
  ] as const)("keeps %s address parts local even on the next turn — %s", async (lang, line1, landmark, marker, pin) => {
    const c = conversation(lang);
    const position = lang === "en" ? marker + " " + landmark : landmark + " " + marker;
    const read = await c.turn(line1 + ", " + position + ", " + pin);
    expect(read.state.pending).toMatchObject({ type: "address", line1, landmark });
    expect((await c.turn("Yes")).actions).toEqual([read.state.pending]);
    expect(c.prompts).toHaveLength(2);
    const sent = c.prompts.join(" ");
    expect(sent).not.toMatch(/Kavya|Sharma|PRIVATE|Mumbai|Chennai|Bengaluru|Delhi|Pune|Thane|\p{Nd}{2}/iu);
    // The opening asks for a house and street in the customer's language.
    // Check the actual input and the entire subsequent read-back separately.
    const addressTurns = c.prompts[0].split("\n")[0] + "\n" + c.prompts[1];
    for (const word of (line1 + " " + landmark).split(" ")) {
      expect(addressTurns, word).not.toMatch(new RegExp("(?<![\\p{L}\\p{M}])" + word + "(?![\\p{L}\\p{M}])", "u"));
    }
    expect(sent).toContain("[PIN_1]");
  });

  it("restores model-only fields and rejects unknown placeholders", async () => {
    const c = conversation("en", async text => {
      expect(text).not.toMatch(/Jasmine|Orchard|Museum|Mysuru|570001/);
      return { language: "en", intent: "provide_address", line1: "[HOUSE] [PLACE_1] [PLACE_2]",
        landmark: "[PLACE_3]", city: "[PLACE_4]", pincode: "[PIN_1]" };
    });
    const read = await c.turn("Flat 57 Jasmine Orchard, Museum, Mysuru, 570001");
    expect(read.state.pending).toEqual({ type: "address", line1: "Flat 57 Jasmine Orchard", landmark: "Museum", city: "Mysuru", pincode: "570001" });
    const bad = conversation("en", async () => ({ language: "en", intent: "provide_address", line1: "[PLACE_99]" }));
    expect((await bad.turn("near Museum 560038")).state.collected.line1).toBeUndefined();
  });

  it("masks a lone landmark, a rejected PIN and a surname in the next prompt", async () => {
    const c = conversation("en");
    await c.turn("Flat 45 Lake Road 110099");
    await c.turn("110001");
    await c.turn("Bluebell");
    await c.turn("Sharma here");
    expect(c.prompts.join(" ")).not.toMatch(/Bluebell|Lake|110099|110001|Sharma|Kavya/);
  });

  it("uses the full local street when the model omits part of it", async () => {
    const c = conversation("en", async () => ({
      intent: "provide_address", language: "en", line1: "[HOUSE]", landmark: "[PLACE_3]", pincode: "[PIN_1]",
    }));
    const read = await c.turn("Sharma here, Flat 42 Lakshmi Bhawan near SBI, 110001");
    expect(read.state.pending).toMatchObject({ line1: "Flat 42 Lakshmi Bhawan", landmark: "SBI" });
    expect(c.prompts[0]).not.toMatch(/Sharma|Lakshmi|Bhawan|SBI|42|110001/);
  });

  it("keeps a bare house number after a name, including outside the address phase", async () => {
    const ndr: NdrContext = {
      awb: "A1", ndrId: "N1", brand: "Store", city: "Delhi", preferredLanguage: "en", fullName: "Riya Sharma",
      reasonCode: "CUSTOMER_NOT_REACHABLE", codAmount: 100, attemptNo: 1,
    };
    const state = openingMessage(ndr).state;
    state.lastAgentMessage = "Confirm 42 MG Road near SBI, 110001 for Riya Sharma?";
    const read = await agentStep(state, ndr, "Sharma here, 42 MG Road near SBI, 110001", {
      now: () => new Date("2026-12-28T03:00:00Z"),
      checkPincode: async () => ({ serviceable: true }),
      extract: async (input, ctx) => {
        expect([input, ctx.lastAgentMessage, ctx.pendingRequest].join(" ")).not.toMatch(/Riya|Sharma|42|MG|Road|SBI|110001/i);
        return { intent: "unclear", language: "en" };
      },
    });
    expect(read.state.pending).toMatchObject({ line1: "42 MG Road", landmark: "SBI" });
  });

  it.each(["९८७६५४३२१०", "௯௮௭௬௫௪௩௨௧௦", "+೯೧ ೯೮೭೬ ೫೬೦ ೦೩೪", "9876 560-034", "۰۹۱۲۳۴۵۶۷۸۹"])(
    "never extracts a PIN from a phone number — %s", async phone => {
      const c = conversation("en");
      const result = await c.turn(phone);
      expect(result.state.collected.pincode).toBeUndefined();
      expect(c.prompts[0]).toContain("[PHONE]");
      expect(c.prompts[0]).not.toMatch(/\p{Nd}{2}/u);
    },
  );

  it("redacts names without fullName and Unicode email addresses", () => {
    expect(maskPII("Sharma here, मेरा.नाम@उदाहरण.भारत").masked).toBe("[NAME] here, [EMAIL]");
  });

  it.each(["please deliver it tomorrow evening", "deliver on 2026-12-29 at 4:30 pm", "2026-12-29 10:00 am", "kal subah 9 baje",
    "कल शाम ६ बजे", "நாளை காலை 8 மணி", "ನಾಳೆ ಸಂಜೆ ೫ ಗಂಟೆ"])("preserves delivery wishes and times — %s", async text => {
    const c = conversation("en");
    await c.turn(text);
    expect(c.prompts[0]).toContain(text);
  });
});

it("masks the first name when the surname is one letter", () => {
  expect(maskPII("Ask Meher tomorrow", "Meher Q").masked).toBe("Ask [NAME] tomorrow");
});

it.each([
  ["My number is nine eight seven six five four three two one zero", "My number is [PHONE]"],
  ["call nau aath saat chhe paanch char teen do ek shunya kal shaam", "call [PHONE] kal shaam"],
  ["मेरा नंबर नौ आठ सात छह पाँच चार तीन दो एक शून्य है", "मेरा नंबर [PHONE] है"],
  ["nine eight double seven six five four three two one, tomorrow evening", "[PHONE] tomorrow evening"],
  ["எண் ஒன்பது எட்டு ஏழு ஆறு ஐந்து நான்கு மூன்று இரண்டு ஒன்று பூஜ்யம்", "எண் [PHONE]"],
  ["ಒಂಬತ್ತು ಎಂಟು ಏಳು ಆರು ಐದು ನಾಲ್ಕು ಮೂರು ಎರಡು ಒಂದು ಸೊನ್ನೆ", "[PHONE]"],
])("masks a phone number written in words: %s", (text, masked) => {
  expect(maskPII(text).masked).toBe(masked);
});

it.each(["between two and four tomorrow", "ek do din baad", "pin five six zero zero three four", "two or three days"])(
  "keeps short number words readable: %s", text => {
    expect(maskPII(text).found).not.toContain("phone");
  },
);

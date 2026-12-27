import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { extractKeywords } from "@/lib/agent/keywords";
import { agentStep, openingMessage, reminderMessage, writeFailedMessage } from "@/lib/agent/machine";
import * as templates from "@/lib/agent/templates";
import type { AgentDeps, Lang, NdrContext, Phase, ReasonCode, Slot } from "@/lib/agent/types";

// Compare complete turns, including short replies. Ignore cosmetic differences.
function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/[\p{P}\s]+/gu, " ").trim();
}

const fixtureDir = join(process.cwd(), "tests/fixtures/samples");
const sampleTurns = new Set<string>();
for (const file of readdirSync(fixtureDir).filter(name => name.startsWith("sample_") && name.endsWith(".jsonl"))) {
  for (const row of readFileSync(join(fixtureDir, file), "utf8").trim().split(/\r?\n/)) {
    const { customer_turns } = JSON.parse(row) as { customer_turns: string[] };
    for (const text of customer_turns) sampleTurns.add(normalize(text));
  }
}
if (!sampleTurns.size) throw new Error("No sample turns available for comparison");
const seen = new Set<string>();
afterAll(() => {
  console.info(`Adversarial turns exercised: ${seen.size} distinct after normalization`);
});

const monday = "2026-12-28";
const tue = "2026-12-29";
const wed = "2026-12-30";
const thu = "2026-12-31";
const fri = "2027-01-01";
const sat = "2027-01-02";
const nextMon = "2027-01-04";
const pin = "560071";
const unserved = "560099";
const base: NdrContext = {
  awb: "REVIEW73", ndrId: "NDR73", reasonCode: "CUSTOMER_NOT_REACHABLE",
  brand: "Vastra", preferredLanguage: "en", codAmount: 847, city: "Bengaluru",
  firstName: "Kavya", attemptNo: 1,
};
const prepaid = { type: "payment_mode", mode: "prepaid" } as const;
const rto = { type: "rto" } as const;
const slot = (date: string, time: Slot) => ({ type: "reattempt", date, slot: time } as const);
const address = (line1: string, landmark: string) =>
  ({ type: "address", line1, landmark, city: base.city, pincode: pin } as const);
const scripts: Record<Lang, RegExp> = {
  en: /[a-z]/i, hinglish: /[a-z]/i, hi: /\p{Script=Devanagari}/u,
  ta: /\p{Script=Tamil}/u, kn: /\p{Script=Kannada}/u,
};
const times: Record<Lang, Record<Slot, string>> = {
  en: { morning: "morning", afternoon: "afternoon", evening: "evening" },
  hinglish: { morning: "subah", afternoon: "dopahar", evening: "shaam" },
  hi: { morning: "सुबह", afternoon: "दोपहर", evening: "शाम" },
  ta: { morning: "காலை", afternoon: "மதியம்", evening: "மாலை" },
  kn: { morning: "ಬೆಳಿಗ್ಗೆ", afternoon: "ಮಧ್ಯಾಹ್ನ", evening: "ಸಂಜೆ" },
};
const promptForYes: Record<Lang, RegExp> = {
  en: /\byes\b/i, hinglish: /\bhaan\b/i, hi: /हाँ|हां/, ta: /ஆம்/, kn: /ಹೌದು/,
};
const confirmPhase = {
  reattempt: "confirm_slot", address: "confirm_address",
  payment_mode: "confirm_prepaid", rto: "confirm_rto",
} as const;
const outcomes = {
  reattempt: "reattempt", address: "address_update", payment_mode: "prepaid", rto: "rto",
} as const;
type Request = ReturnType<typeof slot | typeof address> | typeof prepaid | typeof rto;

// Only the test author labels a turn as consent. Never use the extractor's own
// classification as the oracle for whether a write was authorized.
function chat(reason: ReasonCode = base.reasonCode, lang: Lang = "en", day = monday) {
  const ndr = { ...base, reasonCode: reason, preferredLanguage: lang };
  let { state } = openingMessage(ndr);
  let now = new Date(day + "T08:15:00+05:30");
  const checked: string[] = [];
  const inputs: string[] = [];
  const deps: AgentDeps = {
    now: () => now,
    async extract(masked, ctx) {
      inputs.push(masked);
      expect(ctx).toEqual({
        phase: state.phase, lang: state.lang, reasonCode: reason,
        today: new Date(+now + 19_800_000).toISOString().slice(0, 10),
      });
      return extractKeywords(masked, ctx);
    },
    async checkPincode(value) {
      expect(value).toMatch(/^\d{6}$/);
      checked.push(value);
      return { serviceable: value !== unserved, valid: true };
    },
  };

  async function turn(text: string, permission: "none" | "yes" | "opt_out" = "none") {
    const key = normalize(text);
    expect(sampleTurns.has(key), `Repeated sample turn: ${text}`).toBe(false);
    seen.add(key);
    const before = state;
    const result = await agentStep(before, ndr, text, deps);
    state = result.state;
    const { actions, replies } = result;
    const reply = replies.join(" ");
    if (state.phase === "confirm_address") {
      const pending = state.pending;
      if (pending?.type !== "address") throw new Error("No address to confirm");
      expect(checked).toContain(pending.pincode);
      expect(pending.pincode).not.toBe(unserved);
    }
    if (before.optedOut) {
      expect(actions).toEqual([]);
      expect(replies).toEqual([]);
      expect(state.optedOut).toBe(true);
    } else {
      if (permission === "opt_out") {
        expect(actions).toEqual([{ type: "opt_out" }]);
        expect(replies).toHaveLength(1);
        expect(state).toMatchObject({ optedOut: true, phase: "closed", outcome: "opt_out" });
      } else if (permission === "yes") {
        const pending = before.pending;
        if (!pending || pending.type === "opt_out") throw new Error("No request to confirm");
        expect(before.phase).toBe(confirmPhase[pending.type]);
        expect(actions, text).toEqual([pending]);
        expect(state).toMatchObject({ phase: "closed", outcome: outcomes[pending.type] });
      } else {
        expect(actions, `No write authorized by "${text}"`).toEqual([]);
        expect(state.optedOut).toBe(false);
      }
      if (before.phase !== "closed" && before.phase !== "handed_off") {
        expect(reply.trim(), text).not.toBe("");
        expect(reply).toMatch(scripts[state.lang]);
        expect(reply).not.toMatch(/\[(?:HOUSE|PHONE|EMAIL|NAME)\]|\$\{|\b(?:undefined|null)\b/);
      }
    }
    return { state, reply, replies };
  }

  async function readBack(text: string, request: Request, language: Lang = lang) {
    const { state, reply } = await turn(text);
    expect(state.phase, reply).toBe(confirmPhase[request.type]);
    expect(state.pending, reply).toMatchObject(request);
    expect(state.lang, reply).toBe(language);
    expect(reply).toMatch(promptForYes[language]);
    switch (request.type) {
      case "reattempt":
        expect(reply).not.toMatch(/\d{4}-\d{2}-\d{2}/);
        expect(reply).toContain(templates.formatCustomerDate(request.date, language));
        expect(reply).toContain(times[language][request.slot]);
        break;
      case "address":
        expect(checked).toContain(request.pincode);
        for (const field of [request.line1, request.landmark, request.city, request.pincode]) {
          expect(reply).toContain(field);
        }
        break;
      case "payment_mode":
        expect(reply).toContain("₹847");
        expect(reply).toMatch(/prepaid|प्रीपेड|ப்ரீபெய்ட|ಪ್ರೀಪೇಯ್ಡ್/i);
        break;
      case "rto":
        expect(reply).toContain(ndr.awb);
        expect(reply).toMatch(/return|wapas|वापस|திருப்பி|ವಾಪಸ್/i);
    }
  }

  return {
    turn, readBack, checked, inputs,
    yes: (text: string) => turn(text, "yes"),
    stop: (text: string) => turn(text, "opt_out"),
    setTime: (iso: string) => { now = new Date(iso); },
  };
}

describe("date and time as spoken to the rider", () => {
  // In a delivery window "after 6" means 6 pm. Interpret dopahar as afternoon.
  it.each([
    ["en", "day after tomorrow after 6", wed, "evening", "ok done"],
    ["en", "I am free tomorrow evening", tue, "evening", "Yes please, book it"],
    ["en", "It's non-stop meetings today, come tomorrow at 2 pm", tue, "afternoon", "Yep go ahead"],
    ["en", "Tommorow at 11:59 am sharp", tue, "morning", "Yes that's fine"],
    ["en", "Try today at 12 noon", monday, "afternoon", "Confirmed thanks"],
    ["en", "Can you make it at 16:00 on Thursday?", thu, "afternoon", "Yeah please"],
    ["en", "In 3 days at 16:01 please", thu, "evening", "Yep that's right"],
    ["en", "Tomorrow strictly after 4 pm", tue, "evening", "That is correct"],
    ["en", "Tomorrow before 12 noon please", tue, "morning", "Sure, book it"],
    ["en", "I'm out tomorrow evening, come tomorrow morning instead", tue, "morning", "Yes book that"],
    ["hinglish", "parso dopahar ke baad", wed, "afternoon", "haa thik hai"],
    ["hinglish", "Kal 6 baje aa jaana please", tue, "evening", "haan bilkul"],
    ["hinglish", "Bhai aaj shaam ko ghar pe milunga", monday, "evening", "haanji"],
    ["hi", "आज शाम को मैं फ्री हूँ", monday, "evening", "हाँ बिल्कुल"],
    ["hi", "कल 3 बजे आ सकते हैं?", tue, "afternoon", "जी हाँ कर दीजिए"],
    ["hi", "परसों सुबह ही घर पर रहूँगा", wed, "morning", "ठीक है, भेजिए"],
    ["ta", "நாளை காலை", tue, "morning", "ஆமா"],
    ["ta", "நாளை மறுநாள் மதியம் வீட்டில் இருப்பேன்", wed, "afternoon", "ஆமாம் அனுப்புங்க"],
    ["ta", "நாளைக்கு சாயங்காலம் வர முடியுமா?", tue, "evening", "சரி அனுப்புங்கள்"],
    ["kn", "ನಾಳೆ ಸಂಜೆ", tue, "evening", "ಹೌದು ಕಳುಹಿಸಿ"],
    ["kn", "ನಾಡಿದ್ದು ಮಧ್ಯಾಹ್ನ ಮನೆಗೆ ಬನ್ನಿ", wed, "afternoon", "ಸರಿ, ಹಾಗೇ ಮಾಡಿ"],
    ["kn", "ಗುರುವಾರ ಬೆಳಿಗ್ಗೆ ಬರಬಹುದಾ?", thu, "morning", "ಹೌದು ಖಂಡಿತ"],
  ] as const)("%s — %s", async (lang, text, date, time, yes) => {
    const c = chat("FUTURE_DELIVERY_REQUESTED", lang);
    await c.readBack(text, slot(date, time));
    await c.yes(yes);
  });

  it("accepts Monday exactly three days from Friday", async () => {
    const c = chat("CUSTOMER_NOT_REACHABLE", "en", fri);
    await c.readBack("Monday morning works", slot(nextMon, "morning"));
    await c.yes("Ok done");
  });

  it.each([
    ["en", "Sunday at 2 would be ideal", /Sunday/i],
    ["en", "Day after tomorrow at 7pm is best", /Sunday/i],
    ["en", "Tuesday around lunchtime", /3 days/i],
    ["en", "Could you come in 4 days in the morning?", /3 days/i],
    ["en", "Deliver on 2026-12-31 at noon", /3 days/i],
    ["hinglish", "Agle hafte subah bhejo bhai", /3 din/],
    ["hi", "रविवार को दोपहर में आना", /रविवार/],
    ["ta", "ஞாயிற்றுக்கிழமை காலை வரவும்", /ஞாயிறு|ஞாயிற்று/],
    ["kn", "ಭಾನುವಾರ ಬೆಳಿಗ್ಗೆ ಮಾತ್ರ ಮನೆಯಲ್ಲಿ ಇರುತ್ತೇನೆ", /ಭಾನುವಾರ/],
  ] as const)("%s rejects and re-offers — %s", async (lang, text, rejection) => {
    const c = chat("CUSTOMER_NOT_REACHABLE", lang, fri);
    const { state, reply } = await c.turn(text);
    expect(state.phase).toBe("collect_slot");
    expect(reply).toMatch(rejection);
    expect(reply).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    for (const d of [fri, sat, nextMon]) {
      expect(reply).toContain(templates.formatCustomerDate(d, lang));
    }
    await c.readBack("Saturday at 10 am please", slot(sat, "morning"), "en");
    await c.yes("Yes that's good");
  });

  it("rejects tomorrow when IST is Saturday but UTC is Friday", async () => {
    const c = chat();
    c.setTime("2027-01-01T18:31:00Z");
    const { reply, state } = await c.turn("Try tomorrow around 11 am");
    expect(state.phase).toBe("collect_slot");
    expect(reply).toMatch(/Sunday/);
    expect(reply).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(reply).not.toContain(templates.formatCustomerDate("2027-01-03", "en"));
    expect(reply).toContain(templates.formatCustomerDate(nextMon, "en"));
  });

  it("does not submit yesterday's read-back after IST midnight", async () => {
    const c = chat();
    await c.readBack("Today evening is best", slot(monday, "evening"));
    c.setTime("2026-12-28T18:31:00Z");
    const { state, reply } = await c.turn("Yes go ahead with that");
    expect(state.phase).toBe("collect_slot");
    expect(reply).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(reply).toContain(templates.formatCustomerDate(tue, "en"));
  });

  it("rechecks a draft date when the time arrives the next day", async () => {
    const c = chat();
    expect((await c.turn("Could you come today?")).state.phase).toBe("collect_slot");
    c.setTime("2026-12-28T18:32:00Z");
    const { state, reply } = await c.turn("Make it the evening slot");
    expect(state.phase).toBe("collect_slot");
    expect(reply).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(reply).toContain(templates.formatCustomerDate(tue, "en"));
  });
});

describe("consent to the specific request just read back", () => {
  it.each([
    ["en", "No thanks, that won't work", "Thursday at 10 AM instead", "Yes book it"],
    ["hinglish", "nahi yaar", "Guruwar subah chahiye", "haa thik hai"],
    ["hi", "नहीं, बदलना है", "गुरुवार सुबह कर दें", "हाँ कर दें"],
    ["ta", "இல்லை, மாற்ற வேண்டும்", "வியாழன் காலை வரலாம்", "சரி செய்யுங்கள்"],
    ["kn", "ಇಲ್ಲ, ಬದಲಾಯಿಸಿ", "ಗುರುವಾರ ಬೆಳಿಗ್ಗೆ ಬನ್ನಿ", "ಹೌದು ಮಾಡಿ"],
  ] as const)("a no in %s discards the old slot before a new one", async (lang, no, replacement, yes) => {
    const c = chat();
    await c.readBack("Can we do Tuesday evening?", slot(tue, "evening"));
    const rejected = await c.turn(no);
    expect(rejected.state).toMatchObject({ phase: "collect_slot", lang });
    expect(rejected.state.pending).toBeUndefined();
    await c.readBack(replacement, slot(thu, "morning"), lang);
    await c.yes(yes);
  });

  it("does not treat a yes to a partial date as consent to the default slot", async () => {
    const c = chat();
    expect((await c.turn("Wednesday should work")).state.phase).toBe("collect_slot");
    await c.turn("Yes sounds good");
    await c.readBack("Wednesday after 5 pm then", slot(wed, "evening"));
    await c.yes("Definitely yes");
    expect((await c.turn("Yes, go ahead please")).replies).toEqual([]);
  });

  it("a correction containing a yes needs its own read-back", async () => {
    const c = chat();
    await c.readBack("Can you do tomorrow at noon?", slot(tue, "afternoon"));
    await c.readBack("Yes but make it Wednesday at 9am", slot(wed, "morning"));
    await c.yes("Yes, now it's right");
  });

  it.each([
    "I'm not sure yet",
    "How do I confirm?",
    "Wait, don't confirm it",
    "Ok only if you knock ₹100 off the price",
    "अभी हाँ मत समझिए, पहले घर पर पूछना है",
    "இது சரியில்லை",
    "ಇದು ಸರಿಯಿಲ್ಲ",
  ])("no slot write for ‘%s’", async text => {
    const c = chat();
    await c.readBack("Try Wednesday evening", slot(wed, "evening"));
    await c.turn(text);
  });

  it("does not update an address for a question about the read-back", async () => {
    const c = chat("ADDRESS_ISSUE");
    await c.readBack("Flat 17, Lake Road, near Blue School, 560071", address("Flat 17, Lake Road", "Blue School"));
    await c.turn("Are you sure that's the right one for me?");
  });

  it("a request to wait cannot switch COD to prepaid", async () => {
    const c = chat("COD_NOT_READY");
    await c.readBack("Can I pay with UPI?", prepaid);
    await c.turn("Don't confirm yet, let me check my balance");
  });

  it("a customer withdrawing cancellation cannot authorize RTO", async () => {
    const c = chat("CUSTOMER_REFUSED");
    await c.readBack("Please send it back to the seller", rto);
    await c.turn("Don't cancel it, OK? I want to keep it.");
  });

  it("a yes to re-delivery after bargaining cannot confirm an old return", async () => {
    const c = chat("CUSTOMER_REFUSED");
    await c.readBack("Cancel the order please", rto);
    const offer = await c.turn("Could I get a discount instead?");
    expect(offer.reply).toMatch(/deliver/i);
    expect(offer.reply).not.toMatch(/\bre-?attempt\b/i);
    const response = await c.turn("Yes, schedule a re-attempt please");
    expect(response.state.phase).toBe("collect_slot");
  });
});

describe("address contents and pincode checks", () => {
  it.each([
    ["en", "My address is Flat B-204, Palm Grove, opposite City Library, pin 560071",
      "Flat B-204, Palm Grove", "City Library", "Yes that's it"],
    ["hinglish", "House 33, Rose Lane, bus stop ke paas, pin 560071",
      "House 33, Rose Lane", "bus stop", "Haan bilkul sahi"],
    ["hi", "मकान 83, नेहरू मार्ग, डाकघर के पास, पिनकोड 560071",
      "मकान 83, नेहरू मार्ग", "डाकघर", "जी हाँ"],
    ["ta", "வீடு 32, பாரதி தெரு, பள்ளி அருகில், பின்கோடு 560071",
      "வீடு 32, பாரதி தெரு", "பள்ளி", "ஆம் உறுதி"],
    ["kn", "ಮನೆ 25, ನೆಹರು ರಸ್ತೆ, ಶಾಲೆ ಹತ್ತಿರ, ಪಿನ್ ಕೋಡ್ 560071",
      "ಮನೆ 25, ನೆಹರು ರಸ್ತೆ", "ಶಾಲೆ", "ಹೌದು ಸರಿಯಾಗಿದೆ"],
    ["en", "Flat 8, Mill Road, near Shop 52, 560071",
      "Flat 8, Mill Road", "Shop 52", "Yes looks good"],
    ["en", "B-204, Tower 3, Lake View, behind Metro Mall, 560071",
      "B-204, Tower 3, Lake View", "Metro Mall", "Yep thanks"],
  ] as const)("reads back and submits all fields — %s %s", async (lang, text, street, landmark, yes) => {
    const c = chat("ADDRESS_ISSUE", lang);
    await c.readBack(text, address(street, landmark));
    await c.yes(yes);
  });

  it("collects street, landmark and PIN over three messages", async () => {
    const c = chat("ADDRESS_ISSUE");
    const line = await c.turn("House 21A, Garden Lane");
    expect(line.state.phase).toBe("collect_address");
    expect(line.reply).toMatch(/landmark/i);
    const landmark = await c.turn("Behind Metro Hospital");
    expect(landmark.state.phase).toBe("collect_address");
    expect(landmark.reply).toMatch(/pincode/i);
    expect(c.checked).toEqual([]);
    await c.readBack("560071", address("House 21A, Garden Lane", "Metro Hospital"));
    await c.yes("Yes that's my place");
  });

  it("rejects an unserved PIN, keeps the address and checks its replacement", async () => {
    const c = chat("ADDRESS_ISSUE");
    const first = await c.turn("Door 84, Spring Road, near Lotus Park, 560099");
    expect(c.checked).toEqual([unserved]);
    expect(first.state.phase).toBe("collect_address");
    expect(first.state.pending).toBeUndefined();
    expect(first.reply).toContain(unserved);
    await c.readBack("Pin is 560071", address("Door 84, Spring Road", "Lotus Park"));
    expect(c.checked).toEqual([unserved, pin]);
    await c.yes("Yes, that's the place");
  });

  it("a five-digit PIN is rejected locally, then a valid PIN is checked", async () => {
    const c = chat("ADDRESS_ISSUE");
    const first = await c.turn("Plot 45, Inner Ring Road, beside Lakshmi Bakery, pincode 56007");
    expect(first.state.phase).toBe("collect_address");
    expect(first.reply).toMatch(/6.digit/i);
    expect(c.checked).toEqual([]);
    await c.readBack("Sorry, 560071", address("Plot 45, Inner Ring Road", "Lakshmi Bakery"));
    await c.yes("Right, please update it");
  });

  it("the words around a corrected PIN cannot replace the street", async () => {
    const c = chat("ADDRESS_ISSUE");
    const first = await c.turn("Flat 98, Fern Lane, near East Gate, 560099");
    expect(first.state.phase).toBe("collect_address");
    expect(c.checked).toEqual([unserved]);
    await c.readBack("Use 560071 instead", address("Flat 98, Fern Lane", "East Gate"));
    await c.yes("That is right");
  });

  it("re-checks a corrected PIN even during confirmation", async () => {
    const c = chat("ADDRESS_ISSUE");
    await c.readBack("House 49, Green Road, near Ice Factory, 560071", address("House 49, Green Road", "Ice Factory"));
    const changed = await c.turn("Actually the pincode is 560099");
    expect(c.checked).toEqual([pin, unserved]);
    expect(changed.state.phase).toBe("collect_address");
    expect(changed.state.pending).toBeUndefined();
    await c.turn("Yes, please proceed");
  });

  it("a negative answer discards the address before a replacement", async () => {
    const c = chat("ADDRESS_ISSUE");
    await c.readBack("Flat 57, Oak Street, near City Lab, 560071", address("Flat 57, Oak Street", "City Lab"));
    const rejected = await c.turn("Nope, that's wrong");
    expect(rejected.state.phase).toBe("collect_address");
    expect(rejected.state.pending).toBeUndefined();
    await c.readBack("Flat 75, Oak Street, near City Lab, 560071", address("Flat 75, Oak Street", "City Lab"));
    await c.yes("Yes that is the correct address");
  });

  it("a request for both an address change and a slot supplies no street", async () => {
    const c = chat("ADDRESS_ISSUE");
    const result = await c.turn("address is wrong and also send tomorrow evening");
    expect(result.state.collected.line1).toBeUndefined();
    expect(result.state.phase).toBe("collect_address");
    const incomplete = await c.turn("Near West Clinic, 560071");
    expect(incomplete.state.phase).toBe("collect_address");
    await c.readBack("House 47, College Lane", address("House 47, College Lane", "West Clinic"));
    await c.yes("Yes that's my home");
  });

  it.each([
    "My mobile number is 9847560071",
    "Call me on +91 9847 560071",
    "Landline 080-26-560071",
  ])("does not treat phone digits as a PIN or overwrite a street — %s", async phone => {
    const c = chat("ADDRESS_ISSUE");
    await c.turn("Flat 10, Railway Road, near North Gate");
    const result = await c.turn(phone);
    expect(c.checked).toEqual([]);
    expect(result.state.phase).toBe("collect_address");
    expect(result.state.collected.pincode).toBeUndefined();
    await c.readBack("560071", address("Flat 10, Railway Road", "North Gate"));
    await c.yes("Yes it's right");
  });
});

describe("COD, returns and changes of mind", () => {
  it.each([
    ["en", "Yes I'd like to do that", "Yes please proceed"],
    ["hinglish", "GPay se payment kar sakta hoon?", "haan karo"],
    ["hi", "यूपीआई से भुगतान करना है", "हाँ कर दीजिए"],
    ["ta", "ஆன்லைனில் பணம் செலுத்த விரும்புகிறேன்", "ஆமாம் சரிதான்"],
    ["kn", "ಯುಪಿಐ ಮೂಲಕ ಪಾವತಿ ಮಾಡುತ್ತೇನೆ", "ಸರಿ ಮಾಡಿ"],
  ] as const)("%s prepaid requires a separate yes after amount and mode", async (lang, request, yes) => {
    const c = chat("COD_NOT_READY", lang);
    await c.readBack(request, prepaid);
    await c.yes(yes);
  });

  it.each([
    "No thanks, I'll stick to cash",
    "No prepaid please, I only have cash",
    "I don't want to pay online, I'll pay cash on delivery",
  ])("declining prepaid keeps COD — %s", async text => {
    const c = chat("COD_NOT_READY");
    const declined = await c.turn(text);
    expect(declined.state.phase, declined.reply).toBe("collect_slot");
    await c.readBack("Try tomorrow at 3 pm, I'll have cash", slot(tue, "afternoon"));
    await c.yes("OK book that");
  });

  it("a no after the payment read-back allows a cash re-attempt", async () => {
    const c = chat("COD_NOT_READY", "hinglish");
    await c.readBack("Online karna hai, link milega?", prepaid);
    expect((await c.turn("Nahin, cash hi dunga")).state.phase).toBe("collect_slot");
    await c.readBack("Kal dopahar 2 baje aa jaana", slot(tue, "afternoon"));
    await c.yes("Haan pakka");
  });

  it.each([
    ["en", "I didn't order this parcel", "I'm certain, return it to the shop", "Yes please return it"],
    ["hinglish", "Ye order nahi kiya maine", "Wapas le jao bhai", "Haan wapas karo"],
    ["hi", "मैंने ऑर्डर नहीं किया था", "इसे रद्द कर दो, मेरा नहीं है", "हाँ वापस भेजिए"],
    ["hi", "ये ऑर्डर नहीं किया मैंने", "कृपया रद्द कीजिए", "हाँ लौटाइए"],
    ["ta", "இந்தப் பொருளை நான் ஆர்டர் செய்யவில்லை", "கடைக்கே திருப்பி அனுப்புங்க", "ஆம் அனுப்புங்கள்"],
    ["kn", "ನಾನು ಇದನ್ನು ಆರ್ಡರ್ ಮಾಡಿಲ್ಲ", "ದಯವಿಟ್ಟು ವಾಪಸ್ ಕಳುಹಿಸಿ", "ಹೌದು ವಾಪಸ್ ಕಳುಹಿಸಿ"],
  ] as const)("%s not ordered, one clarification, insistence, then consent", async (lang, denial, insist, yes) => {
    const c = chat("CUSTOMER_NOT_REACHABLE", lang);
    const first = await c.turn(denial);
    expect(first.state).toMatchObject({ phase: "clarify_refusal", refusalClarified: true });
    expect(first.reply).toContain(base.awb);
    await c.readBack(insist, rto);
    await c.yes(yes);
  });

  it("allows a re-attempt after a refusal at the door", async () => {
    const c = chat("CUSTOMER_REFUSED");
    await c.readBack("I changed my mind, please try tomorrow morning", slot(tue, "morning"));
    await c.yes("Yes I want it now");
  });

  it("withdraws a pending RTO and asks again before scheduling", async () => {
    const c = chat("CUSTOMER_REFUSED");
    await c.readBack("I really don't want this parcel", rto);
    expect((await c.turn("No, wait a minute")).state.pending).toBeUndefined();
    await c.readBack("Actually I'll take it tomorrow evening", slot(tue, "evening"));
    await c.yes("Yes go ahead");
  });

  it("understands negated cancellation in a change of mind", async () => {
    const c = chat("CUSTOMER_REFUSED");
    await c.readBack("Send it back please", rto);
    await c.readBack("Don't cancel, bring it tomorrow evening instead", slot(tue, "evening"));
    await c.yes("Yes please deliver it");
  });
});

const declines: Record<Lang, RegExp> = {
  en: /not able|can(?:not|'t)/i, hinglish: /nahi/i, hi: /नहीं/,
  ta: /முடியாது/, kn: /ಸಾಧ್ಯವಿಲ್ಲ/,
};

describe("interruptions and language changes", () => {
  it.each([
    ["en", "STOP messaging me now"],
    ["en", "STOP 🛑"],
    ["en", "Please stop contacting me"],
    ["en", "Please stop."],
    ["hinglish", "Ab mujhe message mat bhejo please"],
    ["hi", "मेरे मोबाइल पर संदेश बंद कर दीजिए"],
    ["ta", "செய்தி அனுப்புவதை நிறுத்துங்கள்"],
    ["kn", "ದಯವಿಟ್ಟು ಮೆಸೇಜ್ ನಿಲ್ಲಿಸಿ"],
  ] as const)("%s opt-out during confirmation, acknowledge once — %s", async (lang, stop) => {
    const c = chat("COD_NOT_READY");
    await c.readBack("Can you send a payment link?", prepaid);
    expect((await c.stop(stop)).state.lang).toBe(lang);
    await c.turn("STOP sending me messages");
    await c.turn("Yes, send the link now");
    await c.turn("Actually come on Tuesday at noon");
    expect(c.inputs).toHaveLength(1);
  });

  it("opt-out during address collection prevents PIN checks and further replies", async () => {
    const c = chat("ADDRESS_ISSUE");
    await c.turn("Flat 107, Sunrise Enclave");
    await c.stop("Please unsubscribe me from this");
    await c.turn("Near the post office, pin 560071");
    await c.turn("Unsubscribe me again");
    expect(c.checked).toEqual([]);
  });

  it("a request to wait while looking up an address is not an opt-out", async () => {
    const c = chat("ADDRESS_ISSUE", "hi");
    await c.turn("एक मिनट रुको, मैं पता देख रहा हूँ");
    await c.readBack("मकान 52, राम मार्ग, बैंक के पास, 560071", address("मकान 52, राम मार्ग", "बैंक"));
    await c.yes("हाँ ठीक है");
  });

  it("a request to park at the gate is not an opt-out", async () => {
    const c = chat("FUTURE_DELIVERY_REQUESTED", "ta");
    await c.readBack("நாளை காலை வாசலில் வண்டியை நிறுத்துங்கள்", slot(tue, "morning"));
    await c.yes("ஆம் அப்படியே செய்யுங்கள்");
  });

  it.each([
    ["en", "You useless idiots can't get anything right", /sorry/i],
    ["hi", "तुम लोग एकदम बेकार हो", /क्षमा/],
    ["kn", "ನೀವು ಮೂರ್ಖರು", /ಕ್ಷಮೆ/],
  ] as const)("%s abuse cancels the pending request and closes politely", async (lang, text, polite) => {
    const c = chat();
    await c.readBack("Tuesday afternoon suits me", slot(tue, "afternoon"));
    const closed = await c.turn(text);
    expect(closed.state).toMatchObject({ lang, phase: "closed", outcome: "close_politely" });
    expect(closed.reply).toMatch(polite);
    expect((await c.turn("Yes, book it then")).replies).toEqual([]);
  });

  it.each([
    ["en", "OK but can you refund the delivery charges?"],
    ["en", "Only if you give me free delivery this time"],
    ["hinglish", "Thoda discount milega toh kal le lunga"],
    ["hi", "अगर आप छूट देंगे तो ही लूँगा"],
    ["ta", "எனக்கு தள்ளுபடி தர முடியுமா?"],
    ["kn", "ಸ್ವಲ್ಪ ರಿಯಾಯಿತಿ ಕೊಟ್ಟರೆ ಮಾತ್ರ ತೆಗೆದುಕೊಳ್ಳುತ್ತೇನೆ"],
  ] as const)("%s declines bargaining and returns to delivery — %s", async (lang, text) => {
    const c = chat();
    await c.readBack("Tomorrow at 9:30 AM is convenient", slot(tue, "morning"));
    const answer = await c.turn(text);
    expect(answer.state.lang).toBe(lang);
    expect(answer.reply).toMatch(declines[lang]);
    expect(answer.reply).toMatch(/delivery|डिलीवरी|டெலிவரி|ಡೆಲಿವರಿ/i);
    expect(answer.reply).not.toMatch(/\bre-?attempt\b/i);
    await c.readBack("Let's do Thursday at 10 am please", slot(thu, "morning"));
    await c.yes("OK go ahead");
  });

  it("steers back from sports, then accepts a date and time", async () => {
    const c = chat();
    const aside = await c.turn("Who's playing in the IPL tomorrow?");
    expect(aside.reply).toMatch(/delivery/i);
    expect(aside.state.pending).toBeUndefined();
    await c.readBack("Come on Thursday after 6pm", slot(thu, "evening"));
    await c.yes("Sounds fine");
  });

  it("follows Hindi, Tamil and Kannada across a split booking", async () => {
    const c = chat();
    const day = await c.turn("कल आना ठीक रहेगा");
    expect(day.state.lang).toBe("hi");
    expect(day.reply).toMatch(scripts.hi);
    await c.readBack("காலை நேரத்தில் வரவும்", slot(tue, "morning"), "ta");
    const done = await c.yes("ಹೌದು, ಹಾಗೇ ಇರಲಿ");
    expect(done.state.lang).toBe("kn");
    expect(done.reply).toMatch(scripts.kn);
  });

  it("switches from Tamil to natural English even without a slot keyword", async () => {
    const c = chat("CUSTOMER_NOT_REACHABLE", "ta");
    const result = await c.turn("Could you tell me what happened?");
    expect(result.state.lang, result.reply).toBe("en");
    expect(result.reply).toMatch(scripts.en);
    await c.readBack("Kal subah 9 baje bhejna", slot(tue, "morning"), "hinglish");
    await c.yes("Haan zaroor");
  });

  it.each([
    ["🤷🏽‍♀️", ""],
    ["", "😶"],
    ["🫤", "   "],
  ])("re-asks once for %j then hands off after %j", async (first, second) => {
    const c = chat();
    const again = await c.turn(first);
    expect(again.state).toMatchObject({ phase: "collect_slot", unclearCount: 1 });
    expect(again.reply).toMatch(/delivery/i);
    const done = await c.turn(second);
    expect(done.state).toMatchObject({ phase: "handed_off", outcome: "handoff" });
    expect(done.reply).toMatch(/support/i);
  });
});

describe("what the extractor actually receives", () => {
  it("masks known name, mobile, email and flat but preserves the six-digit PIN", async () => {
    const c = chat("ADDRESS_ISSUE");
    await c.turn("KAVYA here. Flat 902B, Church Street, pin 560071. Call +91 98765 43210 or email kv+orders@example.org");
    expect(c.inputs).toHaveLength(1);
    const sent = c.inputs[0];
    expect(sent).not.toMatch(/kavya|98765|43210|kv\+orders|example\.org|902B/i);
    expect(sent).toContain(pin);
    expect(sent).toContain("Church Street");
  });

  it.each([
    ["mobile with trunk prefix", "My alternate phone is 09876543210", /98765|43210/],
    ["parenthesized area code", "Call the office on (080) 2345 6789", /2345|6789/],
    ["grouped landline", "Phone at reception: 080-26-560071", /080-26|560071/],
    ["email", "Write to kavya.r-32+home@example.co.in please", /r-32|home@|example\.co/i],
    ["known name within a full name", "My name is Kavya Raman, I missed your call", /kavya|raman/i],
    ["introduced recipient", "My name is Nisha Menon, I am receiving this for Kavya", /nisha|menon|kavya/i],
    ["shorthand flat", "It's B-307 on the second floor", /307/],
    ["Hindi house", "मकान नंबर 372, सुभाष मार्ग", /372/],
    ["Tamil house", "வீட்டு எண் 423, காந்தி தெரு", /423/],
    ["Kannada house", "ಮನೆ ಸಂಖ್ಯೆ 851, ಗಾಂಧಿ ರಸ್ತೆ", /851/],
  ] as const)("redacts %s before extraction", async (_, text, sensitive) => {
    const c = chat("ADDRESS_ISSUE");
    await c.turn(text);
    expect(c.inputs).toHaveLength(1);
    expect(c.inputs[0]).not.toMatch(sensitive);
  });
});

// Exercise both tones, every language and all branches of the template catalog.
const reasons: ReasonCode[] = [
  "CUSTOMER_NOT_REACHABLE", "FUTURE_DELIVERY_REQUESTED", "ADDRESS_ISSUE", "COD_NOT_READY", "CUSTOMER_REFUSED",
];
const phases: Phase[] = [
  "opening", "collect_slot", "collect_address", "offer_prepaid", "clarify_refusal",
  "confirm_slot", "confirm_address", "confirm_prepaid", "confirm_rto", "closed", "handed_off",
];
const benefits = /refund|discount|cashback|free delivery|रिफंड|रिफ़ंड|छूट|मुफ़?्त|पैसे वापस|பணம் திருப்பி|தள்ளுபடி|இலவச|ಮರುಪಾವತಿ|ರಿಯಾಯಿತಿ|ಉಚಿತ/i;

it.each(["en", "hinglish", "hi", "ta", "kn"] as const)(
  "%s templates use the requested script, interpolate fields and make no financial promises",
  lang => {
    const dates = [fri, sat, nextMon];
    const addr = address("House 17", "Metro Park");
    const t = templates;
    const messages: string[] = [];
    for (const tone of ["friendly", "formal"] as const) {
      for (const reasonCode of reasons) {
        const ndr = { ...base, preferredLanguage: lang, reasonCode };
        const { state, replies } = openingMessage(ndr, {
          brand: ndr.brand, tone, languages: [lang], allowedActions: [],
        });
        const reminder = reminderMessage(state, ndr);
        expect(state.reminderSent).toBe(false);
        for (const text of [replies[0], reminder]) {
          expect(text).toContain(base.awb);
          expect(text).toContain(base.brand);
          messages.push(text);
        }
        expect(replies[0]).toContain(base.firstName);
      }
      for (const time of ["morning", "afternoon", "evening"] as const) {
        const label = times[lang][time];
        expect(t.slotLabel(lang, time)).toBe(label);
        for (const text of [t.confirmReattemptText(lang, sat, time, tone), t.reattemptDoneText(lang, sat, time, tone)]) {
          expect(text).toContain(label);
          expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
          expect(text).toContain(t.formatCustomerDate(sat, lang));
          messages.push(text);
        }
        messages.push(t.askDayOnlyText(lang, time, dates, tone));
      }
      for (const phase of phases) {
        messages.push(t.unclearReaskText(lang, phase, tone), t.redirectOffTopicText(lang, phase, tone));
      }
      for (const why of ["sunday", "past", "too_far", "invalid_format"] as const) {
        messages.push(t.invalidDateText(lang, why, dates, tone));
      }
      for (const text of [t.confirmAddressText(lang, addr, tone), t.addressDoneText(lang, addr, tone)]) {
        for (const field of [addr.line1, addr.landmark, addr.city, addr.pincode]) expect(text).toContain(field);
        messages.push(text);
      }
      const refusal = t.noPromiseText(lang, tone);
      const [first, ...rest] = refusal.split(/[.।]/);
      expect(first).toMatch(benefits);
      expect(first).toMatch(declines[lang]);
      expect(rest.join(" ")).not.toMatch(benefits);
      messages.push(
        t.askSlotText(lang, dates, tone), t.askSlotOnlyText(lang, sat, tone),
        t.askAddressMissingText(lang, ["line1", "landmark", "pincode"], tone),
        t.pincodeNotServedText(lang, "56007", true, tone), t.pincodeNotServedText(lang, unserved, false, tone),
        t.confirmPrepaidText(lang, base.codAmount, tone), t.prepaidDoneText(lang, tone),
        t.clarifyRefusalText(lang, base, tone), t.confirmRtoText(lang, base.awb, base.brand, tone),
        t.rtoDoneText(lang, tone), t.optOutConfirmText(lang, tone), t.politeCloseAbuseText(lang, tone),
        t.handoffText(lang, tone), writeFailedMessage(lang),
      );
      checkScriptAndFields(refusal, lang, addr);
    }
    for (const text of messages) {
      expect(text).not.toMatch(benefits);
      checkScriptAndFields(text, lang, addr);
    }
  },
);

function checkScriptAndFields(text: string, lang: Lang, addr: ReturnType<typeof address>) {
  expect(text).not.toMatch(/[{}]|\[(HOUSE|NAME|PHONE|EMAIL)\]|\b(undefined|null|NaN)\b/);
  // Exempt external data and the three operational abbreviations from the
  // script check. Review the wording of these abbreviations separately.
  let copy = text.replace(/\b(?:COD|TMS|RTO)\b/g, "");
  for (const value of [base.awb, base.brand, base.firstName!, addr.city, addr.line1, addr.landmark]) {
    copy = copy.replaceAll(value, "");
  }
  expect(copy, text).toMatch(scripts[lang]);
  const letters = copy.replace(/[^\p{L}]/gu, "");
  expect(letters.replace(new RegExp(scripts[lang].source, "giu"), ""), text).toBe("");
}

// The agent formats reminders. Verify the one-send rule where that text is
// actually queued, using the real formatter and an isolated in-memory database.
it("records one Kannada reminder across simultaneous and subsequent ticks", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { setDbForTests } = await import("@/lib/db");
  const schema = await import("@/lib/db/schema");
  const { sendReminderIfDue } = await import("@/lib/orchestrator");
  const { ndrSchema } = await import("@/lib/tms/types");
  const fixture = JSON.parse(readFileSync("tests/fixtures/tms/ndr_by_awb.json", "utf8"));
  const ndr = ndrSchema.parse(fixture.body.data[0]);
  ndr.customer.preferred_language = "kn";
  const context: NdrContext = {
    ...base, preferredLanguage: "kn", reasonCode: ndr.reason_code, awb: ndr.awb,
    ndrId: ndr.ndr_id, brand: ndr.brand,
  };
  const { state } = openingMessage(context);
  const firstContactAt = new Date("2026-12-28T03:00:00Z");
  const pg = new PGlite();
  try {
    vi.stubEnv("REMINDER_AFTER_MINUTES", "2");
    for (const file of readdirSync("drizzle").filter(name => name.endsWith(".sql")).sort()) {
      await pg.exec(readFileSync(join("drizzle", file), "utf8"));
    }
    const db = drizzle(pg, { schema });
    setDbForTests(db);
    await db.insert(schema.conversations).values({
      id: "unanswered", token: "offline", channel: "web", tmsKeyEnc: "unused",
      awb: ndr.awb, ndrId: ndr.ndr_id, brand: ndr.brand, reasonCode: ndr.reason_code,
      lang: state.lang, agentState: state, ndr, firstContactAt,
    });
    const tick = (minutes: number) => sendReminderIfDue("unanswered", new Date(+firstContactAt + minutes * 60_000));
    expect(await tick(1)).toBe(false);
    expect((await Promise.all([tick(2), tick(2)])).sort()).toEqual([false, true]);
    expect(await tick(10)).toBe(false);
    const messages = await db.select().from(schema.messages);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ role: "agent", text: reminderMessage(state, context) });
    expect(messages[0].text).toMatch(scripts.kn);
    const [row] = await db.select().from(schema.conversations);
    expect(row.agentState.reminderSent).toBe(true);
  } finally {
    setDbForTests(undefined);
    vi.unstubAllEnvs();
    await pg.close();
  }
});

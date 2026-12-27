import { describe, expect, it, vi } from "vitest";
import { extractKeywords } from "@/lib/agent/keywords";
import { agentStep, openingMessage } from "@/lib/agent/machine";
import type { AgentDeps, Extraction, Lang, NdrContext } from "@/lib/agent/types";

const cases = [
  {
    lang: "en", line: "1st main", marker: "near Udupi grand", landmark: "Udupi grand",
    yes: "Yes", callback: "please call me back", options: [/don.t deliver/, /different address/, /call you back/],
    keep: ["same address", "send it to the old address", "my original address is correct", "use my previous address instead"], day: /which day/i,
  },
  {
    lang: "hinglish", line: "1st main", marker: "Udupi grand ke paas", landmark: "Udupi grand",
    yes: "haan", callback: "mujhe call karo", options: [/delivery nahi/, /aur address/, /call back/],
    keep: ["purane address pe hi bhej do", "pehle wala address sahi hai", "wahi pata hai"], day: /kaunsa din/i,
  },
  {
    lang: "hi", line: "पहली मेन", marker: "उडुपी ग्रैंड के पास", landmark: "उडुपी ग्रैंड",
    yes: "हाँ", callback: "मुझे फोन कर दीजिए", options: [/डिलीवरी नहीं/, /दूसरा पता/, /टीम से कॉल/],
    keep: ["पुराने पते पर ही भेज दो", "पहले वाला पता सही है", "वही पता है"], day: /कौन-सा दिन/,
  },
  {
    lang: "ta", line: "1வது மெயின்", marker: "உடுப்பி கிராண்ட் அருகில்", landmark: "உடுப்பி கிராண்ட்",
    yes: "ஆம்", callback: "என்னை அழைக்கவும்", options: [/டெலிவரி இல்லை/, /வேறு முகவரி/, /அழைக்க/],
    keep: ["பழைய முகவரிக்கே அனுப்புங்க", "அதே முகவரி", "முந்தைய முகவரி சரிதான்"], day: /எந்த நாள்/,
  },
  {
    lang: "kn", line: "1ನೇ ಮೇನ್", marker: "ಉಡುಪಿ ಗ್ರ್ಯಾಂಡ್ ಹತ್ತಿರ", landmark: "ಉಡುಪಿ ಗ್ರ್ಯಾಂಡ್",
    yes: "ಹೌದು", callback: "ನನಗೆ ಕರೆ ಮಾಡಿ", options: [/ಡೆಲಿವರಿ ಇಲ್ಲ/, /ಬೇರೆ ವಿಳಾಸ/, /ಕರೆ/],
    keep: ["ಹಳೆಯ ವಿಳಾಸಕ್ಕೆ ಕಳುಹಿಸಿ", "ಅದೇ ವಿಳಾಸ", "ಹಿಂದಿನ ವಿಳಾಸ ಸರಿಯಾಗಿದೆ"], day: /ಯಾವ ದಿನ/,
  },
] as const;

function chat(lang: Lang, model: boolean) {
  const ndr: NdrContext = {
    awb: "AB1234", ndrId: "A1", reasonCode: "ADDRESS_ISSUE", preferredLanguage: lang,
    brand: "Store", attemptNo: 1, city: "Hyderabad", codAmount: 500,
  };
  let { state } = openingMessage(ndr);
  const checkPincode = vi.fn<AgentDeps["checkPincode"]>(async pin => ({ serviceable: pin === "500021" }));
  async function turn(text: string, fields: Partial<Extraction> = {}) {
    const result = await agentStep(state, ndr, text, {
      now: () => new Date("2026-12-27T06:30:00Z"),
      checkPincode,
      extract: async (masked, ctx) => model
        ? { language: lang, intent: "confirm_yes", ...fields } : extractKeywords(masked, ctx),
    });
    // Each turn can run in a new process with just the saved state.
    state = JSON.parse(JSON.stringify(result.state));
    return result;
  }
  return { turn, checkPincode };
}

for (const model of [false, true]) {
  for (const { lang, line, marker, landmark, yes, callback, options, keep, day } of cases) {
    describe(`${lang} address recovery with ${model ? "model" : "keywords"}`, () => {
      const full = `${line}, ${marker}, 500001`;
      const expected = { type: "address", line1: "Flat 17 " + line, landmark, city: "Hyderabad", pincode: "500021" };

      async function supplyHouse(c: ReturnType<typeof chat>, text: string, fields?: Partial<Extraction>) {
        const incomplete = await c.turn(text, fields);
        expect(incomplete.state.collected).toMatchObject({ line1: line, landmark, pincode: "500021" });
        expect(incomplete.state.phase).toBe("collect_address");
        expect(incomplete.state.pending).toBeUndefined();
        expect(incomplete.actions).toEqual([]);
        return c.turn("Flat 17");
      }

      it("offers two choices once, hands off on the third failure and then stays silent", async () => {
        const c = chat(lang, model);
        for (let i = 1; i <= 5; i++) {
          const result = await c.turn("500001");
          expect(result.actions).toEqual([]);
          expect(result.state.pending).toBeUndefined();
          expect(result.state.phase).toBe(i < 3 ? "collect_address" : "handed_off");
          if (i === 1) expect(result.replies[0]).toContain("500001");
          if (i === 2) {
            expect(result.replies).toHaveLength(1);
            for (const phrase of options) expect(result.replies[0]).toMatch(phrase);
          }
          if (i === 3) {
            expect(result.replies).toHaveLength(1);
            expect(result.state.outcome).toBe("handoff");
          }
          if (i > 3) expect(result.replies).toEqual([]);
        }
        expect(c.checkPincode).toHaveBeenCalledTimes(3);
      });

      it("offers a real callback after mixed failures", async () => {
        const c = chat(lang, model);
        expect((await c.turn("50001")).actions).toEqual([]);
        const second = await c.turn("500001");
        expect(second.replies[0]).toMatch(options[2]);
        expect(second.actions).toEqual([]);
        const call = await c.turn(callback);
        expect(call.actions).toEqual([]);
        expect(call.state.outcome).toBe("handoff");
        expect(c.checkPincode.mock.calls).toEqual([["500001"]]);
      });

      it("retains both fields on rejection and only writes the corrected address after a separate yes", async () => {
        const c = chat(lang, model);
        const rejected = await c.turn(full, { intent: "provide_address", landmark: marker });
        expect(rejected.actions).toEqual([]);
        expect(rejected.state.collected).toEqual({ line1: line, landmark });
        const read = await supplyHouse(c, "500021", { pincode: "500001", line1: "500021" });
        expect(read.actions).toEqual([]);
        expect(read.state.phase).toBe("confirm_address");
        expect(read.state.pending).toEqual(expected);
        for (const field of [line, landmark, "500021"]) expect(read.replies[0]).toContain(field);
        expect((await c.turn(yes, { intent: "confirm_no" })).actions).toEqual([expected]);
        expect((await c.turn(yes)).actions).toEqual([]);
        expect(c.checkPincode.mock.calls).toEqual([["500001"], ["500021"]]);
      });

      it("retains fields over separate turns, two failures and a correction", async () => {
        const c = chat(lang, model);
        for (const text of [line, "500001", marker, "50001"]) {
          const result = await c.turn(text);
          expect(result.actions).toEqual([]);
          expect(result.state.phase).toBe("collect_address");
        }
        const read = await supplyHouse(c, "500021");
        expect(read.actions).toEqual([]);
        expect(read.state.pending).toEqual(expected);
        expect((await c.turn("500001")).replies[0]).toContain("500001");
        expect((await c.turn("500001")).replies[0]).toMatch(options[2]);
      });

      it.each(keep)("goes straight to scheduling for %s", async text => {
        const c = chat(lang, model);
        const result = await c.turn(text, { intent: "provide_address", line1: text });
        expect(result.state.phase).toBe("collect_slot");
        expect(result.state.pending).toBeUndefined();
        expect(result.actions).toEqual([]);
        expect(result.replies[0]).toMatch(day);
        expect(c.checkPincode).not.toHaveBeenCalled();
      });

      it("drops a pending edit when the customer opts to use the original address", async () => {
        const c = chat(lang, model);
        const read = await supplyHouse(c, `${line}, ${marker}, 500021`);
        expect(read.actions).toEqual([]);
        expect(read.state.pending).toEqual(expected);
        const keepOld = await c.turn(keep[0]);
        expect(keepOld.actions).toEqual([]);
        expect(keepOld.state.phase).toBe("collect_slot");
        expect(keepOld.state.collected).toEqual({});
        expect(keepOld.state.pending).toBeUndefined();
        expect((await c.turn(yes)).actions).toEqual([]);
      });
    });
  }
}

describe("street and landmark boundaries", () => {
  it.each([
    "1st main", "2nd cross", "4th block", "sector 5", "gali no 3", "plot 12", "H.No 5-9-22",
    "door no 8", "ward 7", "ward no 7", "ward 7 Lake Road", "1st Main 2nd Cross",
    "१ली मेन", "2रा क्रॉस", "4था ब्लॉक", "सेक्टर ५", "गली नं ३", "प्लॉट १२", "मकान नं ५-९-२२", "वॉर्ड ७",
    "முதல் மெயின்", "2வது குறுக்குத் தெரு", "4வது பிளாக்", "செக்டர் 5", "கதவு எண் ௫", "வார்டு 7",
    "೧ನೇ ಮೇನ್", "2ನೇ ಕ್ರಾಸ್", "4ನೇ ಬ್ಲಾಕ್", "ಸೆಕ್ಟರ್ 5", "ಪ್ಲಾಟ್ 12", "ಮನೆ ನಂ 5-9-22", "ವಾರ್ಡ್ 7",
  ])("keeps the complete line before a postposition without commas — %s", async line => {
    const c = chat("hinglish", false);
    const result = await c.turn(`${line} Udupi grand ke paas 500021`);
    expect(result.state.collected).toMatchObject({ line1: line, landmark: "Udupi grand", pincode: "500021" });
    const complete = /^(plot|H\.No|door|प्लॉट|मकान|கதவு|ಪ್ಲಾಟ್|ಮನೆ)/u.test(line);
    expect(result.state.phase).toBe(complete ? "confirm_address" : "collect_address");
    const read = complete ? result : await c.turn("17");
    expect(read.actions).toEqual([]);
    expect(read.state.pending).toMatchObject({ line1: complete ? line : "17 " + line, landmark: "Udupi grand", pincode: "500021" });
  });

  it("keeps an independently supplied landmark intact after a rejected PIN", async () => {
    const c = chat("hinglish", false);
    await c.turn("2nd Cross, 500001");
    const marker = await c.turn("Lake View Hotel ke paas");
    expect(marker.state.collected).toEqual({ line1: "2nd Cross", landmark: "Lake View Hotel" });
    expect((await c.turn("500021")).state.pending).toBeUndefined();
    const read = await c.turn("17");
    expect(read.state.pending).toMatchObject({ line1: "17 2nd Cross", landmark: "Lake View Hotel", pincode: "500021" });
    expect(read.actions).toEqual([]);
  });

  it("does not substitute a model-selected sector number for the PIN", async () => {
    const c = chat("en", true);
    const read = await c.turn("sector 5, near Museum, 500021", { intent: "provide_address", pincode: "5" });
    expect(read.state.collected).toEqual({ line1: "sector 5", landmark: "Museum", pincode: "500021" });
    expect(read.state.pending).toBeUndefined();
    expect((await c.turn("17")).state.pending).toMatchObject({ line1: "17 sector 5", landmark: "Museum", pincode: "500021" });
    expect(read.actions).toEqual([]);
    expect(c.checkPincode.mock.calls).toEqual([["500021"]]);
  });

  it("keeps words like Park in the landmark after a complete street", async () => {
    const c = chat("hinglish", false);
    const read = await c.turn("2nd Cross, Park View Hotel ke paas, 500021");
    expect(read.state.collected).toMatchObject({ line1: "2nd Cross", landmark: "Park View Hotel" });
    expect(read.state.pending).toBeUndefined();
    expect((await c.turn("17")).state.pending).toMatchObject({ line1: "17 2nd Cross", landmark: "Park View Hotel" });
  });

  it.each(["main aapko batata hu", "main abhi yahan hoon"])("does not mistake a pronoun for Main — %s", async text => {
    expect((await chat("hinglish", false).turn(text)).state.collected.line1).toBeUndefined();
  });
});

describe("PIN retry accounting", () => {
  it("does not count missing responses or forget genuine failures during an outage", async () => {
    const c = chat("en", true);
    const unavailable = vi.fn<AgentDeps["checkPincode"]>();
    c.checkPincode.mockImplementationOnce(unavailable);
    const outage = await c.turn("1st Main, near Mall, 500021");
    expect(outage.state.collected).toEqual({ line1: "1st Main", landmark: "Mall" });
    expect(outage.actions).toEqual([]);
    expect(outage.replies[0]).toMatch(/check/i);
    expect((await c.turn("500001")).replies[0]).toContain("500001");
    c.checkPincode.mockImplementationOnce(unavailable);
    expect((await c.turn("500021")).replies[0]).toMatch(/check/i);
    expect((await c.turn("500001")).replies[0]).toMatch(/call you back/i);
    expect((await c.turn("500021")).state.pending).toBeUndefined();
    const read = await c.turn("17");
    expect(read.actions).toEqual([]);
    expect(read.state.pending).toMatchObject({ line1: "17 1st Main", landmark: "Mall", pincode: "500021" });
  });

  it("counts malformed attempts locally and never submits them to the TMS", async () => {
    const c = chat("en", false);
    expect((await c.turn("50001")).replies[0]).toMatch(/6-digit/);
    expect((await c.turn("pin 123")).replies[0]).toMatch(/call you back/i);
    const third = await c.turn("5000010");
    expect(third.state.phase).toBe("handed_off");
    expect(third.actions).toEqual([]);
    expect(c.checkPincode).not.toHaveBeenCalled();
  });

  it.each(["500 021", "500-021"])("checks a spaced PIN as six digits — %s", async text => {
    const c = chat("en", false);
    await c.turn("1st main, near Library, 500001");
    const read = await c.turn(text);
    expect(read.state.collected).toEqual({ line1: "1st main", landmark: "Library", pincode: "500021" });
    expect(read.state.pending).toBeUndefined();
    expect(c.checkPincode.mock.calls).toEqual([["500001"], ["500021"]]);
    expect((await c.turn("17")).state.pending).toMatchObject({ line1: "17 1st main", landmark: "Library", pincode: "500021" });
  });

  it.each(["500O01", "pin 5000O1"])("keeps a malformed PIN out of the street — %s", async text => {
    const c = chat("en", false);
    await c.turn("1st main, near Library, 500001");
    const result = await c.turn(text);
    expect(result.state.collected).toEqual({ line1: "1st main", landmark: "Library" });
    expect(result.replies[0]).toMatch(/call you back/i);
    expect(result.actions).toEqual([]);
    expect(c.checkPincode).toHaveBeenCalledTimes(1);
  });

  it("recognizes a Hindi locality after the callback offer", async () => {
    const c = chat("hi", false);
    await c.turn("500001");
    await c.turn("500001");
    const response = await c.turn("शांति कॉलोनी");
    expect(response.state.phase).toBe("collect_address");
    expect(response.state.collected).toEqual({ line1: "शांति कॉलोनी" });
  });

  it("can start a different address after the second rejection", async () => {
    const c = chat("en", false);
    await c.turn("4th block, near Station, 500001");
    await c.turn("500001");
    const next = await c.turn("a different address please");
    expect(next.state.collected).toEqual({});
    expect(next.actions).toEqual([]);
    const read = await c.turn("Plot 12, near Hospital, 500021");
    expect(read.state.pending).toMatchObject({ line1: "Plot 12", landmark: "Hospital", pincode: "500021" });
    expect(read.actions).toEqual([]);
  });

  it.each(["the old address is wrong", "do not use the same address", "पुराने पते पर मत भेजो",
    "பழைய முகவரி வேண்டாம்", "ಹಳೆಯ ವಿಳಾಸ ಬೇಡ"])("does not assume the old address for %s", async text => {
    const result = await chat("en", true).turn(text);
    expect(result.state.phase).not.toBe("collect_slot");
    expect(result.actions).toEqual([]);
  });
});

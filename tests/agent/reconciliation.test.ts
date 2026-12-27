import { describe, expect, it, vi } from "vitest";
import { agentStep, openingMessage } from "@/lib/agent/machine";
import { extractKeywords } from "@/lib/agent/keywords";
import type { Extraction, Intent, Lang, NdrContext, ReasonCode, TmsAction } from "@/lib/agent/types";

function chat(language: Lang, reasonCode: ReasonCode) {
  const ndr: NdrContext = {
    reasonCode, preferredLanguage: language, city: "Chennai", awb: "TEST1", ndrId: "N1",
    attemptNo: 1, brand: "Test", codAmount: 500,
  };
  let { state } = openingMessage(ndr);
  const checkPincode = vi.fn(async (pin: string) => ({ serviceable: pin !== "600999" }));

  async function turn(text: string, intent?: Intent, fields: Partial<Extraction> = {}) {
    const result = await agentStep(state, ndr, text, {
      now: () => new Date("2026-12-27T10:00:00+05:30"),
      checkPincode,
      extract: async (masked, context) => intent ? { language, intent, ...fields } : extractKeywords(masked, context),
    });
    state = result.state;
    return result;
  }

  async function confirmOnce(text: string, intent?: Intent, fields?: Partial<Extraction>) {
    const pending = state.pending;
    expect(pending).toBeDefined();
    const confirmed = await turn(text, intent, fields);
    expect(confirmed.actions, text).toEqual([pending]);
    expect(confirmed.state.phase).toBe("closed");
    expect(confirmed.state.pending).toBeUndefined();
    expect((await turn(text, intent, fields)).actions).toEqual([]);
  }

  return { turn, confirmOnce, checkPincode };
}

const languages = [
  {
    lang: "en", yes: "yes", keep: "keep it for then", same: "Monday evening", different: "Tuesday morning",
    sendBack: "pls send it back its definitely not ours", refuse: "I don't want the parcel", prepaid: "switch to prepaid",
    line: "7 Rainbow Lane", intro: "My new address is", landmark: "Sun Bakery", position: "opposite Sun Bakery",
    unsafe: ["don't confirm yet", "yes but change the time", "yes?", "maybe yes", "yes if it is free",
      "don't return it", "yes don't send it back", "yes cancel and call me", "yes keep it on COD"],
  },
  {
    lang: "hinglish", yes: "ji haan", keep: "usi time par rakhna", same: "kal shaam", different: "parso subah",
    sendBack: "return karwa dijiye", refuse: "mujhe nahi chahiye", prepaid: "online kar do",
    line: "7 Gulab Gali", intro: "Naya pata hai", landmark: "Moti Bakery", position: "Moti Bakery ke paas",
    unsafe: ["abhi confirm mat karna", "haan lekin kal nahi", "haan?", "shayad haan", "haan agar free hai",
      "mat bhejna wapas", "haan return mat karna", "haan cancel aur call karo", "haan COD hi rakho"],
  },
  {
    lang: "hi", yes: "जी हाँ", keep: "उसी समय रखिए", same: "सोमवार शाम", different: "मंगलवार सुबह",
    sendBack: "वापस भेज दीजिए", refuse: "मुझे पार्सल नहीं चाहिए", prepaid: "ऑनलाइन कर दीजिए",
    line: "7 गुलाब नगर", intro: "मेरा नया पता है", landmark: "मोती बेकरी", position: "मोती बेकरी के सामने",
    unsafe: ["अभी पुष्टि मत करें", "हाँ लेकिन समय बदल दो", "हाँ?", "शायद हाँ", "हाँ अगर मुफ्त है",
      "वापस मत भेजना", "हाँ रद्द मत करो", "हाँ रद्द करो और कॉल करो", "हाँ नकद ही रखो"],
  },
  {
    lang: "ta", yes: "ஆம்", keep: "அதே நேரத்தில் வைத்திருங்கள்", same: "நாளை மாலை", different: "மறுநாள் காலை",
    sendBack: "திருப்பி அனுப்புங்கள்", refuse: "இந்த பார்சல் வேண்டாம்", prepaid: "ஆன்லைனில் பணம் செலுத்துகிறேன்",
    line: "பி 7 வானவில் இல்லம்", intro: "புது அட்ரஸ்", landmark: "மொட்டு பேக்கரி", position: "மொட்டு பேக்கரி எதிர்ல",
    unsafe: ["இன்னும் உறுதி செய்யாதீர்கள்", "ஆம் ஆனால் நேரம் மாற்றுங்கள்", "ஆமா?", "ஒருவேளை ஆம்",
      "ஆம் இலவசமாக இருந்தால்", "திருப்பி அனுப்பாதீர்கள்", "ஆம் ரத்து செய்ய வேண்டாம்",
      "ஆம் ரத்து செய்து கால் செய்யுங்கள்", "ஆம் பணமாகவே தருகிறேன்"],
  },
  {
    lang: "kn", yes: "ಹೌದು", keep: "ಅದೇ ಸಮಯಕ್ಕೆ ಇರಲಿ", same: "ನಾಳೆ ಸಂಜೆ", different: "ನಾಡಿದ್ದು ಬೆಳಿಗ್ಗೆ",
    sendBack: "ವಾಪಸ್ ಕಳುಹಿಸಿ", refuse: "ಈ ಪಾರ್ಸೆಲ್ ಬೇಡ", prepaid: "ಆನ್ಲೈನ್ ಪಾವತಿ ಮಾಡಿ",
    line: "7 ಶಾಂತಿ ರಸ್ತೆ", intro: "ಹೊಸ ವಿಳಾಸ", landmark: "ಮೋತಿ ಬೇಕರಿ", position: "ಮೋತಿ ಬೇಕರಿ ಹತ್ತಿರ",
    unsafe: ["ಇನ್ನೂ ದೃಢೀಕರಿಸಬೇಡಿ", "ಹೌದು ಆದರೆ ಸಮಯ ಬದಲಾಯಿಸಿ", "ಹೌದು?", "ಬಹುಶಃ ಹೌದು",
      "ಹೌದು ಉಚಿತವಾದರೆ", "ವಾಪಸ್ ಕಳುಹಿಸಬೇಡಿ", "ಹೌದು ರದ್ದು ಮಾಡಬೇಡಿ", "ಹೌದು ರದ್ದು ಮಾಡಿ ಕರೆ ಮಾಡಿ", "ಹೌದು ನಗದು ಮಾತ್ರ"],
  },
] as const;

const slot = { type: "reattempt", date: "2026-12-28", slot: "evening" } satisfies TmsAction;
const initial = {
  CUSTOMER_REFUSED: "Please cancel my order",
  FUTURE_DELIVERY_REQUESTED: "Monday evening",
  ADDRESS_ISSUE: "7 Main Road near Hospital 600040",
  COD_NOT_READY: "Pay online",
} as const;

describe.each(languages)("reconciling $lang confirmations with model answers", row => {
  const { lang, yes, line, landmark, position, intro } = row;
  const full = `${intro} ${line} ${position} 600040`;
  const address = { type: "address", line1: line, landmark, city: "Chennai", pincode: "600040" };

  it.each(["refuse", "not_ordered", "confirm_yes", "confirm_no"] as const)(
    "accepts an explicit return despite %s", async intent => {
      const c = chat(lang, "CUSTOMER_REFUSED");
      await c.turn(initial.CUSTOMER_REFUSED);
      await c.confirmOnce(`${yes} ${row.sendBack}`, intent);
    },
  );

  it("accepts a direct return instruction and a plain yes independently", async () => {
    for (const text of [row.sendBack, yes]) {
      const c = chat(lang, "CUSTOMER_REFUSED");
      await c.turn(initial.CUSTOMER_REFUSED);
      await c.confirmOnce(text, "refuse");
    }
  });

  it("accepts unambiguous rejection of the parcel without a separate yes", async () => {
    const c = chat(lang, "CUSTOMER_REFUSED");
    await c.turn(initial.CUSTOMER_REFUSED);
    await c.confirmOnce(row.refuse, "not_ordered");
  });

  it.each(["provide_slot", "confirm_no"] as const)("matches the day and slot despite %s", async intent => {
    const c = chat(lang, "FUTURE_DELIVERY_REQUESTED");
    expect((await c.turn(row.same)).state.pending).toEqual(slot);
    await c.confirmOnce(`${yes} ${row.same}`, intent, { dayOffset: 1, slot: "evening" });
  });

  it("accepts a leading yes with no new value even when the model says no", async () => {
    const c = chat(lang, "FUTURE_DELIVERY_REQUESTED");
    await c.turn(initial.FUTURE_DELIVERY_REQUESTED);
    await c.confirmOnce(`${yes} ${row.keep}`, "confirm_no");
  });

  it("reads a changed day and slot back before accepting a fresh yes", async () => {
    const c = chat(lang, "FUTURE_DELIVERY_REQUESTED");
    await c.turn(initial.FUTURE_DELIVERY_REQUESTED);
    const change = await c.turn(`${yes} ${row.different}`, "confirm_no");
    expect(change.actions).toEqual([]);
    expect(change.state.pending).toEqual({ type: "reattempt", date: "2026-12-29", slot: "morning" });
    await c.confirmOnce(yes, "confirm_no");
  });

  it("accepts the same payment switch with an affirmative", async () => {
    const c = chat(lang, "COD_NOT_READY");
    await c.turn(initial.COD_NOT_READY);
    await c.confirmOnce(`${yes} ${row.prepaid}`, "want_prepaid");
  });

  it.each(["provide_address", "unclear"] as const)("cleans and fills address fields after %s", async intent => {
    const c = chat(lang, "ADDRESS_ISSUE");
    const read = await c.turn(full, intent, { line1: `${intro} ${line}`, landmark: position, city: "ChennaiX" });
    expect(read.actions).toEqual([]);
    expect(read.state.pending).toEqual(address);
    expect(c.checkPincode.mock.calls).toEqual([["600040"]]);
    await c.confirmOnce(`${yes} ${full}`, "provide_address", { line1: `${intro} ${line}`, landmark: position });
    expect(c.checkPincode).toHaveBeenCalledTimes(1);
  });

  it("recovers missing street and landmark and rechecks an edited PIN", async () => {
    const c = chat(lang, "ADDRESS_ISSUE");
    expect((await c.turn(full, "provide_address")).state.pending).toEqual(address);
    const edit = await c.turn(`${yes} 600041`, "confirm_no");
    expect(edit.actions).toEqual([]);
    expect(edit.state.pending).toEqual({ ...address, pincode: "600041" });
    expect(c.checkPincode.mock.calls).toEqual([["600040"], ["600041"]]);
    await c.confirmOnce(yes, "confirm_no");
  });

  it("reads back a different street even if the model drops the edit", async () => {
    const c = chat(lang, "ADDRESS_ISSUE");
    await c.turn(full, "provide_address");
    const street = line.replace("7", "8");
    const change = await c.turn(`${intro} ${street}`, "confirm_no");
    expect(change.actions).toEqual([]);
    expect(change.state.pending).toEqual({ ...address, line1: street });
    await c.confirmOnce(yes, "confirm_no");
  });

  it.each(Object.keys(initial) as (keyof typeof initial)[])("blocks unsafe replies for %s", async reason => {
    for (const text of row.unsafe) {
      for (const intent of ["confirm_yes", "confirm_no", "refuse"] as const) {
        const c = chat(lang, reason);
        expect((await c.turn(initial[reason])).state.pending).toBeDefined();
        expect((await c.turn(text, intent)).actions, `${intent}: ${text}`).toEqual([]);
      }
    }
  });
});

it.each([
  ["en", "yes I don't want the order returned", "I no longer want to cancel"],
  ["hinglish", "haan return nahi chahiye", "abhi confirmation nahi chahiye"],
  ["hi", "हाँ वापस नहीं चाहिए", "अभी पुष्टि नहीं चाहिए"],
  ["ta", "ஆம் ரத்து வேண்டாம்", "இப்போது உறுதி செய்ய வேண்டாம்"],
  ["kn", "ಹೌದು ರದ್ದು ಬೇಡ", "ಈಗ ದೃಢೀಕರಿಸುವುದು ಬೇಡ"],
] as const)("does not mistake negating the return or confirmation for rejecting the parcel in %s", async (lang, ...texts) => {
  for (const text of texts) {
    const c = chat(lang, "CUSTOMER_REFUSED");
    await c.turn(initial.CUSTOMER_REFUSED);
    expect((await c.turn(text, "refuse")).actions, text).toEqual([]);
  }
});

it.each([
  ["en", "Yes, change from COD to prepaid"],
  ["hinglish", "haan COD se prepaid kar do"],
  ["hi", "हाँ COD से प्रीपेड में बदल दो"],
  ["ta", "ஆம் ஆன்லைனுக்கு மாற்றுங்கள்"],
  ["kn", "ಹೌದು ಪ್ರೀಪೇಯ್ಡ್ ಗೆ ಬದಲಾಯಿಸಿ"],
] as const)("accepts an explicit switch to the pending payment mode in %s", async (lang, text) => {
  const c = chat(lang, "COD_NOT_READY");
  await c.turn(initial.COD_NOT_READY);
  await c.confirmOnce(text, "want_prepaid");
});

it.each(["Main Road", "Main Street", "Cross Road"])("distinguishes a house number from an ordinal on %s", async street => {
  const c = chat("en", "ADDRESS_ISSUE");
  const incomplete = await c.turn("7th " + street + " near Hospital 600040");
  expect(incomplete.state.pending).toBeUndefined();
  expect(incomplete.state.collected.line1).toBe("7th " + street);
  const read = await c.turn("7 " + street + " near Hospital 600040");
  expect(read.state.pending).toMatchObject({ type: "address", line1: "7 " + street, landmark: "Hospital" });
  await c.confirmOnce("yes");
});

it("distinguishes a weekday in a matching landmark from a separate schedule request", async () => {
  const c = chat("en", "ADDRESS_ISSUE");
  await c.turn("7 Lake Road, near Sun Bakery, 600040");
  expect((await c.turn("yes Monday near Sun Bakery", "confirm_yes")).actions).toEqual([]);
  await c.confirmOnce("yes near Sun Bakery");
});

it("accepts a matching slot with the keyword extractor despite 'keep it'", async () => {
  const c = chat("en", "FUTURE_DELIVERY_REQUESTED");
  await c.turn("Monday evening");
  await c.confirmOnce("yes keep it for then");
});

it.each(["Please, yes", "Send the package back", "Return my parcel"])("accepts a clear return after a read-back for %s", async text => {
  const c = chat("en", "CUSTOMER_REFUSED");
  await c.turn(initial.CUSTOMER_REFUSED);
  await c.confirmOnce(text, "not_ordered");
});

it.each([
  "Yes, return it and send a replacement", "Yes, please try again", "Yes return it and take payment online",
  "I never said cancel", "Yes, not mine, don't return it", "हाँ मेरा ऑर्डर नहीं रद्द करना",
])("cannot consent to a return with a competing request or negation for %s", async text => {
  const c = chat("en", "CUSTOMER_REFUSED");
  await c.turn(initial.CUSTOMER_REFUSED);
  expect((await c.turn(text, "refuse")).actions).toEqual([]);
});

it("keeps a model-only time correction alongside the day repeated in the message", async () => {
  const c = chat("en", "FUTURE_DELIVERY_REQUESTED");
  await c.turn(initial.FUTURE_DELIVERY_REQUESTED);
  const edit = await c.turn("Yes Monday at dawn", "confirm_no", { slot: "morning" });
  expect(edit.actions).toEqual([]);
  expect(edit.state.pending).toEqual({ ...slot, slot: "morning" });
  await c.confirmOnce("yes", "confirm_yes");
});

it.each(["CUSTOMER_REFUSED", "COD_NOT_READY"] as const)("does not infer consent to %s from keeping", async reason => {
  for (const text of ["keep it", "keep it on COD", "yes, keep it on COD", "yes keep it"]) {
    const c = chat("en", reason);
    await c.turn(initial[reason]);
    expect((await c.turn(text, "confirm_yes")).actions).toEqual([]);
  }
});

it("cleans a Tamil address even with an unlabeled city and a corrupted model city", async () => {
  const c = chat("ta", "ADDRESS_ISSUE");
  const read = await c.turn("புது அட்ரஸ் பி 7 வானவில் இல்லம் மொட்டு பேக்கரி எதிர்ல சென்னை 600040", "provide_address", {
    line1: "புது அட்ரஸ் பி 7 வானவில் இல்லம்", landmark: "மொட்டு பேக்கரி எதிர்ல", city: "சென்னைx",
  });
  expect(read.state.pending).toEqual({
    type: "address", line1: "பி 7 வானவில் இல்லம்", landmark: "மொட்டு பேக்கரி", pincode: "600040", city: "Chennai",
  });
});

it("combines masked fields before restoring house numbers, retaining a city present in the message", async () => {
  const c = chat("en", "ADDRESS_ISSUE");
  const read = await c.turn("Flat 4 Mill Road, near Shop 52, city is Pune, 411001", "provide_address", {
    landmark: "near [HOUSE]", city: "Pune",
  });
  expect(read.state.pending).toEqual({
    type: "address", line1: "Flat 4 Mill Road", landmark: "Shop 52", pincode: "411001", city: "Pune",
  });
});

it.each([
  ["en", "My new address is", "Flat 17 Pearl Lane", "near Museum"],
  ["hinglish", "Naya pata hai", "Makan 17 Pearl Lane", "Museum ke paas"],
  ["hi", "नया पता", "मकान 17 गांधी नगर", "स्कूल के पास"],
  ["ta", "புதிய முகவரி", "வீடு 17 பாரதி தெரு", "பள்ளி அருகில்"],
  ["kn", "ಹೊಸ ವಿಳಾಸ", "ಮನೆ 17 ಶಾಂತಿ ರಸ್ತೆ", "ಶಾಲೆ ಹತ್ತಿರ"],
] as const)("retains a literal unit label in a %s model field", async (lang, intro, line, marker) => {
  const c = chat(lang, "ADDRESS_ISSUE");
  const line1 = `${intro} ${line}`;
  const result = await c.turn(`${line1}, ${marker}, 600040`, "provide_address", { line1 });
  expect(result.state.pending).toMatchObject({ line1: line, pincode: "600040" });
});

it("uses the corrected PIN and never resurrects a rejected PIN", async () => {
  const c = chat("en", "ADDRESS_ISSUE");
  const rejected = await c.turn("Flat 7 Rose Lane near School 600999", "provide_address", { landmark: "School" });
  expect(rejected.state.pending).toBeUndefined();
  expect(rejected.state.collected.pincode).toBeUndefined();
  const corrected = await c.turn("not 600999, use 600040", "provide_address");
  expect(corrected.actions).toEqual([]);
  expect(corrected.state.pending).toMatchObject({ pincode: "600040", line1: "Flat 7 Rose Lane", landmark: "School" });
  expect(c.checkPincode.mock.calls).toEqual([["600999"], ["600040"]]);
});

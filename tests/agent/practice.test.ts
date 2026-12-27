import { describe, expect, it, vi } from "vitest";
import { isExplicitStop } from "@/lib/agent/consent";
import { extractKeywords } from "@/lib/agent/keywords";
import { agentStep, openingMessage } from "@/lib/agent/machine";
import type { AgentDeps, Extraction, Lang, NdrContext, ReasonCode } from "@/lib/agent/types";

function chat(lang: Lang, reasonCode: ReasonCode = "CUSTOMER_NOT_REACHABLE") {
  const ndr: NdrContext = {
    awb: "TEST-3", ndrId: "N3", reasonCode, preferredLanguage: lang,
    brand: "Test", attemptNo: 1, city: "Delhi", codAmount: 450,
  };
  let { state } = openingMessage(ndr);
  const checkPincode = vi.fn(async (pin: string) => ({ serviceable: pin !== "110099" }));
  const extract = vi.fn<AgentDeps["extract"]>();
  async function turn(text: string, model?: Omit<Extraction, "language">) {
    extract.mockImplementation(async (masked, ctx) =>
      model ? { ...model, language: lang } : extractKeywords(masked, ctx));
    const result = await agentStep(state, ndr, text, {
      extract, checkPincode, now: () => new Date("2026-12-27T10:00:00+05:30"),
    });
    state = result.state;
    return result;
  }
  return { turn, extract, checkPincode };
}

describe("explicit contact preferences", () => {
  it.each([
    ["hi", "इस नंबर पे अब कोई मैसज मत भेजना ब्लॉक कर दूंगा"],
    ["hi", "मुझे व्हाट्सएप पे अपडेट नहीं चाहिए प्लीज अब मैसेज करना बंद कर दो"],
    ["hi", "फालतू के मैसेज भेजने बंद करो मुझे दुबारा टेक्स्ट मत करना"],
    ["hinglish", "bhai pareshan mat karo aur koi whatsapp msg mat krna mujhe"],
    ["hi", "इस फोन पर संदेश भेजना बंद कीजिये"],
    ["hi", "अब और अपडेट नहीं चाहिए"],
    ["hinglish", "please ab aur msgs bhejna band kar do"],
    ["hinglish", "whatsapp pe msg karna band kardo yaar"],
    ["hinglish", "bhai mesg bhejne band karo"],
    ["hinglish", "ab messag krna bnd krdo"],
    ["hinglish", "mujhe message karna band kijiye"],
    ["hinglish", "mesage band kar do please"],
    ["hinglish", "mssg karne bandh kar dijiye"],
    ["hinglish", "yaar mesej bhejna band kro"],
    ["hinglish", "ab msges band kijiye"],
    ["hinglish", "please whatsapp par massej karna bandh kardo"],
    ["hinglish", "please whatsapp pe msg krna band keejiye"],
    ["en", "I'm fed up with this. Don't send me any more notifications"],
    ["en", "Please quit texting this number"],
    ["en", "don't msg me again"],
    ["en", "do not send any further updates"],
    ["en", "No more of these messages, please"],
    ["en", "Don't send me another message"],
    ["hi", "कृपया मुझे फिर मैसेज नहीं भेजना"],
    ["ta", "இனி எனக்கு மெசேஜ் அனுப்பாதீங்க"],
    ["kn", "ಇನ್ನು ಸಂದೇಶಗಳನ್ನು ಕಳುಹಿಸಬೇಡಿ"],
  ] as const)("opts out exactly once before extraction in %s — %s", async (lang, text) => {
    const c = chat(lang);
    const done = await c.turn(text, { intent: "abuse" });
    expect(done.actions).toEqual([{ type: "opt_out" }]);
    expect(done.state).toMatchObject({ phase: "closed", optedOut: true });
    expect(done.replies).toHaveLength(1);
    for (const next of [text, "Hello", "YES"]) {
      expect(await c.turn(next)).toMatchObject({ replies: [], actions: [] });
    }
    expect(c.extract).not.toHaveBeenCalled();
  });

  it.each([
    "don't message, call me", "Don't text me, phone me instead", "don't send it today",
    "Please stop calling and just send a text", "Don't send a message today", "message mat karo call karna",
    "मैसेज मत करना कॉल कर देना", "आज पार्सल मत भेजना", "मुझे मैसेज आया था पार्सल वापस मत करना",
    "Don't stop sending updates", "Please call me, cancel mat karna", "Your messages say the shop is closed",
    "msg bhejna band mat karo", "message karna band kardo call kardo", "msg mat karna call krdo",
    "msg karna band kardo call karna", "message band mat karo", "aaj mesg band karo",
    "msg karna, parcel bhejna band kardo", "abhi shop band kardo", "mesage band karo phone me instead",
    "stop messages, just call", "मैसेज नहीं भेजा था", "कॉल मत करो मैसेज भेजना", "मैसेज बंद करो और फोन करना",
  ])("does not opt out for %s", async text => {
    expect(isExplicitStop(text)).toBe(false);
    const c = chat("en");
    const result = await c.turn(text, { intent: "stop" });
    expect(result.actions).toEqual([]);
    expect(result.state.optedOut).toBe(false);
    expect(c.extract).toHaveBeenCalledTimes(1);
  });
});

describe("mistaken intent labels", () => {
  it.each([
    "hey do u know what time the metro starts on monday morning",
    "When is the earliest train tomorrow afternoon?",
  ])("redirects a travel question without offering a slot — %s", async text => {
    for (const answer of [undefined, { intent: "provide_slot", weekday: "monday", slot: "morning" } as const]) {
      const c = chat("en");
      const res = await c.turn(text, answer);
      expect(res.state.phase).toBe("collect_slot");
      expect(res.state.pending).toBeUndefined();
      expect(res.state.slotDraft).toBeUndefined();
      expect(res.replies[0]).toMatch(/delivery/i);
      expect((await c.turn("Yes")).actions).toEqual([]);
    }
  });

  it("keeps a metro landmark and a delivery next to a bus stop on topic", async () => {
    const c = chat("en", "ADDRESS_ISSUE");
    expect((await c.turn("Flat 3 Rose Lane near Metro Station, 110019")).state.pending).toMatchObject({
      landmark: "Metro Station",
    });
    const slot = await chat("en").turn("Can you deliver by the bus stop on Monday morning?");
    expect(slot.state.phase).toBe("confirm_slot");
  });

  it.each([
    ["en", "I am fed up with your service"],
    ["hi", "तुम लोगों की घटिया सर्विस से तंग आ गया हूँ"],
    ["hinglish", "bhai tang aa gaya hu tumhari bakwaas se"],
    ["ta", "உங்க சர்வீஸ் ரொம்ப மோசம்"],
    ["kn", "ನಿಮ್ಮ ಸೇವೆ ಸಾಕಾಯಿತು"],
    ["hi", "तुम लोग एकदम निकम्मे हो"],
    ["en", "you useless idiots"],
  ] as const)("politely closes for abuse or frustration without a delivery request in %s", async (lang, text) => {
    for (const intent of ["unclear", "question", "refuse", "confirm_yes"] as const) {
      const c = chat(lang);
      await c.turn("Monday morning");
      const done = await c.turn(text, { intent });
      expect(done.actions).toEqual([]);
      expect(done.state).toMatchObject({ phase: "closed", outcome: "close_politely" });
      expect((await c.turn("yes")).actions).toEqual([]);
    }
  });

  it.each([
    ["en", "I am fed up, just deliver tomorrow morning"],
    ["hi", "तंग आ गया हूँ कल सुबह भेज दो"],
    ["hinglish", "bekar service hai, kal subah aa jana"],
  ] as const)("retains an actionable delivery request in a %s complaint", async (lang, text) => {
    const c = chat(lang);
    const read = await c.turn(text, { intent: "abuse" });
    expect(read.actions).toEqual([]);
    expect(read.state.pending).toMatchObject({ type: "reattempt", slot: "morning", date: "2026-12-28" });
  });

  it.each([
    [
      ["भैया खुले पैसे नहीं थे मेरे पास अभी यूपीआई से पेमेंट कर दूँ क्या"],
      "हाँ ठीक है लिंक भेज दो मैं अभी यूपीआई से भर देता हूँ",
    ],
    [
      ["कैश खत्म हो गया था यार एटीएम भी बंद था", "गूगल पे या फोनपे का लिंक भेज दो ऑनलाइन कर देता हूँ"],
      "जी हाँ पक्का ऑनलाइन पेमेंट लिंक भेज दो",
    ],
  ] as const)("offers prepaid and waits for separate authorization for %j", async (requests, yes) => {
    for (const intent of ["question", "unclear", "confirm_no", "provide_slot"] as const) {
      const c = chat("hi", "COD_NOT_READY");
      for (const text of requests) {
        const result = await c.turn(text, { intent });
        expect(result.actions).toEqual([]);
        if (text === requests.at(-1)) expect(result.state.phase).toBe("confirm_prepaid");
      }
      expect((await c.turn(yes, { intent })).actions).toEqual([{ type: "payment_mode", mode: "prepaid" }]);
      expect((await c.turn(yes, { intent })).actions).toEqual([]);
    }
  });
});

describe("Hindi address boundaries", () => {
  it.each([
    ["सही पता है मकान 18 गली नंबर 5 अशोक नगर लाल मंदिर के ठीक सामने पिन कोड 110019",
      "मकान 18 गली नंबर 5 अशोक नगर", "लाल मंदिर"],
    ["मेरा नया एड्रेस ये है फ्लैट 42, गली 6 शांति विहार शिव मंदिर के बगल में पिन 110019",
      "फ्लैट 42, गली 6 शांति विहार", "शिव मंदिर"],
    ["नया पता लिख लीजिए मकान 23 हनुमान मंदिर के पास में, पिनकोड है 110019", "मकान 23", "हनुमान मंदिर"],
    ["पता नोट कर लो 15 कमल रोड, डाकघर के पीछे है, पिन कोड 110019", "15 कमल रोड", "डाकघर"],
    ["नया पता है गली नंबर 8 सेक्टर 12 लैंडमार्क है सिटी स्कूल के पास पिन 110019", "गली नंबर 8 सेक्टर 12", "सिटी स्कूल"],
    ["घर का पता है 21 नेहरू मार्ग, लैंडमार्क है नीली मस्जिद, पिन कोड 110019", "21 नेहरू मार्ग", "नीली मस्जिद"],
    ["मकान 44 राज नगर पिन 110019 और बस अड्डे के पास", "मकान 44 राज नगर", "बस अड्डे"],
    ["मेरा नया पता 17 गुलाब कॉलोनी, अस्पताल के सामने, पिन ११००१९", "17 गुलाब कॉलोनी", "अस्पताल"],
  ])("separates a unit and street from the landmark in %s", async (text, line1, landmark) => {
    for (const model of [undefined, { intent: "unclear" } as const]) {
      const c = chat("hi", "ADDRESS_ISSUE");
      const read = await c.turn(text, model);
      expect(read.actions).toEqual([]);
      expect(read.state.pending).toEqual({ type: "address", line1, landmark, city: "Delhi", pincode: "110019" });
      expect(c.checkPincode.mock.calls).toEqual([["110019"]]);
      const done = await c.turn("हाँ सही है", { intent: "confirm_no" });
      expect(done.actions).toEqual([read.state.pending]);
    }
  });

  it("splits overlapping model fields and discards position words and unsupported city names", async () => {
    const c = chat("hi", "ADDRESS_ISSUE");
    const result = await c.turn("सही पता है मकान 15, गली 3, इंदिरा नगर, बाल विद्यालय के सामने, पिन 110019", {
      intent: "provide_address", line1: "सही पता है [HOUSE], गली 3, इंदिरा नगर, बाल विद्यालय के सामने",
      landmark: "लैंडमार्क है बाल विद्यालय के सामने", city: "दिल्लीXYZ",
    });
    expect(result.state.pending).toEqual({
      type: "address", line1: "मकान 15, गली 3, इंदिरा नगर", landmark: "बाल विद्यालय", pincode: "110019", city: "Delhi",
    });
  });

  it("keeps the street and landmark across separate answers, a rejected PIN and a correction", async () => {
    const c = chat("hi", "ADDRESS_ISSUE");
    const line1 = "मकान 10, गली 5, सुभाष नगर";
    const street = await c.turn("मेरा सही पता ये है " + line1, {
      intent: "provide_address", line1: "मेरा सही पता ये है [HOUSE], गली 5, सुभाष नगर",
    });
    expect(street.state.collected).toEqual({ line1 });
    const marker = await c.turn("लैंडमार्क है बड़ा पीपल के बगल में", {
      intent: "provide_address", landmark: "लैंडमार्क है बड़ा पीपल के बगल में",
    });
    expect(marker.state.collected).toEqual({ line1, landmark: "बड़ा पीपल" });
    const reject = await c.turn("पिन कोड 110099 है", { intent: "unclear" });
    expect(reject.replies[0]).toContain("110099");
    expect(reject.state.pending).toBeUndefined();
    expect(reject.state.collected).toEqual(marker.state.collected);
    const edit = await c.turn("सॉरी सही पिन 110019 है", {
      intent: "provide_address", line1: "सॉरी सही पिन", landmark: "पुराना", pincode: "110099",
    });
    expect(edit.actions).toEqual([]);
    expect(edit.state.pending).toEqual({ type: "address", line1, landmark: "बड़ा पीपल", pincode: "110019", city: "Delhi" });
    expect(c.checkPincode.mock.calls).toEqual([["110099"], ["110019"]]);
    expect((await c.turn("जी बिलकुल", { intent: "confirm_yes" })).actions).toEqual([edit.state.pending]);
  });

  it.each(["शिव मंदिर", "शिवाजी पार्क"])("recognizes an unlabeled landmark after the street and PIN — %s", async landmark => {
    const c = chat("hi", "ADDRESS_ISSUE");
    const start = await c.turn("मकान 25, पुराना बाजार पिन 110019", { intent: "provide_address", pincode: "110019" });
    expect(start.state.phase).toBe("collect_address");
    const read = await c.turn(landmark, { intent: "unclear" });
    expect(read.state.pending).toMatchObject({ line1: "मकान 25, पुराना बाजार", landmark });
  });

  it("keeps the earlier street when the last two fields arrive together", async () => {
    const c = chat("hi", "ADDRESS_ISSUE");
    const line1 = "मकान 72, लाल गली";
    const first = await c.turn(line1, { intent: "question" });
    expect(first.state.collected).toEqual({ line1 });
    const read = await c.turn("शिव मंदिर, पिन कोड 110019", {
      intent: "provide_address", line1: "अनजान रोड", pincode: "110019",
    });
    expect(read.state.pending).toMatchObject({ line1, landmark: "शिव मंदिर", pincode: "110019" });
  });

  it("does not duplicate the landmark into the street if the model mislabeled the last answer", async () => {
    const c = chat("hi", "ADDRESS_ISSUE");
    await c.turn("मकान 31, नेहरू मार्ग पिन 110019");
    const read = await c.turn("अशोक पार्क", { intent: "provide_address", line1: "अशोक पार्क" });
    expect(read.state.pending).toMatchObject({ line1: "मकान 31, नेहरू मार्ग", landmark: "अशोक पार्क" });
  });
});

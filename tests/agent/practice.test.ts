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
  const opening = openingMessage(ndr);
  let { state } = opening;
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
  return { turn, extract, checkPincode, opening };
}

describe("greetings", () => {
  it.each(["en", "hinglish", "hi", "ta", "kn"] as const)("keeps the opening and language in %s", async lang => {
    const c = chat(lang);
    for (const greeting of ["Hello", "hi!", "Good morning", "namaste", "नमस्ते", "வணக்கம்", "ನಮಸ್ಕಾರ"]) {
      const result = await c.turn(greeting);
      expect(result.replies).toEqual(c.opening.replies);
      expect(result.state).toMatchObject({ lang, phase: "collect_slot", unclearCount: 0 });
      expect(result.actions).toEqual([]);
    }
    expect(c.extract).not.toHaveBeenCalled();
    expect((await c.turn("Hi, tomorrow evening")).state.phase).toBe("confirm_slot");
  });

  it("keeps the partial question and the current read-back, including an unclear turn", async () => {
    const c = chat("hi");
    const day = await c.turn("कल");
    expect((await c.turn("Good morning")).replies).toEqual(day.replies);
    const read = await c.turn("शाम");
    await c.turn("शायद");
    const greeting = await c.turn("hello");
    expect(greeting.replies).toEqual(read.replies);
    expect(greeting.state.unclearCount).toBe(1);
    expect(c.extract).toHaveBeenCalledTimes(3);
    expect((await c.turn("शायद")).state.phase).toBe("handed_off");
  });

  it("repeats an address locally without sending it to extraction", async () => {
    const c = chat("en", "ADDRESS_ISSUE");
    const missing = await c.turn("55 Rose Road near Lake Park");
    expect((await c.turn("hey")).replies).toEqual(missing.replies);
    const read = await c.turn("560034");
    expect((await c.turn("hello")).replies).toEqual(read.replies);
    expect(c.extract).toHaveBeenCalledTimes(2);
  });
});

describe("requests after closure", () => {
  it.each(["I don't want the parcel", "mujhe nahi chahiye", "मुझे पार्सल नहीं चाहिए",
    "பார்சல் வேண்டாம்", "ಪಾರ್ಸೆಲ್ ಬೇಡ"])("hands off a late refusal once — %s", async text => {
    const c = chat("en");
    await c.turn("tomorrow evening");
    expect((await c.turn("yes")).actions).toHaveLength(1);
    const result = await c.turn(text);
    expect(result.state.phase).toBe("handed_off");
    expect(result.replies).toHaveLength(1);
    expect(result.actions).toEqual([]);
    expect((await c.turn(text)).replies).toEqual([]);
  });

  it.each(["Sorry, tomorrow morning", "माफ़ करना, कल शाम", "மன்னிக்கவும் நாளை காலை"])(
    "hands a new request to support after abuse — %s", async text => {
      const c = chat("en");
      expect((await c.turn("you idiot")).state.outcome).toBe("close_politely");
      const result = await c.turn(text);
      expect(result.state.phase).toBe("handed_off");
      expect(result.replies).toHaveLength(1);
      expect(result.actions).toEqual([]);
    },
  );

  it.each([["you idiot"], ["maybe", "maybe"], ["tomorrow afternoon", "yes"]])(
    "accepts both rule and model opt-outs after %s", async (...turns) => {
      for (const text of ["Discontinue all communications", "Keep your outreach away from me"]) {
        const c = chat("en");
        for (const turn of turns) await c.turn(turn);
        c.extract.mockClear();
        const stopped = await c.turn(text, { intent: "stop" });
        expect(stopped.actions).toEqual([{ type: "opt_out" }]);
        expect(c.extract).toHaveBeenCalledTimes(text.startsWith("Discontinue") ? 0 : 1);
        expect((await c.turn(text)).actions).toEqual([]);
      }
    },
  );
});

describe("explicit contact preferences", () => {
  it.each([
    ["en", "Do not send me any messages"],
    ["en", "End all texts"],
    ["en", "I don't want any messages from you"],
    ["en", "Put me on DND"],
    ["en", "Leave me alone, never reach out again"],
    ["hinglish", "aage se message nahi bhejna"],
    ["hinglish", "Mujhe dobara phone mat karna"],
    ["hi", "कृपया अब मुझे कोई मैसेज न करें"],
    ["hi", "अब फोन मत कीजिए"],
    ["ta", "இனிமேல் எனக்கு மெசேஜ் அனுப்ப வேண்டாம்"],
    ["ta", "இனி போன் பண்ண வேண்டாம்"],
    ["kn", "ಇನ್ನು ನನಗೆ ಫೋನ್ ಮಾಡಬೇಡಿ"],
    ["kn", "ನನ್ನನ್ನು ಸಂಪರ್ಕಿಸಬೇಡಿ"],
    ["ta", "இனி என்னை அழைக்காதீர்கள்"],
    ["kn", "ದಯವಿಟ್ಟು ಸಂದೇಶ ಕಳುಹಿಸುವುದು ಬೇಡ"],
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
    "don't call, just text me", "stop at the gate", "bus stop", "Can I stop these messages?",
    "deliver it here", "tomorrow morning", "flat 42", "change my flat", "cancel the order", "wait for me",
    "kal ghar bhejna", "wapas nahi", "एक मिनट रुको", "पार्सल वापस भेजो", "क्या आप रुकेंगे",
    "கால் வேண்டாம் மெசேஜ் அனுப்புங்க", "நாளை காலை", "வாசலில் நிறுத்துங்கள்",
    "ಕರೆ ಬೇಡ ಸಂದೇಶ ಕಳುಹಿಸಿ", "ನಾಳೆ ಸಂಜೆ", "ಬಸ್ ನಿಲ್ದಾಣ",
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

  it.each(["Please leave me in peace", "ab bas bahut hua", "बस बहुत हुआ", "என்னை தொந்தரவு செய்யாதீர்கள்", "ಇನ್ನು ಸಾಕಾಗಿದೆ"])(
    "accepts a model opt-out without competing instructions — %s", async text => {
      const c = chat("en");
      expect((await c.turn(text, { intent: "stop" })).actions).toEqual([{ type: "opt_out" }]);
      expect(c.extract).toHaveBeenCalledOnce();
      expect(await c.turn("hello")).toMatchObject({ actions: [], replies: [] });
    },
  );
});

describe("return read-back", () => {
  it.each(["No", "Nahi", "नहीं", "இல்லை", "ಇಲ್ಲ"])("asks before returning after %s", async text => {
    const c = chat("en", "CUSTOMER_REFUSED");
    const read = await c.turn(text, { intent: "unclear" });
    expect(read.actions).toEqual([]);
    expect(read.state.phase).toBe("confirm_rto");
    expect((await c.turn("yes")).actions).toEqual([read.state.pending]);
  });

  it.each(["cancel the payment link", "cancel my appointment", "can I think about it?"])(
    "repeats once then hands off for %s", async text => {
      const c = chat("en", "CUSTOMER_REFUSED");
      const read = await c.turn("cancel my order");
      expect(await c.turn(text)).toMatchObject({ actions: [], replies: read.replies });
      expect(await c.turn(text, { intent: "refuse" })).toMatchObject({ actions: [], state: { phase: "handed_off" } });
    },
  );
});

describe("mistaken intent labels", () => {
  it("treats a refusal of cash and request for prepaid as a payment choice", async () => {
    const c = chat("ta", "COD_NOT_READY");
    const read = await c.turn("cash vendam, prepaid pannunga");
    expect(read.state.phase).toBe("confirm_prepaid");
    expect(read.actions).toEqual([]);
    expect((await c.turn("seri link share pannunga")).actions).toEqual([{ type: "payment_mode", mode: "prepaid" }]);
  });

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
    ["en", "Please help, I am tired of waiting"],
  ] as const)("keeps helping an irritated customer in %s", async (lang, text) => {
    for (const intent of ["unclear", "question", "refuse", "confirm_yes", "abuse"] as const) {
      const c = chat(lang);
      await c.turn("Monday morning");
      const result = await c.turn(text, { intent });
      expect(result.actions).toEqual([]);
      expect(result.state.phase).not.toBe("closed");
      const revised = await c.turn("Tuesday evening");
      expect(revised.state.pending).toMatchObject({ type: "reattempt", slot: "evening" });
    }
  });

  it.each([
    ["hi", "तुम लोग एकदम निकम्मे हो"],
    ["en", "you useless idiots"],
    ["en", "I will beat you"],
  ] as const)("politely closes for abuse without a delivery request in %s", async (lang, text) => {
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
    ["en", "You clowns, deliver it tomorrow morning"],
    ["hi", "बेवकूफ कल सुबह आना"],
    ["ta", "முட்டாள், நாளை காலை அனுப்புங்க"],
    ["kn", "ಮೂರ್ಖ, ನಾಳೆ ಬೆಳಿಗ್ಗೆ ಕಳುಹಿಸಿ"],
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
  it("keeps the lane and sector but asks for the house number", async () => {
    for (const model of [undefined, { intent: "unclear" } as const]) {
      const c = chat("hi", "ADDRESS_ISSUE");
      const start = await c.turn("नया पता है गली नंबर 8 सेक्टर 12 लैंडमार्क है सिटी स्कूल के पास पिन 110019", model);
      expect(start.actions).toEqual([]);
      expect(start.state.pending).toBeUndefined();
      expect(start.state.collected).toEqual({ line1: "गली नंबर 8 सेक्टर 12", landmark: "सिटी स्कूल", pincode: "110019" });
      const read = await c.turn("मकान 17", model);
      expect(read.state.pending).toEqual({ type: "address", line1: "मकान 17 गली नंबर 8 सेक्टर 12", landmark: "सिटी स्कूल", city: "Delhi", pincode: "110019" });
      expect(c.checkPincode.mock.calls).toEqual([["110019"]]);
      expect((await c.turn("हाँ सही है", { intent: "confirm_no" })).actions).toEqual([read.state.pending]);
    }
  });

  it.each([
    ["सही पता है मकान 18 गली नंबर 5 अशोक नगर लाल मंदिर के ठीक सामने पिन कोड 110019",
      "मकान 18 गली नंबर 5 अशोक नगर", "लाल मंदिर"],
    ["मेरा नया एड्रेस ये है फ्लैट 42, गली 6 शांति विहार शिव मंदिर के बगल में पिन 110019",
      "फ्लैट 42, गली 6 शांति विहार", "शिव मंदिर"],
    ["नया पता लिख लीजिए मकान 23 हनुमान मंदिर के पास में, पिनकोड है 110019", "मकान 23", "हनुमान मंदिर"],
    ["पता नोट कर लो 15 कमल रोड, डाकघर के पीछे है, पिन कोड 110019", "15 कमल रोड", "डाकघर"],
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

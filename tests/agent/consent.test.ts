import { describe, expect, it, vi } from "vitest";
import { agentStep, openingMessage, reminderMessage, writeFailedMessage } from "@/lib/agent";
import { checkExplicitConsent, isCancelWithdrawal, isExplicitStop, promisesMoney } from "@/lib/agent/consent";
import { extractKeywords } from "@/lib/agent/keywords";
import * as templates from "@/lib/agent/templates";
import type { AgentDeps, Lang, NdrContext, ReasonCode } from "@/lib/agent/types";

const MONDAY_IST = new Date("2026-12-28T04:00:00Z"); // Mon 2026-12-28 09:30 IST

function makeNdr(overrides: Partial<NdrContext> = {}): NdrContext {
  return {
    awb: "AWB9001",
    ndrId: "NDR9001",
    reasonCode: "CUSTOMER_NOT_REACHABLE",
    brand: "Vastra",
    preferredLanguage: "en",
    codAmount: 650,
    city: "Bengaluru",
    attemptNo: 1,
    firstName: "Asha",
    ...overrides,
  };
}

describe("consent guard: protects writes even if Gemini/Groq hallucinates confirm_yes", () => {
  it.each(["yes that time is too early", "haan pakka mushkil hai", "हाँ दिक्कत है", "சரி பிரச்சினை", "ಹೌದು ಸಮಸ್ಯೆ"])(
    "rejects unrecognized words for every action — %s", text => {
      for (const action of [
        { type: "address", line1: "Flat 33", landmark: "Temple", city: "Pune", pincode: "411001" },
        { type: "payment_mode", mode: "prepaid" },
        { type: "reattempt", date: "2026-12-29", slot: "evening" },
        { type: "rto", reason: "refused" },
      ] as const) expect(checkExplicitConsent(text, action, MONDAY_IST).allowed).toBe(false);
    },
  );

  it.each(["haan ji pakka yehi hai, confirm kr do", "that matches, please lock it in",
    "yes, tomorrow evening is fine", "yes I will be available", "हाँ कल शाम को कर दीजिए", "சரி நாளை மாலை", "ಸರಿ ನಾಳೆ ಸಂಜೆ"])(
    "accepts natural agreement with matching details — %s", async text => {
      const ndr = makeNdr();
      const deps: AgentDeps = { now: () => MONDAY_IST, checkPincode: async () => ({ serviceable: true }),
        extract: async (input, ctx) => extractKeywords(input, ctx) };
      const read = await agentStep(openingMessage(ndr).state, ndr, "tomorrow evening", deps);
      expect((await agentStep(read.state, ndr, text, deps)).actions).toEqual([read.state.pending]);
    },
  );

  it.each([
    ["en", "Don't confirm yet, let me check"],
    ["en", "I'm not sure yet"],
    ["en", "How do I confirm?"],
    ["en", "Ok only if you give ₹100 off"],
    ["en", "Yes but make it Thursday morning"],
    ["hinglish", "Ruko bhai, ghar pe poochh ke batata hoon"],
    ["hi", "अभी हाँ मत समझिए, पहले घर पर पूछना है"],
    ["ta", "இது சரியில்லை"],
    ["kn", "ಇದು ಸರಿಯಿಲ್ಲ"],
  ] as const)("blocks hallucinated confirm_yes for %s: %s", async (lang, text) => {
    const ndr = makeNdr({ preferredLanguage: lang });
    const { state: s0 } = openingMessage(ndr);
    const deps: AgentDeps = {
      now: () => MONDAY_IST,
      checkPincode: async () => ({ serviceable: true }),
      extract: async (masked, ctx) => extractKeywords(masked, ctx),
    };

    const readBack = await agentStep(s0, ndr, "Tomorrow evening", deps);
    expect(readBack.state.phase).toBe("confirm_slot");

    // Simulate a buggy LLM that always returns confirm_yes on the raw turn.
    const buggyLlmDeps: AgentDeps = {
      ...deps,
      extract: async () => ({ intent: "confirm_yes", language: lang }),
    };
    const res = await agentStep(readBack.state, ndr, text, buggyLlmDeps);
    expect(res.actions).toEqual([]);
    expect(res.replies.length).toBeGreaterThan(0);
  });

  it("blocks confirm_yes when a pending RTO is answered with a redelivery request", async () => {
    const ndr = makeNdr({ reasonCode: "CUSTOMER_REFUSED" });
    const { state: s0 } = openingMessage(ndr);
    const deps: AgentDeps = {
      now: () => MONDAY_IST,
      checkPincode: async () => ({ serviceable: true }),
      extract: async (masked, ctx) => extractKeywords(masked, ctx),
    };
    const rtoReadBack = await agentStep(s0, ndr, "Cancel it", deps);
    expect(rtoReadBack.state.phase).toBe("confirm_rto");

    // Even if LLM says confirm_yes, consent guard sees "deliver" conflicting with RTO.
    const buggyDeps: AgentDeps = {
      ...deps,
      extract: async () => ({ intent: "confirm_yes", language: "en" }),
    };
    const res = await agentStep(rtoReadBack.state, ndr, "Yes, schedule a re-attempt please", buggyDeps);
    expect(res.actions).toEqual([]);
    expect(res.state.phase).toBe("collect_slot");
  });

  it("allows clean explicit yes in all 5 languages", () => {
    for (const ok of ["Yes", "Haanji", "हाँ बिल्कुल", "ஆமா", "ಹೌದು"]) {
      expect(checkExplicitConsent(ok, { type: "reattempt", date: "2026-12-29", slot: "evening" })).toEqual({
        allowed: true,
      });
    }
  });
});

describe("refusal insistence at confirm_rto and withdrawal", () => {
  it.each([
    ["hi", "नहीं चाहिए, वापस भेज दो"],
    ["en", "I said cancel it"],
  ] as const)("repeated refusal at confirm_rto commits RTO (%s: %s)", async (lang, insist) => {
    const ndr = makeNdr({ reasonCode: "CUSTOMER_REFUSED", preferredLanguage: lang });
    const { state: s0 } = openingMessage(ndr);
    const deps: AgentDeps = {
      now: () => MONDAY_IST,
      checkPincode: async () => ({ serviceable: true }),
      extract: async (masked, ctx) => extractKeywords(masked, ctx),
    };

    const t1 = await agentStep(s0, ndr, "Cancel my order", deps);
    expect(t1.state.phase).toBe("confirm_rto");
    expect(t1.actions).toEqual([]);

    const t2 = await agentStep(t1.state, ndr, insist, deps);
    expect(t2.actions).toHaveLength(1);
    expect(t2.actions[0].type).toBe("rto");
    expect(t2.state).toMatchObject({ phase: "closed", outcome: "rto" });
  });

  it("withdraws pending RTO on Don't cancel and moves to slot collection", async () => {
    const ndr = makeNdr({ reasonCode: "CUSTOMER_REFUSED" });
    const { state: s0 } = openingMessage(ndr);
    const deps: AgentDeps = {
      now: () => MONDAY_IST,
      checkPincode: async () => ({ serviceable: true }),
      extract: async (masked, ctx) => extractKeywords(masked, ctx),
    };
    const t1 = await agentStep(s0, ndr, "Cancel my order", deps);
    const t2 = await agentStep(t1.state, ndr, "Don't cancel", deps);
    expect(t2.actions).toEqual([]);
    expect(t2.state.phase).toBe("collect_slot");
    expect(t2.state.pending).toBeUndefined();
  });
});

describe("STOP opt-out before LLM in every phase, including closed and handed_off", () => {
  it("opts out without calling extract in active, closed, and handed_off phases", async () => {
    const ndr = makeNdr();
    const { state: s0 } = openingMessage(ndr);

    for (const phase of ["collect_slot", "closed", "handed_off"] as const) {
      const extract = vi.fn(async () => ({ intent: "unclear" as const, language: "en" as const }));
      const deps: AgentDeps = {
        now: () => MONDAY_IST,
        checkPincode: async () => ({ serviceable: true }),
        extract,
      };
      const res = await agentStep({ ...s0, phase }, ndr, "STOP 🛑", deps);
      expect(extract).not.toHaveBeenCalled();
      expect(res.actions).toEqual([{ type: "opt_out" }]);
      expect(res.replies).toHaveLength(1);
      expect(res.state).toMatchObject({ optedOut: true, phase: "closed", outcome: "opt_out" });

      const after = await agentStep(res.state, ndr, "Hello?", deps);
      expect(extract).not.toHaveBeenCalled();
      expect(after.actions).toEqual([]);
      expect(after.replies).toEqual([]);
    }
  });

  it("does not trigger STOP on bus stop, wait, non-stop, or parking instructions", () => {
    for (const safe of [
      "Near the bus stop",
      "रुको एक मिनट",
      "एक मिनट रुको, मैं पता देख रहा हूँ",
      "Non-stop meetings today",
      "நாளை காலை வாசலில் வண்டியை நிறுத்துங்கள்",
    ]) {
      expect(isExplicitStop(safe), safe).toBe(false);
    }
  });
});

describe("closed phase: change request vs Thanks", () => {
  it("hands off to Dellivery team once on booking change, stays silent on Thanks", async () => {
    const ndr = makeNdr();
    const { state: s0 } = openingMessage(ndr);
    const deps: AgentDeps = {
      now: () => MONDAY_IST,
      checkPincode: async () => ({ serviceable: true }),
      extract: async (masked, ctx) => extractKeywords(masked, ctx),
    };

    const t1 = await agentStep(s0, ndr, "Tomorrow evening", deps);
    const booked = await agentStep(t1.state, ndr, "Yes", deps);
    expect(booked.state).toMatchObject({ phase: "closed", outcome: "reattempt" });

    // "Thanks" gets no action and no reply.
    const thanks = await agentStep(booked.state, ndr, "Thanks!", deps);
    expect(thanks.actions).toEqual([]);
    expect(thanks.replies).toEqual([]);
    expect(thanks.state.phase).toBe("closed");

    // Requesting a change gets one polite Dellivery handoff, no write.
    const change = await agentStep(thanks.state, ndr, "Actually can I change it to Thursday morning?", deps);
    expect(change.actions).toEqual([]);
    expect(change.state).toMatchObject({ phase: "handed_off", outcome: "handoff" });
    expect(change.replies).toHaveLength(1);
    expect(change.replies[0]).toContain("Dellivery");

    // Further messages get silence (only one polite reply).
    const later = await agentStep(change.state, ndr, "Please change it", deps);
    expect(later.actions).toEqual([]);
    expect(later.replies).toEqual([]);
  });
});

describe("address safety: masked tokens never overwrite collected fields & single-field edits", () => {
  it("ignores LLM line1 containing [PHONE] and preserves existing street", async () => {
    const ndr = makeNdr({ reasonCode: "ADDRESS_ISSUE" });
    const { state: s0 } = openingMessage(ndr);
    const keywordDeps: AgentDeps = {
      now: () => MONDAY_IST,
      checkPincode: async () => ({ serviceable: true }),
      extract: async (masked, ctx) => extractKeywords(masked, ctx),
    };

    const t1 = await agentStep(s0, ndr, "Flat 10, MG Road, near Metro Park", keywordDeps);
    expect(t1.state.collected.line1).toBe("Flat 10, MG Road");

    // Simulate an LLM that mistakenly puts [PHONE] into line1.
    const badLlmDeps: AgentDeps = {
      ...keywordDeps,
      extract: async () => ({
        intent: "provide_address",
        language: "en",
        line1: "Call [PHONE]",
      }),
    };
    const t2 = await agentStep(t1.state, ndr, "Call 9876543210", badLlmDeps);
    expect(t2.state.collected.line1).toBe("Flat 10, MG Road");
    expect(t2.actions).toEqual([]);
  });

  it("changes only the mentioned field during address correction", async () => {
    const ndr = makeNdr({ reasonCode: "ADDRESS_ISSUE" });
    const { state: s0 } = openingMessage(ndr);
    const checkPincode = vi.fn(async () => ({ serviceable: true }));
    const deps: AgentDeps = {
      now: () => MONDAY_IST,
      checkPincode,
      extract: async (masked, ctx) => extractKeywords(masked, ctx),
    };

    const t1 = await agentStep(s0, ndr, "Flat 10, MG Road, near Old School, 560071", deps);
    expect(t1.state.phase).toBe("confirm_address");
    expect(checkPincode).toHaveBeenCalledTimes(1);

    // Correct only the landmark: line1 and pincode stay intact.
    const t2 = await agentStep(t1.state, ndr, "Near City Mall", deps);
    expect(t2.state.phase).toBe("confirm_address");
    expect(t2.state.pending).toMatchObject({
      type: "address",
      line1: "Flat 10, MG Road",
      landmark: "City Mall",
      pincode: "560071",
    });
  });
});

describe("customer wording rules across all 5 languages", () => {
  const langs: Lang[] = ["en", "hinglish", "hi", "ta", "kn"];
  const reasons: ReasonCode[] = [
    "CUSTOMER_NOT_REACHABLE",
    "FUTURE_DELIVERY_REQUESTED",
    "ADDRESS_ISSUE",
    "COD_NOT_READY",
    "CUSTOMER_REFUSED",
  ];
  const forbidden = /\b(?:TMS|RTO|NDR|re-?attempt)\b|\d{4}-\d{2}-\d{2}/i;

  it("never exposes ISO dates or TMS/RTO/NDR/re-attempt jargon in any language", () => {
    const dates = ["2026-12-28", "2026-12-29", "2026-12-30"];
    const addr = { line1: "Flat 5, Main Road", landmark: "City Park", city: "Bengaluru", pincode: "560071" };

    for (const lang of langs) {
      const texts: string[] = [];
      for (const reasonCode of reasons) {
        const ndr = makeNdr({ preferredLanguage: lang, reasonCode });
        const { state, replies } = openingMessage(ndr);
        texts.push(replies[0], reminderMessage(state, ndr));
      }
      texts.push(
        templates.askSlotText(lang, dates),
        templates.askDayOnlyText(lang, "evening", dates),
        templates.askSlotOnlyText(lang, "2026-12-28", "2026-12-28"),
        templates.invalidDateText(lang, "sunday", dates),
        templates.invalidDateText(lang, "too_far", dates),
        templates.confirmReattemptText(lang, "2026-12-28", "evening", "2026-12-27"),
        templates.reattemptDoneText(lang, "2026-12-28", "evening", "2026-12-27"),
        templates.confirmAddressText(lang, addr),
        templates.addressDoneText(lang, addr),
        templates.confirmPrepaidText(lang, 650),
        templates.prepaidDoneText(lang),
        templates.clarifyRefusalText(lang, makeNdr({ preferredLanguage: lang })),
        templates.confirmRtoText(lang, "AWB9001", "Vastra"),
        templates.rtoDoneText(lang),
        templates.optOutConfirmText(lang),
        templates.politeCloseAbuseText(lang),
        templates.noPromiseText(lang),
        templates.handoffText(lang),
        templates.closedBookingChangeText(lang),
        writeFailedMessage(lang),
      );

      for (const text of texts) {
        expect(text, `[${lang}] ${text}`).not.toMatch(forbidden);
      }
    }

    // Spot-check natural localized date formats.
    expect(templates.formatDateWithSlot("2026-12-28", "evening", "en")).toBe("Mon, 28 Dec, evening");
    expect(templates.formatDateWithSlot("2026-12-28", "evening", "hi")).toBe("सोमवार, 28 दिसंबर, शाम");
    expect(templates.formatDateWithSlot("2026-12-28", "evening", "hinglish", "2026-12-27")).toBe(
      "kal (Mon, 28 Dec) shaam ko",
    );
    expect(templates.optOutConfirmText("ta")).not.toContain("விலக்கப்பட்டுவிட்டீர்கள்");
  });
});

describe("indirect contact preferences", () => {
  it.each([
    "Would you please remove me from the chat list?", "Take me off your notification list please",
    "No more automated WhatsApp messages from now on", "I check updates by email instead, please don't message me",
    "I follow deliveries in the app so do not send me automated alerts", "Please remove me from the message list",
    "मुझे नोटिफिकेशन लिस्ट से हटा दीजिए", "मैं ऐप में देखता हूँ इसलिए मैसेज न भेजें",
    "bhai mujhe whatsapp list se nikaal do", "app pe dekh lunga ab msg mat bhejna",
    "என்னை மெசேஜ் பட்டியலில் இருந்து நீக்குங்கள்", "இனி வாட்ஸ்அப் செய்திகள் வேண்டாம்",
    "naan app la paathukaren message anuppadheenga", "message list la irundhu enna neekunga",
    "ದಯವಿಟ್ಟು ನನ್ನನ್ನು ಸಂದೇಶ ಪಟ್ಟಿಯಿಂದ ತೆಗೆದುಹಾಕಿ", "ಆ್ಯಪ್ನಲ್ಲಿ ನೋಡುತ್ತೇನೆ ಇನ್ನು ಮೆಸೇಜ್ ಕಳಿಸಬೇಡಿ",
    "message list inda nanna tegedu haaki", "app alli nodtini innu message kalsbedi",
  ])("opts out before extraction in all phases — %s", async text => {
    const ndr = makeNdr();
    const initial = openingMessage(ndr).state;
    const extract = vi.fn(async () => ({ intent: "unclear" as const, language: "en" as const }));
    for (const phase of ["opening", "collect_slot", "collect_address", "offer_prepaid", "clarify_refusal",
      "confirm_slot", "confirm_address", "confirm_prepaid", "confirm_rto", "closed", "handed_off"] as const) {
      const result = await agentStep({ ...initial, phase }, ndr, text, {
        now: () => MONDAY_IST, extract, checkPincode: async () => ({ serviceable: true }),
      });
      expect(result.actions).toEqual([{ type: "opt_out" }]);
    }
    expect(extract).not.toHaveBeenCalled();
  });

  it.each([
    "Don't message, call me", "msg mat karo, call karo", "मैसेज मत करो कॉल कर देना",
    "மெசேஜ் வேண்டாம் கால் பண்ணுங்க", "message venam call pannunga", "ಮೆಸೇಜ್ ಬೇಡ ಕರೆ ಮಾಡಿ", "message beda call maadi",
  ])("routes an explicit callback without opting out — %s", async text => {
    const ndr = makeNdr();
    const result = await agentStep(openingMessage(ndr).state, ndr, text, {
      now: () => MONDAY_IST, extract: async () => ({ intent: "stop", language: "en" }),
      checkPincode: async () => ({ serviceable: true }),
    });
    expect(result.actions).toEqual([]);
    expect(result.state.phase).toBe("handed_off");
  });

  it.each(["Don't send the parcel", "Don't remove me from the message list", "Remove my old address from the list",
    "पार्सल मत भेजना", "parcel mat bhejna", "பார்சல் அனுப்ப வேண்டாம்", "ಪಾರ್ಸೆಲ್ ಕಳುಹಿಸಬೇಡಿ",
    "parcel anuppa vendam", "parcel kalsbedi", "I check updates in the app", "I want automated messages"])(
    "does not opt out from an unrelated negative or preference — %s", text => expect(isExplicitStop(text)).toBe(false),
  );
});

it.each(["forget the return", "ok skip the return", "stop the cancellation", "yes undo the return", "return rehne do", "return chhod do"])(
  "never returns the parcel for %j", raw => {
    expect(isCancelWithdrawal(raw, "confirm_rto")).toBe(true);
    expect(checkExplicitConsent(raw, { type: "rto", reason: "Customer refused" }).allowed).toBe(false);
  });

it.each([
  ["I don't want it, return it", false], ["dont want it cancel it", false], ["do not want this order return it", false],
  ["I don't want it returned", true], ["don't want to return it", true], ["I don't want the return", true], ["do not cancel", true],
])("reads %j as keeping the parcel: %s", (raw, keep) => {
  expect(isCancelWithdrawal(raw, "confirm_rto")).toBe(keep);
});

it.each([
  "Remove me from your chat notification list. I prefer updates by email only", "Please turn off all notifications",
  "மெசேஜ் அனுப்பாதீங்க! என்னை மெசேஜ் லிஸ்ட்ல இருந்து நீக்குங்க", "மெசேஜ் நோட்டிபிகேஷன் ஆஃப் பண்ணிடுங்க",
])("opts out when another clause also has a negative or a preference — %s", raw => expect(isExplicitStop(raw)).toBe(true));

it.each(["My phone was switched off, I saw your message now", "Don't remove me from the message list, please",
  "போன் சுவிட்ச் ஆஃப் ஆயிடுச்சு, மெசேஜ் பார்க்கல"])(
  "keeps contact open — %s", raw => expect(isExplicitStop(raw)).toBe(false));

it("refuses an address confirmation that names another place", () => {
  const pending = { type: "address", line1: "Flat 9, Lake Road", landmark: "City Park", city: "Bengaluru", pincode: "560001" } as const;
  for (const raw of ["yes save it to my office", "save this address for my brother", "haan purana address save karo", "yes but use flat 8"]) {
    expect(checkExplicitConsent(raw, pending).allowed, raw).toBe(false);
  }
  for (const raw of ["thats spot on, pls save that adress for delivery", "ಹೌದು ಇದೇ ಕರೆಕ್ಟ್ ಅಡ್ರೆಸ್, ಸೇವ್ ಮಾಡಿ", "கரெக்ட் அட்ரஸ், இதையே சேவ் பண்ணிடுங்க"]) {
    expect(checkExplicitConsent(raw, pending).allowed, raw).toBe(true);
  }
});

it.each(["I will return home", "I will return to Pune", "I'll return on Monday", "நான் திரும்ப வருவேன்", "main wapas ghar aa raha hu",
  "yes I will return home by 6", "मैं वापस आ रहा हूँ", "ok send it", "ஆமா இப்போ ஆர்டரை அனுப்பிடுங்க", "ಹೌದು ಆರ್ಡರ್ ಕಳ್ಸಿ"])("does not read %j as consent to return the parcel", raw => {
  expect(checkExplicitConsent(raw, { type: "rto", reason: "Customer refused" }).allowed).toBe(false);
});

it.each(["lock the door", "send my friend tomorrow evening", "I will book a cab"])("does not book a delivery for %j", raw => {
  expect(checkExplicitConsent(raw, { type: "reattempt", date: "2026-12-29", slot: "evening" }, new Date("2026-12-28T05:00:00Z")).allowed).toBe(false);
});

it.each(["STOP. I won't be home tomorrow", "Stop! Not at home today", "unsubscribe. deliver nothing"])("treats a leading stop as an opt-out — %s",
  raw => expect(isExplicitStop(raw)).toBe(true));
it.each(["Stop, I want to change my address", "रुको, कल भेजो", "Don't stop. Deliver tomorrow"])("keeps the chat open — %s",
  raw => expect(isExplicitStop(raw)).toBe(false));

it.each([
  "ok return the money", "please return my deposit", "I will return the flat keys", "paise wapas karo", "पैसे वापस करो",
  "பணம் திருப்பி கொடுங்க", "ಹಣ ವಾಪಸ್ ಕೊಡಿ", "ok I will be returning home", "yes I return to office",
  "can you return it", "when will you return it", "do I have to return it", "who will return the parcel", "wapas kab hoga", "वापस कब होगा",
])("needs the parcel itself and no question before a return — %s", raw => {
  expect(checkExplicitConsent(raw, { type: "rto", reason: "Customer refused" }).allowed).toBe(false);
});

it.each(["yes return it", "ok cancel and return", "haan wapas bhej do", "हाँ वापस कर दो", "ஆமா ரிட்டர்ன் பண்ணுங்க", "ಹೌದು ವಾಪಸ್ ಮಾಡಿ"])(
  "still accepts a clear return — %s", raw => {
    expect(checkExplicitConsent(raw, { type: "rto", reason: "Customer refused" }).allowed).toBe(true);
  });

describe("operator promises", () => {
  it.each(["We'll give you 10% off", "You will get a refund", "Free delivery from us today", "Aapko 50 rs off milega",
    "We can't deliver today but we'll refund you", "The brand will give you a 20% discount", "आपको छूट मिलेगी", "discount kar denge"])("blocks: %s", text => {
    expect(promisesMoney(text)).toBe(true);
  });
  it.each(["We can't offer a refund", "Sorry, no discount on this order", "Did you ask for a refund?", "Refund nahi milega",
    "For a refund please contact the seller", "Your rider comes at 6 pm", "Please keep the full COD amount ready", "छूट नहीं मिलेगी",
  ])("allows: %s", text => {
    expect(promisesMoney(text)).toBe(false);
  });
});

it.each(["Text me the date", "yes text me the date", "send the date", "time bhejo", "समय भेज दो", "share the time"])(
  "does not book a delivery when asked for information — %s", raw => {
    const pending = { type: "reattempt", date: "2026-12-29", slot: "evening" } as const;
    expect(checkExplicitConsent(raw, pending, new Date("2026-12-28T05:00:00Z")).allowed).toBe(false);
  });

it.each(["haan usi time bhej do", "yes send it", "book it", "send the parcel"])("still books on a clear answer — %s", raw => {
  const pending = { type: "reattempt", date: "2026-12-29", slot: "evening" } as const;
  expect(checkExplicitConsent(raw, pending, new Date("2026-12-28T05:00:00Z")).allowed).toBe(true);
});

it("ends contact for good even when another sentence says today", () => {
  expect(isExplicitStop("Stop messaging me forever. I was home today.")).toBe(true);
  expect(isExplicitStop("Don't message me today, message me tomorrow")).toBe(false);
});

it.each(["No, I want to change it.", "Nahi, mujhe ise badalna hai.", "नहीं, मुझे इसे बदलना है।", "இல்லை, இதை மாற்ற விரும்புகிறேன்.", "ಇಲ್ಲ, ಇದನ್ನು ಬದಲಾಯಿಸಲು ಬಯಸುತ್ತೇನೆ."])(
  "withdraws a return from the Change button — %s", raw => expect(isCancelWithdrawal(raw, "confirm_rto")).toBe(true));

it.each(["yes book next month", "ok book it next week", "haan agle hafte book karo", "yes book the weekend"])(
  "does not book the old slot when the reply names another time — %s", raw => {
    const pending = { type: "reattempt", date: "2026-12-29", slot: "morning" } as const;
    expect(checkExplicitConsent(raw, pending, new Date("2026-12-28T05:00:00Z")).allowed).toBe(false);
  });

it.each([
  ["STOP messaging me, why are you still doing this?", true], ["Stop texting me. What is wrong with you?", true],
  ["Stop messaging, just call me", false], ["Stop messaging me, when will my parcel come?", true],
  ["Stop at the gate, why is the rider late?", false], ["Stop, why are you returning my parcel?", false],
  ["Stop, why did you not deliver?", false], ["Stop, I need it tomorrow", false],
])("reads a request to end contact beside a complaint — %s", (raw, stop) => {
  expect(isExplicitStop(raw as string)).toBe(stop);
});

const returnAction = { type: "rto", reason: "Customer refused delivery" } as const;
it.each(["I confirm this is my order", "confirm my order", "confirm order", "yes this is my order", "ok this is my parcel", "order confirm hai", "हाँ मेरा ऑर्डर है"])(
  "does not return a parcel when the customer only claims the order — %s", raw => {
    expect(checkExplicitConsent(raw, returnAction).allowed).toBe(false);
  });

it.each(["yes", "I confirm", "yes return it", "yes cancel my order", "confirm the return", "haan order wapas bhej do", "हाँ ऑर्डर रद्द कर दो"])(
  "still returns a parcel on a clear yes — %s", raw => expect(checkExplicitConsent(raw, returnAction).allowed).toBe(true));

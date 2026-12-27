import { describe, expect, expectTypeOf, it } from "vitest";
import { agentStep, openingMessage } from "@/lib/agent/machine";
import { checkExplicitConsent } from "@/lib/agent/consent";
import { extractKeywords } from "@/lib/agent/keywords";
import type { AgentState, Intent, Lang, NdrContext, TmsAction } from "@/lib/agent/types";

const intents = [
  "provide_slot", "provide_address", "confirm_yes", "confirm_no", "want_prepaid", "refuse", "not_ordered",
  "stop", "abuse", "refund_or_discount", "off_topic", "question", "unclear",
] as const satisfies readonly Intent[];
// Fail typechecking if a new model intent is left out of this matrix.
expectTypeOf<typeof intents[number]>().toEqualTypeOf<Intent>();
const now = new Date("2026-12-27T06:30:00Z");
const ndr: NdrContext = {
  awb: "TEST-2", ndrId: "N2", reasonCode: "CUSTOMER_REFUSED", preferredLanguage: "en",
  brand: "Sample", attemptNo: 1, city: "Mumbai", codAmount: 600,
};
const rto = { type: "rto", reason: "Customer refused delivery" } as const;
const proposals = {
  confirm_rto: rto,
  confirm_slot: { type: "reattempt", date: "2026-12-28", slot: "morning" },
  confirm_address: { type: "address", line1: "Flat 5 Lake Road", landmark: "Museum", pincode: "400001", city: "Mumbai" },
  confirm_prepaid: { type: "payment_mode", mode: "prepaid" },
} as const satisfies Record<string, TmsAction>;

function answer(phase: keyof typeof proposals, text: string, lang: Lang, intent?: Intent) {
  const state: AgentState = { ...openingMessage(ndr).state, phase, lang, pending: proposals[phase] };
  return agentStep(state, ndr, text, {
    extract: async (masked, ctx) => intent ? { intent, language: lang } : extractKeywords(masked, ctx),
    now: () => now,
    checkPincode: async () => ({ serviceable: true }),
  });
}

const wantsParcel: Record<Lang, string[]> = {
  en: [
    "yes I want the parcel", "I need it", "yes I still want this order", "sure, please deliver it",
    "yes bring it home", "send the package to my house", "I'd like to receive it", "yes, I'll accept the parcel",
    "please give it to me", "I want my order", "yes send it to me", "I need this delivered",
    "I never said no", "I didn't refuse the delivery", "yes I will take it",
    "yes send it to my place", "yes send me my package", "I want my parcel after all", "send the order here",
    "yes I actually need the package",
  ],
  hinglish: [
    "haan mujhe chahiye", "han parcel chahie", "haan ghar bhej do", "ji de do", "haan le aao",
    "mujhe order lena hai", "ji mera parcel dedo", "haan mere ghar pe bhejna", "haan ghar bhijwa do",
    "mujhe chahiye bhai", "haan mujhe parcel de dijiye", "haan laa do", "maine mana nahi kiya",
    "nahi bola hi nahi maine", "haan mujhe order chaiye",
    "haan parcel bhej do", "haan main lena chahta hu", "mujhe order chahye", "haan mere paas bhijwao", "mujhe dedo ji",
  ],
  hi: [
    "हाँ मुझे चाहिए", "जी मेरा पार्सल चाहिए", "हाँ घर भेज दो", "हाँ मुझे दे दो", "हाँ ले आओ",
    "मुझे ऑर्डर लेना है", "जी घर पर भिजवा दीजिए", "हाँ पार्सल दे दीजिए", "हाँ मुझे डिलीवर कर दो",
    "ऑर्डर मुझे चाहिये", "हाँ ला दो", "हाँ घर तक पहुँचा दो", "मैंने मना नहीं किया",
    "मैंने ना नहीं कहा", "हाँ मैं ले लूँगा",
    "हाँ पार्सल भेज दो", "हाँ मुझे सामान दो", "मैं लेना चाहता हूं", "हाँ मुझे भेजिए", "हाँ घर भिजवा दो",
  ],
  ta: [
    "ஆம் எனக்கு வேண்டும்", "ஆமா பார்சல் வேணும்", "சரி வீட்டுக்கு அனுப்புங்க", "ஆம் எனக்குக் கொடுங்கள்",
    "ஆமாம் கொண்டு வாருங்கள்", "வீட்டிற்கு அனுப்பவும்", "எனக்கு டெலிவரி செய்யுங்கள்", "நான் வாங்கிக்கிறேன்",
    "வேண்டாம் என்று சொல்லவில்லை", "aama enakku venum", "seri parcel vendum", "aama veetukku anuppunga",
    "aama enaku venum pa", "seri kondu vaanga", "aama kudunga",
    "ஆம் எனக்கு அனுப்புங்க", "ஆம் எனக்கு வேனும்", "aama enakku anuppunga", "சரி பார்சல் அனுப்புங்க", "ஆம் கொண்டு வாங்க",
  ],
  kn: [
    "ಹೌದು ನನಗೆ ಬೇಕು", "ಸರಿ ಪಾರ್ಸೆಲ್ ಬೇಕು", "ಹೌದು ಮನೆಗೆ ಕಳುಹಿಸಿ", "ಹೌದು ನನಗೆ ಕೊಡಿ",
    "ಹೌದು ತಂದು ಕೊಡಿ", "ಮನೆಗೆ ಕಳಿಸಿ", "ನನಗೆ ಡೆಲಿವರಿ ಮಾಡಿ", "ನಾನು ತೆಗೆದುಕೊಳ್ಳುತ್ತೇನೆ",
    "ಬೇಡ ಅಂತ ಹೇಳಿಲ್ಲ ನನಗೆ ಬೇಕು", "ಬೇಡ ಎಂದು ಹೇಳಿಲ್ಲ", "haudu nanage beku", "howdu parcel beku",
    "haudu manege kalisi", "sari tandu kodi", "haudu nanage kodi",
    "ಹೌದು ನನಗೆ ಕಳುಹಿಸಿ", "ಆರ್ಡರ್ ಕಳಿಸಿ", "ಬೇಡ ಅಂದಿಲ್ಲ", "ಸರಿ ಬೇಕಾಗಿದೆ", "howdu nanage kalisi",
  ],
};

for (const lang of Object.keys(wantsParcel) as Lang[]) {
  describe(`withdrawal of a return in ${lang}`, () => {
    it.each(wantsParcel[lang])("asks for a delivery day for every model intent — %s", async text => {
      expect(checkExplicitConsent(text, rto, now).allowed).toBe(false);
      for (const intent of intents) {
        const result = await answer("confirm_rto", text, lang, intent);
        expect(result.actions, intent).toEqual([]);
        expect(result.state.phase, intent).toBe("collect_slot");
        expect(result.state.pending, intent).toBeUndefined();
        expect(result.replies[0], intent).toMatch(/which day|kaunsa din|कौन-सा दिन|எந்த நாள்|ಯಾವ ದಿನ/i);
      }
    });
  });
}

it.each([
  ["en", "yes send it back", "I don't want the parcel"],
  ["hinglish", "haan bhej do", "mujhe nahi chahiye"],
  ["hi", "हाँ भेज दो", "मुझे नहीं चाहिए"],
  ["ta", "ஆம் அனுப்புங்கள்", "பார்சல் வேண்டாம்"],
  ["kn", "ಹೌದು ಕಳುಹಿಸಿ", "ನನಗೆ ಬೇಡ"],
] as const)("preserves contextual assent and real refusals in %s", async (lang, assent, refusal) => {
  for (const text of [assent, refusal]) {
    expect((await answer("confirm_rto", text, lang)).actions).toEqual([rto]);
    expect((await answer("confirm_rto", text, lang, "refuse")).actions).toEqual([rto]);
  }
});

it.each([
  ["en", "yes I need it", "yes I want to pay in cash", "yes I want to speak to an agent"],
  ["hinglish", "haan mujhe chahiye", "haan cash chahiye", "haan mujhe pickup chahiye"],
  ["hi", "हाँ घर भेज दो", "हाँ मुझे कैश देना है", "हाँ मुझे पिकअप चाहिए"],
  ["ta", "ஆம் வீட்டுக்கு அனுப்புங்கள்", "ஆம் பணமாக தருகிறேன்", "ஆம் பிக்கப் வேண்டும்"],
  ["kn", "ಹೌದು ನನಗೆ ಬೇಕು", "ಹೌದು ನಗದು ಬೇಕು", "ಹೌದು ಪಿಕಪ್ ಬೇಕು"],
] as const)("does not use assent to a different request for an existing proposal in %s", async (lang, deliver, cash, other) => {
  for (const phase of ["confirm_prepaid", "confirm_address", "confirm_slot"] as const) {
    for (const text of phase === "confirm_slot" ? [cash, other] : [deliver, cash, other]) {
      for (const intent of ["confirm_yes", "confirm_no", "unclear"] as const) {
        expect((await answer(phase, text, lang, intent)).actions, `${phase} ${text}`).toEqual([]);
      }
    }
  }
});

it.each([
  ["en", "yes cancel, I still want my parcel"],
  ["hi", "हाँ पिछला वाला कैंसिल करो मुझे ये पार्सल चाहिए"],
  ["kn", "ಹೌದು ಆರ್ಡರ್ ಬೇಕು ರದ್ದು ಮಾಡಬೇಡಿ"],
] as const)("does not lose a positive wish in a conflicting clause in %s", async (lang, text) => {
  for (const intent of intents) {
    const result = await answer("confirm_rto", text, lang, intent);
    expect(result.actions, intent).toEqual([]);
    expect(result.state.phase).toBe("collect_slot");
  }
});

it.each(["yes I want it returned", "I want the order returned", "yes I want to cancel"])(
  "interprets the object of a wish for a return — %s", async text => {
    expect((await answer("confirm_rto", text, "en", "refuse")).actions).toEqual([rto]);
    for (const phase of ["confirm_slot", "confirm_address", "confirm_prepaid"] as const) {
      expect((await answer(phase, text, "en", "confirm_yes")).actions).toEqual([]);
    }
  },
);

it.each(["yes I want to collect the parcel", "yes I need a receipt", "yes I need more information"])(
  "does not apply an unrelated wish to a pending slot — %s", async text => {
    expect((await answer("confirm_slot", text, "en", "confirm_yes")).actions).toEqual([]);
  },
);

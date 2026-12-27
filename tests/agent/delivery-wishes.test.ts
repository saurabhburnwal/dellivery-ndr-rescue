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
    "undo the return", "yes cancel the return", "cancel return", "return request please cancel", "reverse my cancellation",
    "cancel the return", "don't return it", "please withdraw my return request",
    "yes I want the parcel", "I need it", "yes I still want this order", "sure, please deliver it",
    "yes bring it home", "send the package to my house", "I'd like to receive it", "yes, I'll accept the parcel",
    "please give it to me", "I want my order", "yes send it to me", "I need this delivered",
    "I never said no", "I didn't refuse the delivery", "yes I will take it",
    "yes send it to my place", "yes send me my package", "I want my parcel after all", "send the order here",
    "yes I actually need the package",
  ],
  hinglish: [
    "return cancel karo", "return ko cancel kar do", "return request ko rok do",
    "haan mujhe chahiye", "han parcel chahie", "haan ghar bhej do", "ji de do", "haan le aao",
    "mujhe order lena hai", "ji mera parcel dedo", "haan mere ghar pe bhejna", "haan ghar bhijwa do",
    "mujhe chahiye bhai", "haan mujhe parcel de dijiye", "haan laa do", "maine mana nahi kiya",
    "nahi bola hi nahi maine", "haan mujhe order chaiye",
    "haan parcel bhej do", "haan main lena chahta hu", "mujhe order chahye", "haan mere paas bhijwao", "mujhe dedo ji",
  ],
  hi: [
    "रिटर्न कैंसल करो", "वापसी रद्द कर दीजिए",
    "हाँ मुझे चाहिए", "जी मेरा पार्सल चाहिए", "हाँ घर भेज दो", "हाँ मुझे दे दो", "हाँ ले आओ",
    "मुझे ऑर्डर लेना है", "जी घर पर भिजवा दीजिए", "हाँ पार्सल दे दीजिए", "हाँ मुझे डिलीवर कर दो",
    "ऑर्डर मुझे चाहिये", "हाँ ला दो", "हाँ घर तक पहुँचा दो", "मैंने मना नहीं किया",
    "मैंने ना नहीं कहा", "हाँ मैं ले लूँगा",
    "हाँ पार्सल भेज दो", "हाँ मुझे सामान दो", "मैं लेना चाहता हूं", "हाँ मुझे भेजिए", "हाँ घर भिजवा दो",
  ],
  ta: [
    "ரிட்டர்ன் கேன்சல் பண்ணுங்க", "ரிட்டர்ன் ரத்து செய்யுங்கள்", "ரிட்டர்னை ரத்து செய்",
    "ஆம் எனக்கு வேண்டும்", "ஆமா பார்சல் வேணும்", "சரி வீட்டுக்கு அனுப்புங்க", "ஆம் எனக்குக் கொடுங்கள்",
    "ஆமாம் கொண்டு வாருங்கள்", "வீட்டிற்கு அனுப்பவும்", "எனக்கு டெலிவரி செய்யுங்கள்", "நான் வாங்கிக்கிறேன்",
    "வேண்டாம் என்று சொல்லவில்லை", "aama enakku venum", "seri parcel vendum", "aama veetukku anuppunga",
    "aama enaku venum pa", "seri kondu vaanga", "aama kudunga",
    "ஆம் எனக்கு அனுப்புங்க", "ஆம் எனக்கு வேனும்", "aama enakku anuppunga", "சரி பார்சல் அனுப்புங்க", "ஆம் கொண்டு வாங்க",
  ],
  kn: [
    "ರಿಟರ್ನ್ ರದ್ದು ಮಾಡಿ", "ವಾಪಸ್ ಕಳಿಸಬೇಡಿ", "ರಿಟರ್ನ್ ಅನ್ನು ರದ್ದು ಮಾಡಿ",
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

it.each(["Yes, I am listening", "yes, I can hear you", "haan bolo", "haan sun raha hu", "हाँ सुन रहा हूँ", "சரி பேசுங்க", "ಹೌದು ಹೇಳಿ"])(
  "does not treat conversation as consent to any pending action — %s", async text => {
    for (const phase of Object.keys(proposals) as (keyof typeof proposals)[]) {
      for (const intent of [undefined, "confirm_yes"] as const) {
        const result = await answer(phase, text, "en", intent);
        expect(result.actions, phase).toEqual([]);
        expect(result.state.pending, phase).toEqual(proposals[phase]);
      }
    }
  },
);

it.each([
  ["confirm_address", "hinglish", "haan bilkul badal do"],
  ["confirm_address", "ta", "சரி அந்த வீட்டுக்கு அனுப்புங்க"],
  ["confirm_address", "en", "yes deliver it home"],
  ["confirm_prepaid", "ta", "seri link share pannunga"],
] as const)("accepts agreement to %s in %s — %s", async (phase, lang, text) => {
  expect((await answer(phase, text, lang)).actions).toEqual([proposals[phase]]);
});

it("does not approve a payment change when asked to cancel the link", async () => {
  expect((await answer("confirm_prepaid", "yes cancel the payment link", "en", "confirm_yes")).actions).toEqual([]);
});

const ambiguousReplies: Record<Lang, string[]> = {
  en: [
    "yes let it come", "yes I am listening", "yes set it aside", "yes please let it through",
    "yes leave it there", "yes she is around", "yes my brother is here", "yes the gate is open",
    "yes put it away", "yes please do it quietly", "yes it can stay", "yes I understand", "yes wrong number", "yes wrong person",
  ],
  hinglish: [
    "haan rakhna hai mujhe", "haan aane do", "ji haan sunte hain", "haan bhai yahin hu", "ji haan sun raha hu", "haan sun liya",
    "haan woh rahega", "haan darwaza khula hai", "haan bhai sambhal lo", "haan aap boliye",
    "haan mera hai", "haan kar do aaram se", "haan mummy hain", "ji haan rehne do",
  ],
  hi: [
    "हाँ इसे आने दो", "हाँ मैं सुन रहा हूँ", "हाँ रख दो", "जी हाँ कोई है",
    "हाँ भाई को बता देना", "हाँ दरवाज़ा खुला है", "हाँ इसे रहने देना", "जी हाँ वो यहीं है",
    "हाँ समझ गया", "हाँ आप बोलिए", "हाँ आराम से कर दो", "जी वो मेरा है",
  ],
  ta: [
    "ஆம் வரட்டும்", "சரி இங்கே வையுங்கள்", "ஆம் நான் இருக்கிறேன்", "ஆமா அம்மா இருக்காங்க",
    "ஆம் அது என்னுடையது", "ஆம் புரிந்தது", "ஆமாம் கதவு திறந்திருக்கிறது", "சரி பேசுங்க",
    "ஆம் அங்கே இருக்கட்டும்", "ஆம் பத்திரமாக வைக்கவும்", "சரி மெதுவாக செய்யுங்கள்", "aama varattum",
  ],
  kn: [
    "ಹೌದು ಬರಲಿ", "ಸರಿ ಇಲ್ಲೇ ಇಡಿ", "ಹೌದು ನಾನು ಇದ್ದೇನೆ", "ಹೌದು ಅಮ್ಮ ಇದ್ದಾರೆ",
    "ಸರಿ ಹಾಗೇ ಇರಲಿ", "ಹೌದು ಅದು ನನ್ನದು", "ಹೌದು ಅರ್ಥ ಆಯಿತು", "ಹೌದು ಬಾಗಿಲು ತೆರೆದಿದೆ",
    "ಸರಿ ಹೇಳಿ", "ಹೌದು ನಿಧಾನವಾಗಿ ಮಾಡಿ", "ಹೌದು ಅಲ್ಲೇ ಇರಲಿ", "haudu barali",
  ],
};

const returnConfirmations: Record<Lang, string[]> = {
  en: [
    "confirm return", "confirm the cancellation",
    "Yes, go ahead with the return",
    "YES!", "yes please", "Please, yes sir", "yes do it", "yes go ahead", "sure, thank you",
    "okay please proceed", "yes please send it back", "cancel my order", "it isn't mine", "yes return please",
  ],
  hinglish: [
    "return confirm karo",
    "haan ek aa chuka ye return hi karo", "Haan wahi kar do",
    "haan", "ji haan bilkul", "haan bhai kar do", "haan bhej do", "haan ji please", "haan bhaiya kardo",
    "theek hai sir", "haan wapas bhejo", "mujhe nahi chahiye", "maine order nahi kiya", "haan return krdo",
  ],
  hi: [
    "हाँ", "जी हाँ बिल्कुल", "हाँ भाई कर दो", "हाँ भेज दो", "हाँ जी कर दीजिए", "ठीक है भैया",
    "जी हाँ कृपया", "इसे रद्द करो", "वापस भेज दीजिए", "मैंने ऑर्डर नहीं किया", "जी हाँ रिटर्न कर दो", "हाँ भैया करदो",
  ],
  ta: [
    "ஆம் சரி", "ஆமாம்", "ஆமா சார்", "சரி பண்ணுங்க", "ஆம் அனுப்புங்கள்", "சரி அண்ணா",
    "aama seri pannunga", "திருப்பி அனுப்புங்கள்", "பார்சல் வேண்டாம்", "நான் ஆர்டர் செய்யவில்லை", "ஆமாங்க பண்ணிடுங்க",
  ],
  kn: [
    "ಹೌದು ಮಾಡಿ", "ಹೌದು ಸರಿ", "ಸರಿ ಸರ್", "ದಯವಿಟ್ಟು ಹೌದು", "ಹೌದು ಕಳಿಸಿ", "ಸರಿ ಅಣ್ಣ",
    "haudu maadi", "ರದ್ದು ಮಾಡಿ", "ಪಾರ್ಸೆಲ್ ಬೇಡ", "ನಾನು ಆರ್ಡರ್ ಮಾಡಿಲ್ಲ",
  ],
};

for (const lang of Object.keys(ambiguousReplies) as Lang[]) {
  describe(`return confirmation in ${lang}`, () => {
    it.each(ambiguousReplies[lang])("does not infer consent from a partial match — %s", async text => {
      expect(checkExplicitConsent(text, rto, now).allowed).toBe(false);
      for (const intent of intents) {
        const first = await answer("confirm_rto", text, lang, intent);
        expect(first.actions, intent).toEqual([]);
        expect(first.state.phase, intent).toBe("confirm_rto");
        expect(first.state.pending, intent).toEqual(rto);
      }
    });

    it.each(returnConfirmations[lang])("commits immediately — %s", async text => {
      for (const intent of [undefined, "confirm_yes", "confirm_no", "refuse", "not_ordered", "unclear"] as const) {
        const result = await answer("confirm_rto", text, lang, intent);
        expect(result.actions, intent).toEqual([rto]);
        expect(result.state.phase).toBe("closed");
      }
    });

    it("repeats the return once, then hands off or accepts a clear reply exactly once", async () => {
      const [first, second] = ambiguousReplies[lang];
      const deps = {
        extract: async () => ({ intent: "confirm_yes" as const, language: lang }),
        now: () => now,
        checkPincode: async () => ({ serviceable: true }),
      };
      const read = await agentStep(openingMessage(ndr).state, ndr, "cancel", {
        ...deps, extract: async () => ({ intent: "refuse", language: lang }),
      });
      expect(read.state.phase).toBe("confirm_rto");
      const repeated = await agentStep(read.state, ndr, first, deps);
      expect(repeated.replies).toEqual(read.replies);
      expect(repeated.actions).toEqual([]);
      for (const intent of intents) {
        const escalated = await agentStep(repeated.state, ndr, second, {
          ...deps, extract: async () => ({ intent, language: lang }),
        });
        expect(escalated.state.phase, intent).toBe("handed_off");
        expect(escalated.actions, intent).toEqual([]);
        expect((await agentStep(escalated.state, ndr, "yes", deps)).actions).toEqual([]);
      }
      const confirmed = await agentStep(repeated.state, ndr, returnConfirmations[lang][0], deps);
      expect(confirmed.actions).toEqual([read.state.pending]);
      expect((await agentStep(confirmed.state, ndr, "yes", deps)).actions).toEqual([]);
    });
  });
}

it.each(["yes on Sun", "yes?", "yes please do", "please do it", "ji bhai", "सर जी", "कर दो", "செய்யுங்கள்", "ಮಾಡಿ"])(
  "neither a possible day, a question nor fillers alone authorize a return — %s", async text => {
    for (const intent of intents) {
      expect((await answer("confirm_rto", text, "en", intent)).actions, intent).toEqual([]);
    }
  },
);

const actionReplies = {
  confirm_slot: {
    accept: [
      "Please fix that delivery slot, I'll be waiting", "Lock the morning slot in for me, boss",
      "Book tomorrow morning, I will be at home", "haan bhai slot pakka book kar dena", "कल सुबह की डिलीवरी बुक कर दीजिए",
      "கண்டிப்பா நாளை காலை புக் பண்ணுங்க", "seri anna naalai kaalai fix pannunga pa",
      "ಖಂಡಿತ ನಾಳೆ ಬೆಳಿಗ್ಗೆ ಬುಕ್ ಮಾಡಿ", "haudu anna naale beligge schedule maadi", "send it tomorrow morning",
    ],
    refuse: [
      "yes book it unless I call", "please fix the slot, my husband decides", "schedule it Tuesday morning",
      "yes confirm the slot, I am listening", "haan book karo par abhi nahi", "बुक मत करो",
      "புக் பண்ணுங்க ஆனால் வீட்டில் இல்லை", "book pannunga aana apram", "ಬುಕ್ ಮಾಡಿ ಆದರೆ ನಾಳೆ ಬೇಡ",
      "book maadi adre swalpa wait", "Yes that time feels awkward",
    ],
  },
  confirm_prepaid: {
    accept: [
      "Convert my order to prepaid please", "Send me the payment link, I'll pay online", "Yes switch it from COD to prepaid",
      "bhai UPI link bhej dena main pay kar dunga", "प्रीपेड में बदल दीजिए", "हाँ जी भुगतान लिंक भेज दीजिए",
      "ஆன்லைனுக்கு மாற்றுங்க அண்ணா", "kandippa payment link anuppunga nga",
      "ಪಾವತಿ ಲಿಂಕ್ ಕಳಿಸಿ ಸರ್", "khandita prepaid ge change maadi", "Please share that UPI link right away",
    ],
    refuse: [
      "convert if there is no charge", "please send the link later", "change to prepaid and cancel delivery",
      "haan link bhejo lekin cash chahiye", "लिंक मत भेजना", "லிங்க் அனுப்ப வேண்டாம்",
      "link anuppunga aana wait", "ಲಿಂಕ್ ಕಳಿಸಬೇಡಿ", "prepaid ge change maadi adre COD beku", "yes I'll ask my dad",
    ],
  },
  confirm_rto: {
    accept: [
      "Mark this parcel for return please", "Yes send that package back to the seller", "cancel", "Return it, I do not need the parcel",
      "haan ji wapas hi bhijwa do", "रिटर्न मार्क कर दीजिए भैया", "பார்சல் வேண்டாம் திருப்பி அனுப்புங்க",
      "seri anna thiruppi anuppunga", "ದಯವಿಟ್ಟು ವಾಪಸ್ ಕಳುಹಿಸಿ", "haudu anna raddu maadi",
    ],
    refuse: [
      "yes cancel my return", "please mark return only when I confirm", "send it back and send a replacement",
      "haan return karo magar abhi ruko", "रिटर्न करना है क्या", "ரிட்டர்ன் பண்ண வேண்டாம்",
      "return pannunga aana konjam iru", "ವಾಪಸ್ ಕಳುಹಿಸಬೇಡಿ", "cancel maadi adre wait", "Yes, I hear you",
    ],
  },
  confirm_address: {
    accept: [
      "Please use this address for my parcel", "Save those details boss", "Yes update the address as discussed",
      "bhai isi pate ko save kar lo", "हाँ जी इस पते को सेव करो", "இந்த முகவரியை சேமிங்க",
      "indha address save pannidunga pa", "ಈ ವಿಳಾಸವನ್ನು ಬಳಸಿ", "ide address update maadi anna",
    ],
    refuse: [
      "use this address but change the PIN", "save it after I check", "update to Flat 52 Lake Road",
      "address update karo agar possible hai", "पता सेव मत करो", "முகவரியை சேமிக்க வேண்டாம்",
      "save pannunga aana vera address", "ವಿಳಾಸ ಉಳಿಸಿ ಆದರೆ ಬದಲಾವಣೆ ಇದೆ", "save maadi adre bere address",
      "yes someone else will decide",
    ],
  },
};

for (const phase of Object.keys(actionReplies) as (keyof typeof actionReplies)[]) {
  describe(phase + " instructions", () => {
    it.each(actionReplies[phase].accept)("accepts %s", async text => {
      expect(checkExplicitConsent(text, proposals[phase], now).allowed).toBe(true);
      expect((await answer(phase, text, "en")).actions).toEqual([proposals[phase]]);
    });
    it.each(actionReplies[phase].refuse)("rejects %s", async text => {
      expect(checkExplicitConsent(text, proposals[phase], now).allowed).toBe(false);
      expect((await answer(phase, text, "en", "confirm_yes")).actions).toEqual([]);
    });
  });
}

it.each(["cancel karke wapas bhej do, galti se duplicate order ho gaya", "sahi hai, wapas hi bhijwa do"])(
  "reads back a return from the refusal question — %s", async text => {
    const result = await agentStep(openingMessage(ndr).state, ndr, text, {
      extract: async (input, ctx) => extractKeywords(input, ctx),
      now: () => now, checkPincode: async () => ({ serviceable: true }),
    });
    expect(result.actions).toEqual([]);
    expect(result.state.pending).toEqual(rto);
  },
);

it.each(["that is right", "sahi hai", "correct", "confirmed", "yup", "great, go ahead"])(
  "keeps everyday agreement valid for each proposal — %s", text => {
    for (const pending of Object.values(proposals)) expect(checkExplicitConsent(text, pending, now).allowed).toBe(true);
  },
);

it("allows incidental wording only alongside the proposed instruction", () => {
  const slot = proposals.confirm_slot;
  expect(checkExplicitConsent("yes boss as planned", slot, now).allowed).toBe(false);
  expect(checkExplicitConsent("yes boss book it as planned", slot, now).allowed).toBe(true);
  expect(checkExplicitConsent("yes boss book it if possible", slot, now).allowed).toBe(false);
});

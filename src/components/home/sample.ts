import {
  addressDoneText, confirmAddressText, confirmReattemptText, reattemptDoneText,
} from "@/lib/agent/templates";
import type { Lang, ReasonCode } from "@/lib/agent/types";

const scenarios = [
  ["CUSTOMER_NOT_REACHABLE", "Not at home"],
  ["ADDRESS_ISSUE", "Wrong address"],
  ["CUSTOMER_REFUSED", "Refused"],
] as const satisfies readonly [ReasonCode, string][];

const languages = [
  ["en", "English"], ["hinglish", "Hinglish"], ["hi", "हिन्दी"], ["ta", "தமிழ்"], ["kn", "ಕನ್ನಡ"],
] as const satisfies readonly [Lang, string][];

type Scenario = typeof scenarios[number][0];

// Shorten the openings to leave out the brand, tracking number and amount.
const copy = {
  en: {
    missed: "Hi! We missed you for your order. Which day (next 3 days, except Sunday) and time (morning, afternoon, or evening) works to deliver it?",
    slot: "Monday morning, please.",
    refused: "Your order was marked refused at the door. What went wrong? Would you still like us to deliver it, or should we cancel and return it?",
    retry: "The timing was bad. Please try again on Monday morning.",
    missing: "Our rider couldn't find the address. Please share your house/flat & street, a nearby landmark, and your 6-digit pincode.",
    address: { line1: "12 Lake Road", landmark: "near the park", city: "Pune" },
    day: "Monday", yes: "Yes",
  },
  hinglish: {
    missed: "Hi! Aapke order ke liye aapse sampark nahi ho paya. Agle 3 din mein (Sunday chhodkar) kaunsa din aur samay (subah, dopahar, ya shaam) theek rahega?",
    slot: "Monday subah theek rahega.",
    refused: "Aapka order delivery par refuse mark hua hai. Kya hua tha? Kya aap phir se delivery chahenge, ya ise cancel karke wapas bhej dein?",
    retry: "Time theek nahi tha. Monday subah phir se delivery kar dijiye.",
    missing: "Aapke order ka address rider ko nahi mil paya. Please apna house/flat aur street, paas ka landmark, aur 6-digit pincode bhej dijiye.",
    address: { line1: "12 Lake Road", landmark: "park ke paas", city: "Pune" },
    day: "Monday", yes: "Haan",
  },
  hi: {
    missed: "नमस्ते! आपके ऑर्डर के लिए आपसे संपर्क नहीं हो सका। अगले 3 दिनों में (रविवार छोड़कर) कौन-सा दिन और समय (सुबह, दोपहर या शाम) ठीक रहेगा?",
    slot: "सोमवार सुबह ठीक रहेगा।",
    refused: "आपका ऑर्डर डिलीवरी पर अस्वीकार किया गया था। क्या वजह थी? क्या आप दोबारा डिलीवरी चाहते हैं, या इसे रद्द करके वापस भेज दें?",
    retry: "समय ठीक नहीं था। सोमवार सुबह फिर से डिलीवरी कर दीजिए।",
    missing: "हमारे राइडर को आपके ऑर्डर का पता नहीं मिल सका। कृपया मकान/फ्लैट व गली, पास का लैंडमार्क और 6 अंकों का पिनकोड भेजें।",
    address: { line1: "12 लेक रोड", landmark: "पार्क के पास", city: "पुणे" },
    day: "सोमवार", yes: "हाँ",
  },
  ta: {
    missed: "வணக்கம்! உங்கள் ஆர்டர் டெலிவரிக்கு உங்களைத் தொடர்பு கொள்ள முடியவில்லை. அடுத்த 3 நாட்களில் (ஞாயிறு தவிர) எந்த நாள் மற்றும் நேரம் (காலை, மதியம் அல்லது மாலை) வசதி?",
    slot: "திங்கள் காலை வசதியாக இருக்கும்.",
    refused: "உங்கள் ஆர்டர் டெலிவரியில் மறுக்கப்பட்டது எனப் பதிவாகியுள்ளது. என்ன காரணம்? மீண்டும் டெலிவரி செய்யலாமா, அல்லது ரத்து செய்து திருப்பி அனுப்பலாமா?",
    retry: "நேரம் சரியில்லை. திங்கள் காலை மீண்டும் டெலிவரி செய்யுங்கள்.",
    missing: "உங்கள் ஆர்டர் முகவரியை எங்கள் டெலிவரி நபரால் கண்டுபிடிக்க முடியவில்லை. வீடு/தெரு முகவரி, அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடை அனுப்பவும்.",
    address: { line1: "12 லேக் ரோடு", landmark: "பூங்கா அருகில்", city: "புனே" },
    day: "திங்கள்", yes: "ஆம்",
  },
  kn: {
    missed: "ಹಾಯ್! ನಿಮ್ಮ ಆರ್ಡರ್ ಡೆಲಿವರಿಗಾಗಿ ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸಲು ಆಗಲಿಲ್ಲ. ಮುಂದಿನ 3 ದಿನಗಳಲ್ಲಿ (ಭಾನುವಾರ ಹೊರತುಪಡಿಸಿ) ಯಾವ ದಿನ ಮತ್ತು ಸಮಯ (ಬೆಳಿಗ್ಗೆ, ಮಧ್ಯಾಹ್ನ ಅಥವಾ ಸಂಜೆ) ಸೂಕ್ತ?",
    slot: "ಸೋಮವಾರ ಬೆಳಿಗ್ಗೆ ಸೂಕ್ತ.",
    refused: "ನಿಮ್ಮ ಆರ್ಡರ್ ಡೆಲಿವರಿಯಲ್ಲಿ ನಿರಾಕರಿಸಲಾಗಿದೆ ಎಂದು ದಾಖಲಾಗಿದೆ. ಕಾರಣವೇನು? ಮತ್ತೆ ಡೆಲಿವರಿ ಮಾಡಬೇಕೇ, ಅಥವಾ ರದ್ದು ಮಾಡಿ ವಾಪಸ್ ಕಳುಹಿಸಬೇಕೇ?",
    retry: "ಸಮಯ ಸರಿಯಾಗಿರಲಿಲ್ಲ. ಸೋಮವಾರ ಬೆಳಿಗ್ಗೆ ಮತ್ತೆ ಡೆಲಿವರಿ ಮಾಡಿ.",
    missing: "ನಿಮ್ಮ ಆರ್ಡರ್ ವಿಳಾಸ ನಮ್ಮ ರೈಡರ್‌ಗೆ ಸಿಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮನೆ/ರಸ್ತೆ ವಿಳಾಸ, ಹತ್ತಿರದ ಗುರುತು ಮತ್ತು 6 ಅಂಕಿಯ ಪಿನ್‌ಕೋಡ್ ಕಳುಹಿಸಿ.",
    address: { line1: "12 ಲೇಕ್ ರಸ್ತೆ", landmark: "ಪಾರ್ಕ್ ಹತ್ತಿರ", city: "ಪುಣೆ" },
    day: "ಸೋಮವಾರ", yes: "ಹೌದು",
  },
};

function conversation(reason: Scenario, lang: Lang) {
  const words = copy[lang];
  const address = { ...words.address, pincode: "411001" };
  const refused = reason === "CUSTOMER_REFUSED";
  const correction = reason === "ADDRESS_ISSUE";
  const opening = refused ? words.refused : words.missed;
  const reply = refused ? words.retry : words.slot;

  return [
    { role: "agent", text: correction ? words.missing : opening },
    { role: "customer", text: correction ? `${address.line1}, ${address.landmark}, ${address.city} - ${address.pincode}` : reply },
    { role: "agent", text: correction
      ? confirmAddressText(lang, address, "friendly")
      : confirmReattemptText(lang, words.day, "morning", "friendly") },
    { role: "customer", text: words.yes },
    { role: "agent", text: correction
      ? addressDoneText(lang, address, "friendly")
      : reattemptDoneText(lang, words.day, "morning", "friendly") },
  ] as const;
}

// Build the scripts on the server so the agent's policy code stays out of the browser.
export const samples = scenarios.map(([reason, label]) => ({
  reason, label,
  conversations: languages.map(([language, name]) => ({
    language, name, messages: conversation(reason, language),
  })),
}));

export type Samples = typeof samples;

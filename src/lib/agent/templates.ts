import type {
  AgentState,
  BrandConfig,
  Lang,
  NdrContext,
  Phase,
  Slot,
} from "./types";

type Tone = BrandConfig["tone"];

const SLOT_LABEL: Record<Lang, Record<Slot, string>> = {
  en: { morning: "morning", afternoon: "afternoon", evening: "evening" },
  hinglish: { morning: "subah", afternoon: "dopahar", evening: "shaam" },
  hi: { morning: "सुबह", afternoon: "दोपहर", evening: "शाम" },
  ta: { morning: "காலை", afternoon: "மதியம்", evening: "மாலை" },
  kn: { morning: "ಬೆಳಿಗ್ಗೆ", afternoon: "ಮಧ್ಯಾಹ್ನ", evening: "ಸಂಜೆ" },
};

export function slotLabel(lang: Lang, slot: Slot): string {
  return SLOT_LABEL[lang][slot];
}

function greeting(lang: Lang, firstName: string | undefined, tone: Tone): string {
  const name = firstName ? ` ${firstName}` : "";
  if (tone === "formal") {
    switch (lang) {
      case "en":
        return `Hello${name},`;
      case "hinglish":
        return `Namaste${name},`;
      case "hi":
        return `नमस्ते${name},`;
      case "ta":
        return `வணக்கம்${name},`;
      case "kn":
        return `ನಮಸ್ಕಾರ${name},`;
    }
  }
  switch (lang) {
    case "en":
      return `Hi${name}!`;
    case "hinglish":
      return `Hi${name}!`;
    case "hi":
      return `नमस्ते${name}!`;
    case "ta":
      return `வணக்கம்${name}!`;
    case "kn":
      return `ಹಾಯ್${name}!`;
  }
}

export function openingText(
  ndr: NdrContext,
  lang: Lang,
  brand?: BrandConfig,
): string {
  const tone: Tone = brand?.tone ?? "friendly";
  const hi = greeting(lang, ndr.firstName, tone);
  const { brand: b, awb, codAmount } = ndr;

  switch (ndr.reasonCode) {
    case "CUSTOMER_NOT_REACHABLE":
      switch (lang) {
        case "en":
          return `${hi} We missed reaching you for your ${b} order (${awb}). Which day (within next 3 days, except Sunday) and time slot (morning/afternoon/evening) works for re-delivery?`;
        case "hinglish":
          return `${hi} Aapke ${b} order (${awb}) ki delivery ke liye call connect nahi ho paya. Agle 3 din mein (Sunday chhodkar) kaunsa din aur slot (subah/dopahar/shaam) theek rahega?`;
        case "hi":
          return `${hi} आपके ${b} ऑर्डर (${awb}) की डिलीवरी के लिए संपर्क नहीं हो सका। अगले 3 दिनों में (रविवार छोड़कर) कौन-सा दिन और समय (सुबह/दोपहर/शाम) ठीक रहेगा?`;
        case "ta":
          return `${hi} உங்கள் ${b} ஆர்டர் (${awb}) டெலிவரிக்காக தொடர்பு கொள்ள முடியவில்லை. அடுத்த 3 நாட்களில் (ஞாயிறு தவிர) எந்த நாள் மற்றும் நேரம் (காலை/மதியம்/மாலை) வசதியாக இருக்கும்?`;
        case "kn":
          return `${hi} ನಿಮ್ಮ ${b} ಆರ್ಡರ್ (${awb}) ಡೆಲಿವರಿಗಾಗಿ ಸಂಪರ್ಕಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ಮುಂದಿನ 3 ದಿನಗಳಲ್ಲಿ (ಭಾನುವಾರ ಹೊರತುಪಡಿಸಿ) ಯಾವ ದಿನ ಮತ್ತು ಸಮಯ (ಬೆಳಿಗ್ಗೆ/ಮಧ್ಯಾಹ್ನ/ಸಂಜೆ) ಸೂಕ್ತ?`;
      }

    case "FUTURE_DELIVERY_REQUESTED":
      switch (lang) {
        case "en":
          return `${hi} Your ${b} order (${awb}) was held as you requested a later delivery. Which day (within next 3 days, except Sunday) and slot (morning/afternoon/evening) works best?`;
        case "hinglish":
          return `${hi} Aapke ${b} order (${awb}) ke liye aapne baad ki delivery boli thi. Agle 3 din mein (Sunday chhodkar) kaunsa din aur slot (subah/dopahar/shaam) theek rahega?`;
        case "hi":
          return `${hi} आपके ${b} ऑर्डर (${awb}) के लिए आपने बाद की डिलीवरी मांगी थी। अगले 3 दिनों में (रविवार छोड़कर) कौन-सा दिन और समय (सुबह/दोपहर/शाम) ठीक रहेगा?`;
        case "ta":
          return `${hi} உங்கள் ${b} ஆர்டர் (${awb}) பின்னர் டெலிவரி செய்யக் கோரப்பட்டது. அடுத்த 3 நாட்களில் (ஞாயிறு தவிர) எந்த நாள் மற்றும் நேரம் (காலை/மதியம்/மாலை) வசதியாக இருக்கும்?`;
        case "kn":
          return `${hi} ನಿಮ್ಮ ${b} ಆರ್ಡರ್ (${awb}) ನಂತರ ಡೆಲಿವರಿ ಮಾಡಲು ಕೋರಲಾಗಿದೆ. ಮುಂದಿನ 3 ದಿನಗಳಲ್ಲಿ (ಭಾನುವಾರ ಹೊರತುಪಡಿಸಿ) ಯಾವ ದಿನ ಮತ್ತು ಸಮಯ (ಬೆಳಿಗ್ಗೆ/ಮಧ್ಯಾಹ್ನ/ಸಂಜೆ) ಸೂಕ್ತ?`;
      }

    case "ADDRESS_ISSUE":
      switch (lang) {
        case "en":
          return `${hi} Our rider couldn't locate the address for your ${b} order (${awb}). Please share your house/flat & street, nearest landmark, and 6-digit pincode.`;
        case "hinglish":
          return `${hi} Aapke ${b} order (${awb}) ka address nahi mil paya. Please apna house/flat aur street, paas ka landmark, aur 6-digit pincode bhej dijiye.`;
        case "hi":
          return `${hi} आपके ${b} ऑर्डर (${awb}) का पता नहीं मिल सका। कृपया मकान/फ्लैट व गली, पास का लैंडमार्क और 6 अंकों का पिनकोड भेजें।`;
        case "ta":
          return `${hi} உங்கள் ${b} ஆர்டர் (${awb}) முகவரியை கண்டுபிடிக்க முடியவில்லை. தயவுசெய்து வீடு/தெரு முகவரி, அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடை அனுப்பவும்.`;
        case "kn":
          return `${hi} ನಿಮ್ಮ ${b} ಆರ್ಡರ್ (${awb}) ವಿಳಾಸ ಸಿಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮನೆ/ರಸ್ತೆ ವಿಳಾಸ, ಹತ್ತಿರದ ಗುರುತು (ಲ್ಯಾಂಡ್‌ಮಾರ್ಕ್) ಮತ್ತು 6 ಅಂಕಿಯ ಪಿನ್‌ಕೋಡ್ ಕಳುಹಿಸಿ.`;
      }

    case "COD_NOT_READY":
      switch (lang) {
        case "en":
          return `${hi} Delivery for your ${b} order (${awb}, COD ₹${codAmount}) was missed as cash wasn't ready. Would you like to switch to prepaid online payment (payment link will come from the TMS), or reschedule COD?`;
        case "hinglish":
          return `${hi} Aapke ${b} order (${awb}, COD ₹${codAmount}) ke liye cash ready nahi tha. Kya aap online prepaid pay karna chahenge (payment link TMS se aayega), ya COD re-attempt schedule karein?`;
        case "hi":
          return `${hi} आपके ${b} ऑर्डर (${awb}, COD ₹${codAmount}) के समय नकद उपलब्ध नहीं था। क्या आप ऑनलाइन प्रीपेड भुगतान करना चाहेंगे (पेमेंट लिंक TMS से आएगा), या COD री-डिलीवरी शेड्यूल करें?`;
        case "ta":
          return `${hi} உங்கள் ${b} ஆர்டர் (${awb}, COD ₹${codAmount}) டெலிவரிக்கு பணம் தயாராக இல்லை. ஆன்லைன் ப்ரீபெய்டு கட்டணத்திற்கு மாற விரும்புகிறீர்களா (கட்டண இணைப்பு TMS இலிருந்து வரும்), அல்லது COD மறு-டெலிவரி திட்டமிடலாமா?`;
        case "kn":
          return `${hi} ನಿಮ್ಮ ${b} ಆರ್ಡರ್ (${awb}, COD ₹${codAmount}) ಡೆಲಿವರಿಗೆ ನಗದು ಸಿದ್ಧವಿರಲಿಲ್ಲ. ಆನ್‌ಲೈನ್ ಪ್ರೀಪೇಯ್ಡ್ ಪಾವತಿಗೆ ಬದಲಾಯಿಸಬೇಕೇ (ಪಾವತಿ ಲಿಂಕ್ TMS ನಿಂದ ಬರುತ್ತದೆ), ಅಥವಾ COD ಮರು-ಡೆಲಿವರಿ ನಿಗದಿಪಡಿಸೋಣವೇ?`;
      }

    case "CUSTOMER_REFUSED":
      switch (lang) {
        case "en":
          return `${hi} Your ${b} order (${awb}, ₹${codAmount}) was marked refused at delivery. Just checking — would you still like us to re-attempt delivery, or should we cancel and return it to ${b}?`;
        case "hinglish":
          return `${hi} Aapka ${b} order (${awb}, ₹${codAmount}) delivery par refuse mark hua hai. Confirm karna tha — kya aap re-attempt chahenge, ya order cancel karke ${b} ko wapas bhej dein?`;
        case "hi":
          return `${hi} आपका ${b} ऑर्डर (${awb}, ₹${codAmount}) डिलीवरी पर अस्वीकार किया गया था। कृपया बताएं — क्या आप दोबारा डिलीवरी चाहते हैं, या इसे रद्द कर ${b} को वापस भेज दें?`;
        case "ta":
          return `${hi} உங்கள் ${b} ஆர்டர் (${awb}, ₹${codAmount}) டெலிவரியில் மறுக்கப்பட்டது என பதிவாகியுள்ளது. மீண்டும் டெலிவரி செய்யலாமா, அல்லது ரத்து செய்து ${b}-க்கு திருப்பி அனுப்பலாமா?`;
        case "kn":
          return `${hi} ನಿಮ್ಮ ${b} ಆರ್ಡರ್ (${awb}, ₹${codAmount}) ಡೆಲಿವರಿಯಲ್ಲಿ ನಿರಾಕರಿಸಲಾಗಿದೆ ಎಂದು ದಾಖಲಾಗಿದೆ. ಮತ್ತೆ ಡೆಲಿವರಿ ಪ್ರಯತ್ನಿಸಬೇಕೇ, ಅಥವಾ ರದ್ದು ಮಾಡಿ ${b} ಗೆ ವಾಪಸ್ ಕಳುಹಿಸಬೇಕೇ?`;
      }
  }
}

export function askSlotText(lang: Lang, allowedDates: string[], _tone: Tone): string {
  const dates = allowedDates.join(", ");
  switch (lang) {
    case "en":
      return `Please share your preferred date (${dates}) and slot (morning/afternoon/evening).`;
    case "hinglish":
      return `Please apni preferred date (${dates}) aur slot (subah/dopahar/shaam) bataiye.`;
    case "hi":
      return `कृपया अपनी पसंदीदा तारीख (${dates}) और समय (सुबह/दोपहर/शाम) बताएं।`;
    case "ta":
      return `தயவுசெய்து விருப்பமான தேதி (${dates}) மற்றும் நேரம் (காலை/மதியம்/மாலை) தெரிவிக்கவும்.`;
    case "kn":
      return `ದಯವಿಟ್ಟು ನಿಮಗೆ ಸೂಕ್ತವಾದ ದಿನಾಂಕ (${dates}) ಮತ್ತು ಸಮಯ (ಬೆಳಿಗ್ಗೆ/ಮಧ್ಯಾಹ್ನ/ಸಂಜೆ) ತಿಳಿಸಿ.`;
  }
}

export function askDayOnlyText(
  lang: Lang,
  slot: Slot,
  allowedDates: string[],
  _tone: Tone,
): string {
  const s = slotLabel(lang, slot);
  const dates = allowedDates.join(", ");
  switch (lang) {
    case "en":
      return `Got it, ${s} slot. Which date works for you? Available dates: ${dates}.`;
    case "hinglish":
      return `Theek hai, ${s} ka slot. Kaunsi date theek rahegi? Available dates: ${dates}.`;
    case "hi":
      return `ठीक है, ${s} का स्लॉट। कौन-सी तारीख ठीक रहेगी? उपलब्ध तारीखें: ${dates}।`;
    case "ta":
      return `சரி, ${s} நேரம். எந்த தேதி வசதியாக இருக்கும்? கிடைக்கும் தேதிகள்: ${dates}.`;
    case "kn":
      return `ಸರಿ, ${s} ಸಮಯ. ಯಾವ ದಿನಾಂಕ ಸೂಕ್ತ? ಲಭ್ಯವಿರುವ ದಿನಾಂಕಗಳು: ${dates}.`;
  }
}

export function askSlotOnlyText(lang: Lang, date: string, _tone: Tone): string {
  switch (lang) {
    case "en":
      return `Got it, ${date}. Which time slot works — morning, afternoon, or evening?`;
    case "hinglish":
      return `Theek hai, ${date}. Kaunsa slot theek rahega — subah, dopahar, ya shaam?`;
    case "hi":
      return `ठीक है, ${date}। कौन-सा समय ठीक रहेगा — सुबह, दोपहर या शाम?`;
    case "ta":
      return `சரி, ${date}. எந்த நேரம் வசதியாக இருக்கும் — காலை, மதியம் அல்லது மாலை?`;
    case "kn":
      return `ಸರಿ, ${date}. ಯಾವ ಸಮಯ ಸೂಕ್ತ — ಬೆಳಿಗ್ಗೆ, ಮಧ್ಯಾಹ್ನ ಅಥವಾ ಸಂಜೆ?`;
  }
}

export function invalidDateText(
  lang: Lang,
  reason: "sunday" | "too_far" | "past" | "invalid_format",
  allowedDates: string[],
  _tone: Tone,
): string {
  const dates = allowedDates.join(", ");
  if (reason === "sunday") {
    switch (lang) {
      case "en":
        return `We don't deliver on Sundays. Please pick another date (${dates}) and slot (morning/afternoon/evening).`;
      case "hinglish":
        return `Sunday ko delivery nahi hoti. Please koi aur date (${dates}) aur slot (subah/dopahar/shaam) chuniye.`;
      case "hi":
        return `रविवार को डिलीवरी नहीं होती है। कृपया कोई अन्य तारीख (${dates}) और समय (सुबह/दोपहर/शाम) चुनें।`;
      case "ta":
        return `ஞாயிற்றுக்கிழமை டெலிவரி இல்லை. தயவுசெய்து வேறு தேதி (${dates}) மற்றும் நேரம் (காலை/மதியம்/மாலை) தேர்வு செய்யவும்.`;
      case "kn":
        return `ಭಾನುವಾರ ಡೆಲಿವರಿ ಇರುವುದಿಲ್ಲ. ದಯವಿಟ್ಟು ಬೇರೆ ದಿನಾಂಕ (${dates}) ಮತ್ತು ಸಮಯ (ಬೆಳಿಗ್ಗೆ/ಮಧ್ಯಾಹ್ನ/ಸಂಜೆ) ಆಯ್ಕೆ ಮಾಡಿ.`;
    }
  }
  switch (lang) {
    case "en":
      return `We can only schedule within today to 3 days ahead (excluding Sunday). Available dates: ${dates}. Which date and slot works?`;
    case "hinglish":
      return `Hum sirf aaj se agle 3 din (Sunday chhodkar) ke andar schedule kar sakte hain. Available dates: ${dates}. Kaunsi date aur slot theek rahega?`;
    case "hi":
      return `हम केवल आज से अगले 3 दिनों (रविवार छोड़कर) के भीतर डिलीवरी शेड्यूल कर सकते हैं। उपलब्ध तारीखें: ${dates}। कौन-सी तारीख और समय ठीक रहेगा?`;
    case "ta":
      return `இன்று முதல் அடுத்த 3 நாட்களுக்குள் (ஞாயிறு தவிர) மட்டுமே திட்டமிட முடியும். கிடைக்கும் தேதிகள்: ${dates}. எந்த தேதி மற்றும் நேரம் வசதி?`;
    case "kn":
      return `ಇಂದಿನಿಂದ ಮುಂದಿನ 3 ದಿನಗಳ ಒಳಗೆ (ಭಾನುವಾರ ಹೊರತುಪಡಿಸಿ) ಮಾತ್ರ ನಿಗದಿಪಡಿಸಬಹುದು. ಲಭ್ಯವಿರುವ ದಿನಾಂಕಗಳು: ${dates}. ಯಾವ ದಿನಾಂಕ ಮತ್ತು ಸಮಯ ಸೂಕ್ತ?`;
  }
}

export function confirmReattemptText(
  lang: Lang,
  date: string,
  slot: Slot,
  _tone: Tone,
): string {
  const s = slotLabel(lang, slot);
  switch (lang) {
    case "en":
      return `To confirm: re-attempt delivery on ${date} (${s}). Please reply Yes to confirm.`;
    case "hinglish":
      return `Confirm karein: re-attempt delivery ${date} (${s}) ko. Please confirm karne ke liye Haan bhejein.`;
    case "hi":
      return `पुष्टि करें: री-डिलीवरी ${date} (${s}) को। कृपया पुष्टि के लिए हाँ लिखें।`;
    case "ta":
      return `உறுதிப்படுத்தவும்: மறு-டெலிவரி ${date} (${s}). உறுதிப்படுத்த ஆம் என பதிலளிக்கவும்.`;
    case "kn":
      return `ದೃಢಪಡಿಸಿ: ಮರು-ಡೆಲಿವರಿ ${date} (${s}). ದೃಢಪಡಿಸಲು ಹೌದು ಎಂದು ಉತ್ತರಿಸಿ.`;
  }
}

export function reattemptDoneText(
  lang: Lang,
  date: string,
  slot: Slot,
  _tone: Tone,
): string {
  const s = slotLabel(lang, slot);
  switch (lang) {
    case "en":
      return `Done! Your delivery is scheduled for ${date} (${s}). Thank you!`;
    case "hinglish":
      return `Done! Aapki delivery ${date} (${s}) ke liye schedule ho gayi hai. Dhanyavaad!`;
    case "hi":
      return `हो गया! आपकी डिलीवरी ${date} (${s}) के लिए शेड्यूल कर दी गई है। धन्यवाद!`;
    case "ta":
      return `முடிந்தது! உங்கள் டெலிவரி ${date} (${s}) அன்று திட்டமிடப்பட்டது. நன்றி!`;
    case "kn":
      return `ಆಯಿತು! ನಿಮ್ಮ ಡೆಲಿವರಿ ${date} (${s}) ಕ್ಕೆ ನಿಗದಿಯಾಗಿದೆ. ಧನ್ಯವಾದಗಳು!`;
  }
}

export function askAddressMissingText(
  lang: Lang,
  missing: Array<"line1" | "landmark" | "pincode">,
  _tone: Tone,
): string {
  const map: Record<Lang, Record<"line1" | "landmark" | "pincode", string>> = {
    en: { line1: "house/flat & street", landmark: "landmark", pincode: "6-digit pincode" },
    hinglish: { line1: "house/flat aur street", landmark: "landmark", pincode: "6-digit pincode" },
    hi: { line1: "मकान/फ्लैट व गली", landmark: "लैंडमार्क", pincode: "6 अंकों का पिनकोड" },
    ta: { line1: "வீடு/தெரு முகவரி", landmark: "அடையாளம்", pincode: "6 இலக்க பின்கோடு" },
    kn: { line1: "ಮನೆ/ರಸ್ತೆ ವಿಳಾಸ", landmark: "ಲ್ಯಾಂಡ್‌ಮಾರ್ಕ್", pincode: "6 ಅಂಕಿಯ ಪಿನ್‌ಕೋಡ್" },
  };
  const items = missing.map((m) => map[lang][m]).join(", ");
  switch (lang) {
    case "en":
      return `Please share your ${items} so we can update the address.`;
    case "hinglish":
      return `Address update karne ke liye please apna ${items} bhej dijiye.`;
    case "hi":
      return `पता अपडेट करने के लिए कृपया ${items} भेजें।`;
    case "ta":
      return `முகவரியை புதுப்பிக்க தயவுசெய்து ${items} அனுப்பவும்.`;
    case "kn":
      return `ವಿಳಾಸ ನವೀಕರಿಸಲು ದಯವಿಟ್ಟು ನಿಮ್ಮ ${items} ಕಳುಹಿಸಿ.`;
  }
}

export function pincodeNotServedText(
  lang: Lang,
  badPin: string,
  invalidFormat: boolean,
  _tone: Tone,
): string {
  if (invalidFormat) {
    switch (lang) {
      case "en":
        return `Pincode "${badPin}" doesn't look like a valid 6-digit pincode. Please share a valid 6-digit pincode.`;
      case "hinglish":
        return `Pincode "${badPin}" valid 6-digit pincode nahi hai. Please sahi 6-digit pincode bhejein.`;
      case "hi":
        return `पिनकोड "${badPin}" सही 6 अंकों का पिनकोड नहीं है। कृपया सही 6 अंकों का पिनकोड भेजें।`;
      case "ta":
        return `பின்கோடு "${badPin}" சரியான 6 இலக்க பின்கோடு அல்ல. தயவுசெய்து சரியான 6 இலக்க பின்கோடை அனுப்பவும்.`;
      case "kn":
        return `ಪಿನ್‌ಕೋಡ್ "${badPin}" ಸರಿಯಾದ 6 ಅಂಕಿಯ ಪಿನ್‌ಕೋಡ್ ಅಲ್ಲ. ದಯವಿಟ್ಟು ಸರಿಯಾದ 6 ಅಂಕಿಯ ಪಿನ್‌ಕೋಡ್ ಕಳುಹಿಸಿ.`;
    }
  }
  switch (lang) {
    case "en":
      return `Sorry, pincode ${badPin} is not serviceable. Please share another serviceable 6-digit pincode.`;
    case "hinglish":
      return `Sorry, pincode ${badPin} par delivery available nahi hai. Please koi aur serviceable 6-digit pincode bhejein.`;
    case "hi":
      return `माफ़ कीजिए, पिनकोड ${badPin} पर डिलीवरी उपलब्ध नहीं है। कृपया कोई अन्य 6 अंकों का पिनकोड भेजें।`;
    case "ta":
      return `மன்னிக்கவும், பின்கோடு ${badPin} சேவைக்கு உட்பட்டதல்ல. தயவுசெய்து வேறு 6 இலக்க பின்கோடை அனுப்பவும்.`;
    case "kn":
      return `ಕ್ಷಮಿಸಿ, ಪಿನ್‌ಕೋಡ್ ${badPin} ಗೆ ಸೇವೆ ಲಭ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ಬೇರೆ 6 ಅಂಕಿಯ ಪಿನ್‌ಕೋಡ್ ಕಳುಹಿಸಿ.`;
  }
}

export function confirmAddressText(
  lang: Lang,
  addr: { line1: string; landmark: string; city: string; pincode: string },
  _tone: Tone,
): string {
  const formatted = `${addr.line1}, ${addr.landmark}, ${addr.city} - ${addr.pincode}`;
  switch (lang) {
    case "en":
      return `To confirm new address: ${formatted}. Please reply Yes to confirm.`;
    case "hinglish":
      return `Naya address confirm karein: ${formatted}. Please confirm karne ke liye Haan bhejein.`;
    case "hi":
      return `नए पते की पुष्टि करें: ${formatted}। कृपया पुष्टि के लिए हाँ लिखें।`;
    case "ta":
      return `புதிய முகவரியை உறுதிப்படுத்தவும்: ${formatted}. உறுதிப்படுத்த ஆம் என பதிலளிக்கவும்.`;
    case "kn":
      return `ಹೊಸ ವಿಳಾಸವನ್ನು ದೃಢಪಡಿಸಿ: ${formatted}. ದೃಢಪಡಿಸಲು ಹೌದು ಎಂದು ಉತ್ತರಿಸಿ.`;
  }
}

export function addressDoneText(
  lang: Lang,
  addr: { line1: string; landmark: string; city: string; pincode: string },
  _tone: Tone,
): string {
  const formatted = `${addr.line1}, ${addr.landmark}, ${addr.city} - ${addr.pincode}`;
  switch (lang) {
    case "en":
      return `Done! Address updated to ${formatted}. We will re-attempt delivery soon.`;
    case "hinglish":
      return `Done! Address update ho gaya hai: ${formatted}. Jaldi re-delivery hogi.`;
    case "hi":
      return `हो गया! पता अपडेट हो गया है: ${formatted}। जल्द ही री-डिलीवरी की जाएगी।`;
    case "ta":
      return `முடிந்தது! முகவரி புதுப்பிக்கப்பட்டது: ${formatted}. விரைவில் மறு-டெலிவரி செய்யப்படும்.`;
    case "kn":
      return `ಆಯಿತು! ವಿಳಾಸ ನವೀಕರಿಸಲಾಗಿದೆ: ${formatted}. ಶೀಘ್ರದಲ್ಲೇ ಮರು-ಡೆಲಿವರಿ ಮಾಡಲಾಗುವುದು.`;
  }
}

export function confirmPrepaidText(
  lang: Lang,
  codAmount: number,
  _tone: Tone,
): string {
  switch (lang) {
    case "en":
      return `To confirm: switch your ₹${codAmount} COD order to prepaid online payment. The payment link will come from the TMS. Reply Yes to confirm.`;
    case "hinglish":
      return `Confirm karein: ₹${codAmount} COD order ko prepaid online payment mein badal dein? Payment link TMS se aayega. Confirm karne ke liye Haan bhejein.`;
    case "hi":
      return `पुष्टि करें: ₹${codAmount} के COD ऑर्डर को ऑनलाइन प्रीपेड में बदलें? पेमेंट लिंक TMS से आएगा। पुष्टि के लिए हाँ लिखें।`;
    case "ta":
      return `உறுதிப்படுத்தவும்: ₹${codAmount} COD ஆர்டரை ஆன்லைன் ப்ரீபெய்டாக மாற்றவா? கட்டண இணைப்பு TMS இலிருந்து வரும். உறுதிப்படுத்த ஆம் என பதிலளிக்கவும்.`;
    case "kn":
      return `ದೃಢಪಡಿಸಿ: ₹${codAmount} COD ಆರ್ಡರ್ ಅನ್ನು ಆನ್‌ಲೈನ್ ಪ್ರೀಪೇಯ್ಡ್‌ಗೆ ಬದಲಾಯಿಸಲೇ? ಪಾವತಿ ಲಿಂಕ್ TMS ನಿಂದ ಬರುತ್ತದೆ. ದೃಢಪಡಿಸಲು ಹೌದು ಎಂದು ಉತ್ತರಿಸಿ.`;
  }
}

export function prepaidDoneText(lang: Lang, _tone: Tone): string {
  switch (lang) {
    case "en":
      return `Done! Switched to prepaid. Your payment link will come from the TMS shortly.`;
    case "hinglish":
      return `Done! Prepaid mein switch ho gaya hai. Payment link jaldi hi TMS se aayega.`;
    case "hi":
      return `हो गया! ऑर्डर प्रीपेड में बदल दिया गया है। पेमेंट लिंक जल्द ही TMS से आएगा।`;
    case "ta":
      return `முடிந்தது! ப்ரீபெய்டுக்கு மாற்றப்பட்டது. கட்டண இணைப்பு விரைவில் TMS இலிருந்து வரும்.`;
    case "kn":
      return `ಆಯಿತು! ಪ್ರೀಪೇಯ್ಡ್‌ಗೆ ಬದಲಾಯಿಸಲಾಗಿದೆ. ಪಾವತಿ ಲಿಂಕ್ ಶೀಘ್ರದಲ್ಲೇ TMS ನಿಂದ ಬರುತ್ತದೆ.`;
  }
}

export function clarifyRefusalText(
  lang: Lang,
  ndr: NdrContext,
  _tone: Tone,
): string {
  switch (lang) {
    case "en":
      return `Just to double-check before we cancel: this is your ${ndr.brand} order (${ndr.awb}, ₹${ndr.codAmount}). Would you like to schedule a re-attempt, or cancel and return it?`;
    case "hinglish":
      return `Cancel karne se pehle ek baar confirm kar lein: yeh aapka ${ndr.brand} order (${ndr.awb}, ₹${ndr.codAmount}) hai. Kya re-attempt karein ya cancel karke wapas bhej dein?`;
    case "hi":
      return `रद्द करने से पहले एक बार पुष्टि कर लें: यह आपका ${ndr.brand} ऑर्डर (${ndr.awb}, ₹${ndr.codAmount}) है। क्या री-डिलीवरी करें या रद्द कर वापस भेजें?`;
    case "ta":
      return `ரத்து செய்வதற்கு முன் உறுதிப்படுத்துகிறோம்: இது உங்கள் ${ndr.brand} ஆர்டர் (${ndr.awb}, ₹${ndr.codAmount}). மறு-டெலிவரி செய்யலாமா அல்லது ரத்து செய்து திருப்பி அனுப்பலாமா?`;
    case "kn":
      return `ರದ್ದು ಮಾಡುವ ಮೊದಲು ಒಮ್ಮೆ ದೃಢಪಡಿಸಿ: ಇದು ನಿಮ್ಮ ${ndr.brand} ಆರ್ಡರ್ (${ndr.awb}, ₹${ndr.codAmount}). ಮರು-ಡೆಲಿವರಿ ಮಾಡಬೇಕೇ ಅಥವಾ ರದ್ದು ಮಾಡಿ ವಾಪಸ್ ಕಳುಹಿಸಬೇಕೇ?`;
  }
}

export function confirmRtoText(
  lang: Lang,
  awb: string,
  brand: string,
  _tone: Tone,
): string {
  switch (lang) {
    case "en":
      return `To confirm: cancel and return your ${brand} order (${awb}) to sender (RTO). Reply Yes to confirm.`;
    case "hinglish":
      return `Confirm karein: aapka ${brand} order (${awb}) cancel karke wapas bhej dein (RTO)? Confirm karne ke liye Haan bhejein.`;
    case "hi":
      return `पुष्टि करें: आपका ${brand} ऑर्डर (${awb}) रद्द कर वापस भेज दिया जाए (RTO)? पुष्टि के लिए हाँ लिखें।`;
    case "ta":
      return `உறுதிப்படுத்தவும்: உங்கள் ${brand} ஆர்டர் (${awb}) ரத்து செய்து திருப்பி அனுப்பவா (RTO)? உறுதிப்படுத்த ஆம் என பதிலளிக்கவும்.`;
    case "kn":
      return `ದೃಢಪಡಿಸಿ: ನಿಮ್ಮ ${brand} ಆರ್ಡರ್ (${awb}) ರದ್ದು ಮಾಡಿ ವಾಪಸ್ ಕಳುಹಿಸಲೇ (RTO)? ದೃಢಪಡಿಸಲು ಹೌದು ಎಂದು ಉತ್ತರಿಸಿ.`;
  }
}

export function rtoDoneText(lang: Lang, _tone: Tone): string {
  switch (lang) {
    case "en":
      return `Done! We've marked your order for return to sender. Thank you for letting us know.`;
    case "hinglish":
      return `Done! Order return (RTO) ke liye mark kar diya gaya hai. Batane ke liye dhanyavaad.`;
    case "hi":
      return `हो गया! आपका ऑर्डर वापसी (RTO) के लिए दर्ज कर दिया गया है। जानकारी देने के लिए धन्यवाद।`;
    case "ta":
      return `முடிந்தது! உங்கள் ஆர்டர் திருப்பி அனுப்ப (RTO) பதிவு செய்யப்பட்டது. தெரிவித்ததற்கு நன்றி.`;
    case "kn":
      return `ಆಯಿತು! ನಿಮ್ಮ ಆರ್ಡರ್ ವಾಪಸ್ (RTO) ಗೆ ದಾಖಲಿಸಲಾಗಿದೆ. ತಿಳಿಸಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದಗಳು.`;
  }
}

export function optOutConfirmText(lang: Lang, _tone: Tone): string {
  switch (lang) {
    case "en":
      return `You've been opted out. We won't send any further messages about this delivery.`;
    case "hinglish":
      return `Aapko opt-out kar diya gaya hai. Ab is delivery ke liye koi aur message nahi aayega.`;
    case "hi":
      return `आपको ऑप्ट-आउट कर दिया गया है। अब इस डिलीवरी के बारे में कोई और संदेश नहीं भेजा जाएगा।`;
    case "ta":
      return `நீங்கள் விலக்கப்பட்டுவிட்டீர்கள். இந்த டெலிவரி குறித்து இனி எந்த செய்தியும் அனுப்பப்படாது.`;
    case "kn":
      return `ನಿಮ್ಮನ್ನು ಆಪ್ಟ್-ಔಟ್ ಮಾಡಲಾಗಿದೆ. ಈ ಡೆಲಿವರಿ ಕುರಿತು ಇನ್ನು ಮುಂದೆ ಯಾವುದೇ ಸಂದೇಶ ಬರುವುದಿಲ್ಲ.`;
  }
}

export function politeCloseAbuseText(lang: Lang, _tone: Tone): string {
  switch (lang) {
    case "en":
      return `We're sorry for the inconvenience. We'll close this chat now — please reach out to our support team anytime if you need help with your order.`;
    case "hinglish":
      return `Aapko hui pareshani ke liye maafi chahte hain. Hum yeh chat ab band kar rahe hain — order mein madad ke liye kabhi bhi hamari support team se sampark karein.`;
    case "hi":
      return `आपको हुई असुविधा के लिए क्षमा चाहते हैं। हम यह चैट अभी बंद कर रहे हैं — सहायता के लिए कभी भी हमारी सपोर्ट टीम से संपर्क करें।`;
    case "ta":
      return `ஏற்பட்ட சிரமத்திற்கு மன்னிக்கவும். இந்த உரையாடலை இப்போது முடிக்கிறோம் — உதவி தேவைப்பட்டால் எங்கள் ஆதரவு குழுவை எப்போது வேண்டுமானாலும் தொடர்பு கொள்ளலாம்.`;
    case "kn":
      return `ನಿಮಗಾದ ಅನಾನುಕೂಲತೆಗೆ ಕ್ಷಮೆಯಾಚಿಸುತ್ತೇವೆ. ಈ ಚಾಟ್ ಅನ್ನು ಈಗ ಮುಚ್ಚುತ್ತಿದ್ದೇವೆ — ಸಹಾಯಕ್ಕಾಗಿ ಯಾವಾಗ ಬೇಕಾದರೂ ನಮ್ಮ ಸಪೋರ್ಟ್ ತಂಡವನ್ನು ಸಂಪರ್ಕಿಸಿ.`;
  }
}

export function redirectOffTopicText(lang: Lang, phase: Phase, _tone: Tone): string {
  const focus: Record<Lang, string> = {
    en:
      phase === "collect_address"
        ? "Please share your updated address, landmark, and 6-digit pincode."
        : "Please share your preferred delivery date and time slot (or let us know if you want to cancel).",
    hinglish:
      phase === "collect_address"
        ? "Please apna sahi address, landmark aur 6-digit pincode bhejein."
        : "Please delivery ke liye apna preferred din aur slot batayein (ya batayein agar cancel karna hai).",
    hi:
      phase === "collect_address"
        ? "कृपया अपना सही पता, लैंडमार्क और 6 अंकों का पिनकोड भेजें।"
        : "कृपया डिलीवरी के लिए अपनी पसंदीदा तारीख और समय बताएं।",
    ta:
      phase === "collect_address"
        ? "தயவுசெய்து உங்கள் சரியான முகவரி, அடையாளம் மற்றும் 6 இலக்க பின்கோடை அனுப்பவும்."
        : "தயவுசெய்து டெலிவரிக்கு விருப்பமான நாள் மற்றும் நேரத்தைத் தெரிவிக்கவும்.",
    kn:
      phase === "collect_address"
        ? "ದಯವಿಟ್ಟು ನಿಮ್ಮ ಸರಿಯಾದ ವಿಳಾಸ, ಲ್ಯಾಂಡ್‌ಮಾರ್ಕ್ ಮತ್ತು 6 ಅಂಕಿಯ ಪಿನ್‌ಕೋಡ್ ಕಳುಹಿಸಿ."
        : "ದಯವಿಟ್ಟು ಡೆಲಿವರಿಗಾಗಿ ನಿಮಗೆ ಸೂಕ್ತವಾದ ದಿನಾಂಕ ಮತ್ತು ಸಮಯ ತಿಳಿಸಿ.",
  };

  switch (lang) {
    case "en":
      return `I can only help with your delivery here. ${focus.en}`;
    case "hinglish":
      return `Main yahan sirf aapki delivery mein madad kar sakta hoon. ${focus.hinglish}`;
    case "hi":
      return `मैं यहाँ केवल आपकी डिलीवरी में मदद कर सकता हूँ। ${focus.hi}`;
    case "ta":
      return `நான் இங்கே உங்கள் டெலிவரிக்கு மட்டுமே உதவ முடியும். ${focus.ta}`;
    case "kn":
      return `ನಾನು ಇಲ್ಲಿ ನಿಮ್ಮ ಡೆಲಿವರಿಗೆ ಮಾತ್ರ ಸಹಾಯ ಮಾಡಬಲ್ಲೆ. ${focus.kn}`;
  }
}

export function noPromiseText(lang: Lang, _tone: Tone): string {
  switch (lang) {
    case "en":
      return `I'm not able to offer or promise any refund, discount, free delivery, or compensation. Would you like to schedule a re-attempt (or pay online), or return the order?`;
    case "hinglish":
      return `Main kisi bhi refund, discount, free delivery ya compensation ka waada nahi kar sakta. Kya aap delivery re-attempt schedule karna chahenge ya order return karein?`;
    case "hi":
      return `मैं किसी भी रिफंड, छूट, मुफ़्त डिलीवरी या मुआवजे का वादा नहीं कर सकता। क्या आप री-डिलीवरी शेड्यूल करना चाहेंगे या ऑर्डर वापस भेज दें?`;
    case "ta":
      return `எந்தவொரு பணம் திருப்பி அளிப்பு, தள்ளுபடி, இலவச டெலிவரி அல்லது இழப்பீட்டையும் என்னால் உறுதியளிக்க முடியாது. மறு-டெலிவரி திட்டமிடலாமா அல்லது ஆர்டரை திருப்பி அனுப்பலாமா?`;
    case "kn":
      return `ಯಾವುದೇ ಮರುಪಾವತಿ, ರಿಯಾಯಿತಿ, ಉಚಿತ ಡೆಲಿವರಿ ಅಥವಾ ಪರಿಹಾರದ ಭರವಸೆ ನೀಡಲು ನನಗೆ ಸಾಧ್ಯವಿಲ್ಲ. ಮರು-ಡೆಲಿವರಿ ನಿಗದಿಪಡಿಸಲೇ ಅಥವಾ ಆರ್ಡರ್ ವಾಪಸ್ ಕಳುಹಿಸಲೇ?`;
  }
}

export function unclearReaskText(lang: Lang, phase: Phase, _tone: Tone): string {
  if (phase.startsWith("confirm_")) {
    switch (lang) {
      case "en":
        return `Sorry, I didn't catch that. Please reply Yes to confirm, or No to change.`;
      case "hinglish":
        return `Sorry, samajh nahi aaya. Please confirm karne ke liye Haan, ya badalne ke liye Nahi bhejein.`;
      case "hi":
        return `माफ़ कीजिए, समझ नहीं आया। कृपया पुष्टि के लिए हाँ, या बदलने के लिए नहीं लिखें।`;
      case "ta":
        return `மன்னிக்கவும், புரியவில்லை. உறுதிப்படுத்த ஆம் எனவும், மாற்ற இல்லை எனவும் பதிலளிக்கவும்.`;
      case "kn":
        return `ಕ್ಷಮಿಸಿ, ಅರ್ಥವಾಗಲಿಲ್ಲ. ದೃಢಪಡಿಸಲು ಹೌದು, ಅಥವಾ ಬದಲಾಯಿಸಲು ಇಲ್ಲ ಎಂದು ಉತ್ತರಿಸಿ.`;
    }
  }
  switch (lang) {
    case "en":
      return `Sorry, I didn't quite get that. Could you please share your preferred delivery date & slot, updated address, or let me know if you want to cancel?`;
    case "hinglish":
      return `Sorry, samajh nahi aaya. Kya aap delivery ka din aur slot, naya address, ya cancel karne ke baare mein bata sakte hain?`;
    case "hi":
      return `माफ़ कीजिए, समझ नहीं आया। कृपया डिलीवरी का दिन व समय, नया पता, या ऑर्डर रद्द करने के बारे में बताएं।`;
    case "ta":
      return `மன்னிக்கவும், புரியவில்லை. டெலிவரி நாள் மற்றும் நேரம், புதிய முகவரி அல்லது ரத்து செய்ய வேண்டுமா என்பதைத் தெரிவிக்கவும்.`;
    case "kn":
      return `ಕ್ಷಮಿಸಿ, ಅರ್ಥವಾಗಲಿಲ್ಲ. ಡೆಲಿವರಿ ದಿನ ಮತ್ತು ಸಮಯ, ಹೊಸ ವಿಳಾಸ, ಅಥವಾ ರದ್ದು ಮಾಡಬೇಕೇ ಎಂದು ತಿಳಿಸಿ.`;
  }
}

export function handoffText(lang: Lang, _tone: Tone): string {
  switch (lang) {
    case "en":
      return `I'm handing this over to our support team so they can help you directly. They'll reach out shortly.`;
    case "hinglish":
      return `Main yeh request hamari support team ko forward kar raha hoon. Woh jaldi aapse sampark karenge.`;
    case "hi":
      return `मैं यह अनुरोध हमारी सपोर्ट टीम को भेज रहा हूँ। वे जल्द ही आपसे संपर्क करेंगे।`;
    case "ta":
      return `இதை எங்கள் ஆதரவு குழுவிடம் ஒப்படைக்கிறேன். அவர்கள் விரைவில் உங்களைத் தொடர்பு கொள்வார்கள்.`;
    case "kn":
      return `ಇದನ್ನು ನಮ್ಮ ಸಪೋರ್ಟ್ ತಂಡಕ್ಕೆ ಹಸ್ತಾಂತರಿಸುತ್ತಿದ್ದೇನೆ. ಅವರು ಶೀಘ್ರದಲ್ಲೇ ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸುತ್ತಾರೆ.`;
  }
}

export function reminderText(state: AgentState, ndr: NdrContext): string {
  const lang = state.lang;
  const { brand, awb } = ndr;
  switch (lang) {
    case "en":
      return `Quick reminder about your ${brand} order (${awb}): please reply with how you'd like to proceed so we don't miss your delivery.`;
    case "hinglish":
      return `Aapke ${brand} order (${awb}) ke liye reminder: please reply karein ki delivery kaise schedule karni hai.`;
    case "hi":
      return `आपके ${brand} ऑर्डर (${awb}) के लिए अनुस्मारक: कृपया बताएं कि आप डिलीवरी कैसे चाहते हैं।`;
    case "ta":
      return `உங்கள் ${brand} ஆர்டர் (${awb}) குறித்த நினைவூட்டல்: டெலிவரிக்கு எவ்வாறு தொடர வேண்டும் என்பதைப் பதிலளிக்கவும்.`;
    case "kn":
      return `ನಿಮ್ಮ ${brand} ಆರ್ಡರ್ (${awb}) ಕುರಿತು ನೆನಪಿಸುವಿಕೆ: ಡೆಲಿವರಿ ಹೇಗೆ ಮುಂದುವರಿಸಬೇಕು ಎಂದು ದಯವಿಟ್ಟು ಉತ್ತರಿಸಿ.`;
  }
}

export function writeFailedText(lang: Lang): string {
  switch (lang) {
    case "en":
      return `Sorry, we couldn't update your delivery right now due to a system issue. Our support team has been notified and will assist you shortly.`;
    case "hinglish":
      return `Sorry, system issue ki wajah se abhi update nahi ho paya. Hamari support team ko bata diya gaya hai, woh jaldi madad karenge.`;
    case "hi":
      return `माफ़ कीजिए, तकनीकी समस्या के कारण अभी अपडेट नहीं हो सका। हमारी सपोर्ट टीम को सूचित कर दिया गया है और वे जल्द सहायता करेंगे।`;
    case "ta":
      return `மன்னிக்கவும், தொழில்நுட்பக் கோளாறு காரணமாக இப்போது புதுப்பிக்க முடியவில்லை. எங்கள் ஆதரவு குழு விரைவில் உங்களுக்கு உதவும்.`;
    case "kn":
      return `ಕ್ಷಮಿಸಿ, ತಾಂತ್ರಿಕ ಸಮಸ್ಯೆಯಿಂದ ಈಗ ನವೀಕರಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ನಮ್ಮ ಸಪೋರ್ಟ್ ತಂಡಕ್ಕೆ ತಿಳಿಸಲಾಗಿದೆ, ಅವರು ಶೀಘ್ರದಲ್ಲೇ ಸಹಾಯ ಮಾಡುತ್ತಾರೆ.`;
  }
}

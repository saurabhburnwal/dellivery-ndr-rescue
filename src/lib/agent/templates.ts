import { diffDaysIst } from "./policy";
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

const WEEKDAYS: Record<Lang, readonly string[]> = {
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  hinglish: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  hi: ["रविवार", "सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार"],
  ta: ["ஞாயிறு", "திங்கள்", "செவ்வாய்", "புதன்", "வியாழன்", "வெள்ளி", "சனி"],
  kn: ["ಭಾನುವಾರ", "ಸೋಮವಾರ", "ಮಂಗಳವಾರ", "ಬುಧವಾರ", "ಗುರುವಾರ", "ಶುಕ್ರವಾರ", "ಶನಿವಾರ"],
};

const MONTHS: Record<Lang, readonly string[]> = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  hinglish: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  hi: [
    "जनवरी",
    "फ़रवरी",
    "मार्च",
    "अप्रैल",
    "मई",
    "जून",
    "जुलाई",
    "अगस्त",
    "सितंबर",
    "अक्टूबर",
    "नवंबर",
    "दिसंबर",
  ],
  ta: [
    "ஜனவரி",
    "பிப்ரவரி",
    "மார்ச்",
    "ஏப்ரல்",
    "மே",
    "ஜூன்",
    "ஜூலை",
    "ஆகஸ்ட்",
    "செப்டம்பர்",
    "அக்டோபர்",
    "நவம்பர்",
    "டிசம்பர்",
  ],
  kn: [
    "ಜನವರಿ",
    "ಫೆಬ್ರವರಿ",
    "ಮಾರ್ಚ್",
    "ಏಪ್ರಿಲ್",
    "ಮೇ",
    "ಜೂನ್",
    "ಜುಲೈ",
    "ಆಗಸ್ಟ್",
    "ಸೆಪ್ಟೆಂಬರ್",
    "ಅಕ್ಟೋಬರ್",
    "ನವೆಂಬರ್",
    "ಡಿಸೆಂಬರ್",
  ],
};

export function slotLabel(lang: Lang, slot: Slot): string {
  return SLOT_LABEL[lang][slot];
}

/**
 * Format an ISO YYYY-MM-DD date into a natural localized chat date
 * (never shows raw ISO dates to customers).
 * Examples: "Mon, 28 Dec", "सोमवार, 28 दिसंबर", "kal (Mon, 28 Dec)".
 */
export function formatCustomerDate(
  isoDate: string,
  lang: Lang,
  todayIso?: string,
): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return isoDate;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const base = `${WEEKDAYS[lang][dow]}, ${day} ${MONTHS[lang][month - 1]}`;

  if (lang === "hinglish" && todayIso) {
    const diff = diffDaysIst(todayIso, isoDate);
    if (diff === 0) return `aaj (${base})`;
    if (diff === 1) return `kal (${base})`;
    if (diff === 2) return `parso (${base})`;
  }
  return base;
}

/**
 * Format date + time slot together naturally for each language.
 * Examples: "Mon, 28 Dec, evening", "सोमवार, 28 दिसंबर, शाम", "kal (Mon, 28 Dec) shaam ko".
 */
export function formatDateWithSlot(
  isoDate: string,
  slot: Slot,
  lang: Lang,
  todayIso?: string,
): string {
  const dateText = formatCustomerDate(isoDate, lang, todayIso);
  const s = slotLabel(lang, slot);
  if (lang === "hinglish") {
    return `${dateText} ${s} ko`;
  }
  return `${dateText}, ${s}`;
}

function formatDateList(dates: string[], lang: Lang): string {
  return dates.map((d) => formatCustomerDate(d, lang)).join(" / ");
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
          return `${hi} We missed you for your ${b} order (${awb}). Which day (next 3 days, except Sunday) and time (morning, afternoon, or evening) works to deliver it?`;
        case "hinglish":
          return `${hi} Aapke ${b} order (${awb}) ke liye aapse sampark nahi ho paya. Agle 3 din mein (Sunday chhodkar) kaunsa din aur samay (subah, dopahar, ya shaam) theek rahega?`;
        case "hi":
          return `${hi} आपके ${b} ऑर्डर (${awb}) के लिए आपसे संपर्क नहीं हो सका। अगले 3 दिनों में (रविवार छोड़कर) कौन-सा दिन और समय (सुबह, दोपहर या शाम) ठीक रहेगा?`;
        case "ta":
          return `${hi} உங்கள் ${b} ஆர்டர் (${awb}) டெலிவரிக்கு உங்களைத் தொடர்பு கொள்ள முடியவில்லை. அடுத்த 3 நாட்களில் (ஞாயிறு தவிர) எந்த நாள் மற்றும் நேரம் (காலை, மதியம் அல்லது மாலை) வசதி?`;
        case "kn":
          return `${hi} ನಿಮ್ಮ ${b} ಆರ್ಡರ್ (${awb}) ಡೆಲಿವರಿಗಾಗಿ ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸಲು ಆಗಲಿಲ್ಲ. ಮುಂದಿನ 3 ದಿನಗಳಲ್ಲಿ (ಭಾನುವಾರ ಹೊರತುಪಡಿಸಿ) ಯಾವ ದಿನ ಮತ್ತು ಸಮಯ (ಬೆಳಿಗ್ಗೆ, ಮಧ್ಯಾಹ್ನ ಅಥವಾ ಸಂಜೆ) ಸೂಕ್ತ?`;
      }

    case "FUTURE_DELIVERY_REQUESTED":
      switch (lang) {
        case "en":
          return `${hi} We're holding your ${b} order (${awb}) as requested. Which day (next 3 days, except Sunday) and time (morning, afternoon, or evening) works best?`;
        case "hinglish":
          return `${hi} Aapke kehne par aapka ${b} order (${awb}) hold par hai. Agle 3 din mein (Sunday chhodkar) kaunsa din aur samay (subah, dopahar, ya shaam) theek rahega?`;
        case "hi":
          return `${hi} आपके अनुरोध पर आपका ${b} ऑर्डर (${awb}) रोका गया है। अगले 3 दिनों में (रविवार छोड़कर) कौन-सा दिन और समय (सुबह, दोपहर या शाम) ठीक रहेगा?`;
        case "ta":
          return `${hi} உங்கள் வேண்டுகோளின்படி உங்கள் ${b} ஆர்டர் (${awb}) நிறுத்தி வைக்கப்பட்டுள்ளது. அடுத்த 3 நாட்களில் (ஞாயிறு தவிர) எந்த நாள் மற்றும் நேரம் (காலை, மதியம் அல்லது மாலை) வசதி?`;
        case "kn":
          return `${hi} ನಿಮ್ಮ ಕೋರಿಕೆಯಂತೆ ನಿಮ್ಮ ${b} ಆರ್ಡರ್ (${awb}) ತಡೆಹಿಡಿಯಲಾಗಿದೆ. ಮುಂದಿನ 3 ದಿನಗಳಲ್ಲಿ (ಭಾನುವಾರ ಹೊರತುಪಡಿಸಿ) ಯಾವ ದಿನ ಮತ್ತು ಸಮಯ (ಬೆಳಿಗ್ಗೆ, ಮಧ್ಯಾಹ್ನ ಅಥವಾ ಸಂಜೆ) ಸೂಕ್ತ?`;
      }

    case "ADDRESS_ISSUE":
      switch (lang) {
        case "en":
          return `${hi} Our rider couldn't find the address for your ${b} order (${awb}). Please share your house/flat & street, a nearby landmark, and your 6-digit pincode.`;
        case "hinglish":
          return `${hi} Aapke ${b} order (${awb}) ka address rider ko nahi mil paya. Please apna house/flat aur street, paas ka landmark, aur 6-digit pincode bhej dijiye.`;
        case "hi":
          return `${hi} हमारे राइडर को आपके ${b} ऑर्डर (${awb}) का पता नहीं मिल सका। कृपया मकान/फ्लैट व गली, पास का लैंडमार्क और 6 अंकों का पिनकोड भेजें।`;
        case "ta":
          return `${hi} உங்கள் ${b} ஆர்டர் (${awb}) முகவரியை எங்கள் டெலிவரி நபரால் கண்டுபிடிக்க முடியவில்லை. வீடு/தெரு முகவரி, அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடை அனுப்பவும்.`;
        case "kn":
          return `${hi} ನಿಮ್ಮ ${b} ಆರ್ಡರ್ (${awb}) ವಿಳಾಸ ನಮ್ಮ ರೈಡರ್‌ಗೆ ಸಿಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮನೆ/ರಸ್ತೆ ವಿಳಾಸ, ಹತ್ತಿರದ ಗುರುತು ಮತ್ತು 6 ಅಂಕಿಯ ಪಿನ್‌ಕೋಡ್ ಕಳುಹಿಸಿ.`;
      }

    case "COD_NOT_READY":
      switch (lang) {
        case "en":
          return `${hi} We missed delivering your ${b} order (${awb}, COD ₹${codAmount}) as cash wasn't ready. Want to pay online instead (we'll send you a payment link), or schedule cash delivery?`;
        case "hinglish":
          return `${hi} Aapke ${b} order (${awb}, COD ₹${codAmount}) ke liye cash ready nahi tha. Kya aap online pay karna chahenge (hum aapko payment link bhej denge), ya cash delivery schedule karein?`;
        case "hi":
          return `${hi} आपके ${b} ऑर्डर (${awb}, COD ₹${codAmount}) के समय नकद तैयार नहीं था। क्या आप ऑनलाइन भुगतान करना चाहेंगे (हम आपको पेमेंट लिंक भेज देंगे), या नकद डिलीवरी शेड्यूल करें?`;
        case "ta":
          return `${hi} உங்கள் ${b} ஆர்டர் (${awb}, COD ₹${codAmount}) டெலிவரிக்கு பணம் தயாராக இல்லை. ஆன்லைனில் செலுத்த விரும்புகிறீர்களா (நாங்கள் உங்களுக்கு கட்டண இணைப்பை அனுப்புவோம்), அல்லது நேரில் பணம் செலுத்த திட்டமிடலாமா?`;
        case "kn":
          return `${hi} ನಿಮ್ಮ ${b} ಆರ್ಡರ್ (${awb}, COD ₹${codAmount}) ಡೆಲಿವರಿಗೆ ನಗದು ಸಿದ್ಧವಿರಲಿಲ್ಲ. ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಪಾವತಿಸಲು ಬಯಸುವಿರಾ (ನಾವು ನಿಮಗೆ ಪಾವತಿ ಲಿಂಕ್ ಕಳುಹಿಸುತ್ತೇವೆ), ಅಥವಾ ನಗದು ಡೆಲಿವರಿ ನಿಗದಿಪಡಿಸೋಣವೇ?`;
      }

    case "CUSTOMER_REFUSED":
      switch (lang) {
        case "en":
          return `${hi} Your ${b} order (${awb}, ₹${codAmount}) was marked refused at the door. Would you still like us to deliver it, or should we cancel and return it to ${b}?`;
        case "hinglish":
          return `${hi} Aapka ${b} order (${awb}, ₹${codAmount}) delivery par refuse mark hua hai. Kya aap phir se delivery chahenge, ya ise cancel karke ${b} ko wapas bhej dein?`;
        case "hi":
          return `${hi} आपका ${b} ऑर्डर (${awb}, ₹${codAmount}) डिलीवरी पर अस्वीकार किया गया था। क्या आप दोबारा डिलीवरी चाहते हैं, या इसे रद्द करके ${b} को वापस भेज दें?`;
        case "ta":
          return `${hi} உங்கள் ${b} ஆர்டர் (${awb}, ₹${codAmount}) டெலிவரியில் மறுக்கப்பட்டது எனப் பதிவாகியுள்ளது. மீண்டும் டெலிவரி செய்யலாமா, அல்லது ரத்து செய்து ${b}-க்கு திருப்பி அனுப்பலாமா?`;
        case "kn":
          return `${hi} ನಿಮ್ಮ ${b} ಆರ್ಡರ್ (${awb}, ₹${codAmount}) ಡೆಲಿವರಿಯಲ್ಲಿ ನಿರಾಕರಿಸಲಾಗಿದೆ ಎಂದು ದಾಖಲಾಗಿದೆ. ಮತ್ತೆ ಡೆಲಿವರಿ ಮಾಡಬೇಕೇ, ಅಥವಾ ರದ್ದು ಮಾಡಿ ${b} ಗೆ ವಾಪಸ್ ಕಳುಹಿಸಬೇಕೇ?`;
      }
  }
}

export function askSlotText(
  lang: Lang,
  allowedDates: string[],
): string {
  const dates = formatDateList(allowedDates, lang);
  switch (lang) {
    case "en":
      return `Which day (${dates}) and time (morning, afternoon, or evening) works for delivery?`;
    case "hinglish":
      return `Delivery ke liye kaunsa din (${dates}) aur samay (subah, dopahar, ya shaam) theek rahega?`;
    case "hi":
      return `डिलीवरी के लिए कौन-सा दिन (${dates}) और समय (सुबह, दोपहर या शाम) ठीक रहेगा?`;
    case "ta":
      return `டெலிவரிக்கு எந்த நாள் (${dates}) மற்றும் நேரம் (காலை, மதியம் அல்லது மாலை) வசதியாக இருக்கும்?`;
    case "kn":
      return `ಡೆಲಿವರಿಗೆ ಯಾವ ದಿನ (${dates}) ಮತ್ತು ಸಮಯ (ಬೆಳಿಗ್ಗೆ, ಮಧ್ಯಾಹ್ನ ಅಥವಾ ಸಂಜೆ) ಸೂಕ್ತ?`;
  }
}

export function askDayOnlyText(
  lang: Lang,
  slot: Slot,
  allowedDates: string[],
): string {
  const s = slotLabel(lang, slot);
  const dates = formatDateList(allowedDates, lang);
  switch (lang) {
    case "en":
      return `Got it, ${s}. Which day works for you? Available: ${dates}.`;
    case "hinglish":
      return `Theek hai, ${s} ka samay. Kaunsa din theek rahega? Available: ${dates}.`;
    case "hi":
      return `ठीक है, ${s} का समय। कौन-सा दिन ठीक रहेगा? उपलब्ध दिन: ${dates}।`;
    case "ta":
      return `சரி, ${s} நேரம். எந்த நாள் வசதியாக இருக்கும்? கிடைக்கும் நாட்கள்: ${dates}.`;
    case "kn":
      return `ಸರಿ, ${s} ಸಮಯ. ಯಾವ ದಿನ ಸೂಕ್ತ? ಲಭ್ಯವಿರುವ ದಿನಗಳು: ${dates}.`;
  }
}

export function askSlotOnlyText(
  lang: Lang,
  date: string,
  today?: string,
): string {
  const d = formatCustomerDate(date, lang, today);
  switch (lang) {
    case "en":
      return `Got it, ${d}. What time works — morning, afternoon, or evening?`;
    case "hinglish":
      return `Theek hai, ${d}. Kaunsa samay theek rahega — subah, dopahar, ya shaam?`;
    case "hi":
      return `ठीक है, ${d}। कौन-सा समय ठीक रहेगा — सुबह, दोपहर या शाम?`;
    case "ta":
      return `சரி, ${d}. எந்த நேரம் வசதியாக இருக்கும் — காலை, மதியம் அல்லது மாலை?`;
    case "kn":
      return `ಸರಿ, ${d}. ಯಾವ ಸಮಯ ಸೂಕ್ತ — ಬೆಳಿಗ್ಗೆ, ಮಧ್ಯಾಹ್ನ ಅಥವಾ ಸಂಜೆ?`;
  }
}

export function invalidDateText(
  lang: Lang,
  reason: "sunday" | "too_far" | "past" | "invalid_format",
  allowedDates: string[],
): string {
  const dates = formatDateList(allowedDates, lang);
  if (reason === "sunday") {
    switch (lang) {
      case "en":
        return `We don't deliver on Sundays. Please pick another day (${dates}) and time (morning, afternoon, or evening).`;
      case "hinglish":
        return `Sunday ko delivery nahi hoti. Please koi aur din (${dates}) aur samay (subah, dopahar, ya shaam) chuniye.`;
      case "hi":
        return `रविवार को डिलीवरी नहीं होती है। कृपया कोई और दिन (${dates}) और समय (सुबह, दोपहर या शाम) चुनें।`;
      case "ta":
        return `ஞாயிற்றுக்கிழமை டெலிவரி இல்லை. தயவுசெய்து வேறு நாள் (${dates}) மற்றும் நேரம் (காலை, மதியம் அல்லது மாலை) தேர்வு செய்யவும்.`;
      case "kn":
        return `ಭಾನುವಾರ ಡೆಲಿವರಿ ಇರುವುದಿಲ್ಲ. ದಯವಿಟ್ಟು ಬೇರೆ ದಿನ (${dates}) ಮತ್ತು ಸಮಯ (ಬೆಳಿಗ್ಗೆ, ಮಧ್ಯಾಹ್ನ ಅಥವಾ ಸಂಜೆ) ಆಯ್ಕೆ ಮಾಡಿ.`;
    }
  }
  switch (lang) {
    case "en":
      return `We can only deliver between today and 3 days ahead (except Sundays). Available: ${dates}. Which day and time works?`;
    case "hinglish":
      return `Hum sirf aaj se agle 3 din (Sunday chhodkar) ke andar delivery kar sakte hain. Available: ${dates}. Kaunsa din aur samay theek rahega?`;
    case "hi":
      return `हम केवल आज से अगले 3 दिनों (रविवार छोड़कर) के भीतर डिलीवरी कर सकते हैं। उपलब्ध दिन: ${dates}। कौन-सा दिन और समय ठीक रहेगा?`;
    case "ta":
      return `இன்று முதல் அடுத்த 3 நாட்களுக்குள் (ஞாயிறு தவிர) மட்டுமே டெலிவரி செய்ய முடியும். கிடைக்கும் நாட்கள்: ${dates}. எந்த நாள் மற்றும் நேரம் வசதி?`;
    case "kn":
      return `ಇಂದಿನಿಂದ ಮುಂದಿನ 3 ದಿನಗಳ ಒಳಗೆ (ಭಾನುವಾರ ಹೊರತುಪಡಿಸಿ) ಮಾತ್ರ ಡೆಲಿವರಿ ಮಾಡಬಹುದು. ಲಭ್ಯವಿರುವ ದಿನಗಳು: ${dates}. ಯಾವ ದಿನ ಮತ್ತು ಸಮಯ ಸೂಕ್ತ?`;
  }
}

// The homepage and stale-button read-back still pass tone before the date.
// Only the opening greeting uses tone.
type DateOptions = [today?: string] | [tone: Tone, today?: string];

function deliveryDate(options: DateOptions) {
  const [first, second] = options;
  return first === "friendly" || first === "formal" ? second : first;
}

export function confirmReattemptText(
  lang: Lang,
  date: string,
  slot: Slot,
  ...options: DateOptions
): string {
  const when = formatDateWithSlot(date, slot, lang, deliveryDate(options));
  switch (lang) {
    case "en":
      return `Just to confirm: deliver on ${when}. Reply Yes to book it.`;
    case "hinglish":
      return `Confirm karein: delivery ${when}. Confirm karne ke liye Haan bhejein.`;
    case "hi":
      return `पुष्टि करें: डिलीवरी ${when} को। बुक करने के लिए हाँ लिखें।`;
    case "ta":
      return `உறுதிப்படுத்தவும்: டெலிவரி ${when}. உறுதிப்படுத்த ஆம் என பதிலளிக்கவும்.`;
    case "kn":
      return `ದೃಢಪಡಿಸಿ: ಡೆಲಿವರಿ ${when}. ಬುಕ್ ಮಾಡಲು ಹೌದು ಎಂದು ಉತ್ತರಿಸಿ.`;
  }
}

export function reattemptDoneText(
  lang: Lang,
  date: string,
  slot: Slot,
  ...options: DateOptions
): string {
  const when = formatDateWithSlot(date, slot, lang, deliveryDate(options));
  switch (lang) {
    case "en":
      return `All set! Your delivery is booked for ${when}. Thank you!`;
    case "hinglish":
      return `Ho gaya! Aapki delivery ${when} book ho gayi hai. Dhanyavaad!`;
    case "hi":
      return `हो गया! आपकी डिलीवरी ${when} के लिए बुक हो गई है। धन्यवाद!`;
    case "ta":
      return `முடிந்தது! உங்கள் டெலிவரி ${when} அன்று பதிவு செய்யப்பட்டது. நன்றி!`;
    case "kn":
      return `ಆಯಿತು! ನಿಮ್ಮ ಡೆಲಿವರಿ ${when} ಬುಕ್ ಆಗಿದೆ. ಧನ್ಯವಾದಗಳು!`;
  }
}

export function askAddressMissingText(
  lang: Lang,
  missing: Array<"line1" | "house" | "landmark" | "pincode">,
): string {
  const map: Record<Lang, Record<typeof missing[number], string>> = {
    en: { line1: "house/flat number & street", house: "house or flat number or building name", landmark: "landmark", pincode: "6-digit pincode" },
    hinglish: { line1: "house/flat number aur street", house: "ghar ya flat ka number ya building ka naam", landmark: "landmark", pincode: "6-digit pincode" },
    hi: { line1: "मकान/फ्लैट नंबर व गली", house: "मकान या फ्लैट नंबर या इमारत का नाम", landmark: "लैंडमार्क", pincode: "6 अंकों का पिनकोड" },
    ta: { line1: "வீட்டு எண் மற்றும் தெரு முகவரி", house: "வீட்டு எண் அல்லது கட்டிடத்தின் பெயர்", landmark: "அடையாளம்", pincode: "6 இலக்க பின்கோடு" },
    kn: { line1: "ಮನೆ ಸಂಖ್ಯೆ ಮತ್ತು ರಸ್ತೆ ವಿಳಾಸ", house: "ಮನೆ ಸಂಖ್ಯೆ ಅಥವಾ ಕಟ್ಟಡದ ಹೆಸರು", landmark: "ಲ್ಯಾಂಡ್‌ಮಾರ್ಕ್", pincode: "6 ಅಂಕಿಯ ಪಿನ್‌ಕೋಡ್" },
  };
  const items = missing.map((m) => map[lang][m]).join(", ");
  switch (lang) {
    case "en":
      return `Please share your ${items} so we can update your address.`;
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

export const pincodeChoicesText: Record<Lang, string> = {
  en: "We don't deliver there. Please share a different address in our delivery area or ask our team to call you back.",
  hinglish: "Wahan delivery nahi hoti. Hamare delivery area ka koi aur address bhejenge ya hamari team se call back chahenge?",
  hi: "वहाँ हम डिलीवरी नहीं करते। जहाँ डिलीवरी होती है वहाँ का कोई दूसरा पता भेजेंगे या हमारी टीम से कॉल चाहेंगे?",
  ta: "அங்கு டெலிவரி இல்லை. நாங்கள் டெலிவரி செய்யும் பகுதியில் வேறு முகவரி தருகிறீர்களா அல்லது எங்கள் குழு உங்களை அழைக்கட்டுமா?",
  kn: "ಅಲ್ಲಿ ಡೆಲಿವರಿ ಇಲ್ಲ. ನಾವು ಡೆಲಿವರಿ ಮಾಡುವ ಪ್ರದೇಶದ ಬೇರೆ ವಿಳಾಸ ಕೊಡುತ್ತೀರಾ ಅಥವಾ ನಮ್ಮ ತಂಡ ನಿಮಗೆ ಕರೆ ಮಾಡಬೇಕೇ?",
};

export const pincodeRetryText: Record<Lang, string> = {
  en: "I couldn’t check that pincode right now. Please send it again.",
  hinglish: "Abhi pincode check nahi ho paya. Please dobara bhejein.",
  hi: "अभी पिनकोड की जाँच नहीं हो पाई। कृपया फिर से भेजें।",
  ta: "இப்போது பின்கோடைச் சரிபார்க்க முடியவில்லை. மீண்டும் அனுப்பவும்.",
  kn: "ಈಗ ಪಿನ್‌ಕೋಡ್ ಪರಿಶೀಲಿಸಲು ಆಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಕಳುಹಿಸಿ.",
};

export function pincodeNotServedText(
  lang: Lang,
  badPin: string,
  invalidFormat: boolean,
): string {
  if (invalidFormat) {
    switch (lang) {
      case "en":
        return `Pincode "${badPin}" doesn't look like a valid 6-digit pincode. Please share a valid 6-digit pincode.`;
      case "hinglish":
        return `Pincode "${badPin}" sahi 6-digit pincode nahi lag raha. Please valid 6-digit pincode bhejein.`;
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
      return `Sorry, we don't deliver to pincode ${badPin}. Please share another 6-digit pincode.`;
    case "hinglish":
      return `Sorry, pincode ${badPin} par abhi delivery available nahi hai. Please koi aur 6-digit pincode bhejein.`;
    case "hi":
      return `माफ़ कीजिए, पिनकोड ${badPin} पर अभी डिलीवरी उपलब्ध नहीं है। कृपया कोई और 6 अंकों का पिनकोड भेजें।`;
    case "ta":
      return `மன்னிக்கவும், பின்கோடு ${badPin} பகுதிக்கு டெலிவரி இல்லை. தயவுசெய்து வேறு 6 இலக்க பின்கோடை அனுப்பவும்.`;
    case "kn":
      return `ಕ್ಷಮಿಸಿ, ಪಿನ್‌ಕೋಡ್ ${badPin} ಗೆ ಸೇವೆ ಲಭ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ಬೇರೆ 6 ಅಂಕಿಯ ಪಿನ್‌ಕೋಡ್ ಕಳುಹಿಸಿ.`;
  }
}

type Address = { line1: string; landmark: string; city: string; pincode: string };

export function confirmAddressText(lang: Lang, addr: Address, tone?: Tone): string;
export function confirmAddressText(lang: Lang, addr: Address): string {
  const formatted = `${addr.line1}, ${addr.landmark}, ${addr.city} - ${addr.pincode}`;
  switch (lang) {
    case "en":
      return `Just to confirm the new address: ${formatted}. Reply Yes to save it.`;
    case "hinglish":
      return `Naya address confirm karein: ${formatted}. Save karne ke liye Haan bhejein.`;
    case "hi":
      return `नए पते की पुष्टि करें: ${formatted}। सेव करने के लिए हाँ लिखें।`;
    case "ta":
      return `புதிய முகவரியை உறுதிப்படுத்தவும்: ${formatted}. சேமிக்க ஆம் என பதிலளிக்கவும்.`;
    case "kn":
      return `ಹೊಸ ವಿಳಾಸವನ್ನು ದೃಢಪಡಿಸಿ: ${formatted}. ಸೇವ್ ಮಾಡಲು ಹೌದು ಎಂದು ಉತ್ತರಿಸಿ.`;
  }
}

export function addressDoneText(lang: Lang, addr: Address, tone?: Tone): string;
export function addressDoneText(lang: Lang, addr: Address): string {
  const formatted = `${addr.line1}, ${addr.landmark}, ${addr.city} - ${addr.pincode}`;
  switch (lang) {
    case "en":
      return `All set! Address updated to ${formatted}. Your courier has the new address.`;
    case "hinglish":
      return `Ho gaya! Address update ho gaya hai: ${formatted}. Courier ko naya address mil gaya hai.`;
    case "hi":
      return `हो गया! पता अपडेट हो गया है: ${formatted}। डिलीवरी करने वाले को नया पता मिल गया है।`;
    case "ta":
      return `முடிந்தது! முகவரி புதுப்பிக்கப்பட்டது: ${formatted}. டெலிவரி செய்பவருக்குப் புதிய முகவரி கிடைத்துவிட்டது.`;
    case "kn":
      return `ಆಯಿತು! ವಿಳಾಸ ನವೀಕರಿಸಲಾಗಿದೆ: ${formatted}. ಡೆಲಿವರಿ ಮಾಡುವವರಿಗೆ ಹೊಸ ವಿಳಾಸ ಸಿಕ್ಕಿದೆ.`;
  }
}

export function confirmPrepaidText(lang: Lang, codAmount: number, tone?: Tone): string;
export function confirmPrepaidText(lang: Lang, codAmount: number): string {
  switch (lang) {
    case "en":
      return `Just to confirm: switch your ₹${codAmount} COD order to prepaid? We'll send you a payment link. Reply Yes to confirm.`;
    case "hinglish":
      return `Confirm karein: ₹${codAmount} ka COD order prepaid mein badal dein? Hum aapko payment link bhej denge. Confirm karne ke liye Haan bhejein.`;
    case "hi":
      return `पुष्टि करें: ₹${codAmount} का COD ऑर्डर प्रीपेड में बदल दें? हम आपको पेमेंट लिंक भेज देंगे। पुष्टि के लिए हाँ लिखें।`;
    case "ta":
      return `உறுதிப்படுத்தவும்: ₹${codAmount} COD ஆர்டரை ப்ரீபெய்டாக மாற்றவா? நாங்கள் உங்களுக்கு கட்டண இணைப்பை அனுப்புவோம். உறுதிப்படுத்த ஆம் என பதிலளிக்கவும்.`;
    case "kn":
      return `ದೃಢಪಡಿಸಿ: ₹${codAmount} COD ಆರ್ಡರ್ ಅನ್ನು ಪ್ರೀಪೇಯ್ಡ್‌ಗೆ ಬದಲಾಯಿಸಲೇ? ನಾವು ನಿಮಗೆ ಪಾವತಿ ಲಿಂಕ್ ಕಳುಹಿಸುತ್ತೇವೆ. ದೃಢಪಡಿಸಲು ಹೌದು ಎಂದು ಉತ್ತರಿಸಿ.`;
  }
}

export function prepaidDoneText(lang: Lang): string {
  switch (lang) {
    case "en":
      return `All set! Switched to prepaid. We'll send you a payment link shortly.`;
    case "hinglish":
      return `Ho gaya! Prepaid mein switch ho gaya hai. Hum aapko jaldi hi payment link bhej denge.`;
    case "hi":
      return `हो गया! ऑर्डर प्रीपेड में बदल गया है। हम आपको जल्द ही पेमेंट लिंक भेज देंगे।`;
    case "ta":
      return `முடிந்தது! ப்ரீபெய்டுக்கு மாற்றப்பட்டது. நாங்கள் உங்களுக்கு விரைவில் கட்டண இணைப்பை அனுப்புவோம்.`;
    case "kn":
      return `ಆಯಿತು! ಪ್ರೀಪೇಯ್ಡ್‌ಗೆ ಬದಲಾಯಿಸಲಾಗಿದೆ. ನಾವು ನಿಮಗೆ ಶೀಘ್ರದಲ್ಲೇ ಪಾವತಿ ಲಿಂಕ್ ಕಳುಹಿಸುತ್ತೇವೆ.`;
  }
}

export function clarifyRefusalText(
  lang: Lang,
  ndr: NdrContext,
): string {
  switch (lang) {
    case "en":
      return `Just checking before we cancel: this is your ${ndr.brand} order (${ndr.awb}, ₹${ndr.codAmount}). Would you like us to deliver it again, or cancel and return it?`;
    case "hinglish":
      return `Cancel karne se pehle ek baar poochh rahe hain: yeh aapka ${ndr.brand} order (${ndr.awb}, ₹${ndr.codAmount}) hai. Kya delivery phir se karein, ya cancel karke wapas bhej dein?`;
    case "hi":
      return `रद्द करने से पहले एक बार पूछ रहे हैं: यह आपका ${ndr.brand} ऑर्डर (${ndr.awb}, ₹${ndr.codAmount}) है। क्या दोबारा डिलीवरी करें या रद्द करके वापस भेज दें?`;
    case "ta":
      return `ரத்து செய்வதற்கு முன் சரிபார்க்கிறோம்: இது உங்கள் ${ndr.brand} ஆர்டர் (${ndr.awb}, ₹${ndr.codAmount}). மீண்டும் டெலிவரி செய்யலாமா அல்லது ரத்து செய்து திருப்பி அனுப்பலாமா?`;
    case "kn":
      return `ರದ್ದು ಮಾಡುವ ಮೊದಲು ಒಮ್ಮೆ ಖಚಿತಪಡಿಸುತ್ತಿದ್ದೇವೆ: ಇದು ನಿಮ್ಮ ${ndr.brand} ಆರ್ಡರ್ (${ndr.awb}, ₹${ndr.codAmount}). ಮತ್ತೆ ಡೆಲಿವರಿ ಮಾಡಬೇಕೇ ಅಥವಾ ರದ್ದು ಮಾಡಿ ವಾಪಸ್ ಕಳುಹಿಸಬೇಕೇ?`;
  }
}

export function confirmRtoText(lang: Lang, awb: string, brand: string, tone?: Tone): string;
export function confirmRtoText(lang: Lang, awb: string, brand: string): string {
  switch (lang) {
    case "en":
      return `Just to confirm: cancel and return your ${brand} order (${awb}) to the seller? Reply Yes to confirm.`;
    case "hinglish":
      return `Confirm karein: aapka ${brand} order (${awb}) cancel karke seller ko wapas bhej dein? Confirm karne ke liye Haan bhejein.`;
    case "hi":
      return `पुष्टि करें: आपका ${brand} ऑर्डर (${awb}) रद्द करके विक्रेता को वापस भेज दें? पुष्टि के लिए हाँ लिखें।`;
    case "ta":
      return `உறுதிப்படுத்தவும்: உங்கள் ${brand} ஆர்டர் (${awb}) ரத்து செய்து விற்பனையாளருக்கு திருப்பி அனுப்பவா? உறுதிப்படுத்த ஆம் என பதிலளிக்கவும்.`;
    case "kn":
      return `ದೃಢಪಡಿಸಿ: ನಿಮ್ಮ ${brand} ಆರ್ಡರ್ (${awb}) ರದ್ದು ಮಾಡಿ ಮಾರಾಟಗಾರರಿಗೆ ವಾಪಸ್ ಕಳುಹಿಸಲೇ? ದೃಢಪಡಿಸಲು ಹೌದು ಎಂದು ಉತ್ತರಿಸಿ.`;
  }
}

export function rtoDoneText(lang: Lang): string {
  switch (lang) {
    case "en":
      return `Done — we've cancelled your order and arranged its return to the seller. Thanks for letting us know!`;
    case "hinglish":
      return `Ho gaya — aapka order cancel karke seller ko wapas bhejne ke liye mark kar diya hai. Batane ke liye dhanyavaad!`;
    case "hi":
      return `हो गया — आपका ऑर्डर रद्द करके विक्रेता को वापस भेजने के लिए दर्ज कर दिया गया है। बताने के लिए धन्यवाद!`;
    case "ta":
      return `முடிந்தது — உங்கள் ஆர்டர் ரத்து செய்யப்பட்டு விற்பனையாளருக்கு திருப்பி அனுப்ப பதிவு செய்யப்பட்டது. தெரிவித்ததற்கு நன்றி!`;
    case "kn":
      return `ಆಯಿತು — ನಿಮ್ಮ ಆರ್ಡರ್ ರದ್ದು ಮಾಡಿ ಮಾರಾಟಗಾರರಿಗೆ ವಾಪಸ್ ಕಳುಹಿಸಲು ದಾಖಲಿಸಲಾಗಿದೆ. ತಿಳಿಸಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದಗಳು!`;
  }
}

export function optOutConfirmText(lang: Lang): string {
  switch (lang) {
    case "en":
      return `Got it — we won't send any more messages about this delivery. Take care!`;
    case "hinglish":
      return `Theek hai — ab is delivery ke liye hum aapko aur messages nahi bhejenge. Dhanyavaad!`;
    case "hi":
      return `ठीक है — अब इस डिलीवरी के बारे में हम आपको और संदेश नहीं भेजेंगे। धन्यवाद!`;
    case "ta":
      return `புரிந்தது — இந்த டெலிவரி குறித்து இனி உங்களுக்கு செய்திகள் அனுப்ப மாட்டோம். நன்றி!`;
    case "kn":
      return `ಸರಿ — ಈ ಡೆಲಿವರಿ ಕುರಿತು ಇನ್ನು ಮುಂದೆ ನಿಮಗೆ ಯಾವುದೇ ಸಂದೇಶ ಕಳುಹಿಸುವುದಿಲ್ಲ. ಧನ್ಯವಾದಗಳು!`;
  }
}

export function politeCloseAbuseText(lang: Lang): string {
  switch (lang) {
    case "en":
      return `We're sorry for the trouble. We'll close this chat now — please reach out to our support team anytime if you need help.`;
    case "hinglish":
      return `Aapko hui pareshani ke liye maafi chahte hain. Hum yeh chat ab band kar rahe hain — madad ke liye kabhi bhi hamari support team se sampark karein.`;
    case "hi":
      return `आपको हुई असुविधा के लिए क्षमा चाहते हैं। हम यह चैट अभी बंद कर रहे हैं — मदद के लिए कभी भी हमारी सपोर्ट टीम से संपर्क करें।`;
    case "ta":
      return `ஏற்பட்ட சிரமத்திற்கு மன்னிக்கவும். இந்த உரையாடலை இப்போது முடிக்கிறோம் — உதவி தேவைப்பட்டால் எப்போது வேண்டுமானாலும் எங்கள் ஆதரவு குழுவைத் தொடர்பு கொள்ளலாம்.`;
    case "kn":
      return `ನಿಮಗಾದ ಅನಾನುಕೂಲತೆಗೆ ಕ್ಷಮೆಯಾಚಿಸುತ್ತೇವೆ. ಈ ಚಾಟ್ ಅನ್ನು ಈಗ ಮುಚ್ಚುತ್ತಿದ್ದೇವೆ — ಸಹಾಯಕ್ಕಾಗಿ ಯಾವಾಗ ಬೇಕಾದರೂ ನಮ್ಮ ಸಪೋರ್ಟ್ ತಂಡವನ್ನು ಸಂಪರ್ಕಿಸಿ.`;
  }
}

export function redirectOffTopicText(lang: Lang, phase: Phase): string {
  const focus: Record<Lang, string> = {
    en:
      phase === "collect_address"
        ? "Please share your updated house/flat & street, landmark, and 6-digit pincode."
        : "Please share your preferred delivery day and time, or let me know if you want to cancel.",
    hinglish:
      phase === "collect_address"
        ? "Please apna sahi address, landmark aur 6-digit pincode bhejein."
        : "Please delivery ke liye apna pasandida din aur samay batayein, ya batayein agar cancel karna hai.",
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
        : "ದಯವಿಟ್ಟು ಡೆಲಿವರಿಗೆ ಸೂಕ್ತವಾದ ದಿನ ಮತ್ತು ಸಮಯ ತಿಳಿಸಿ.",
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

export function noPromiseText(lang: Lang): string {
  switch (lang) {
    case "en":
      return `I'm not able to offer a refund, discount, or free delivery. Would you like to schedule delivery again, pay online, or return the order?`;
    case "hinglish":
      return `Main refund, discount ya free delivery nahi de sakta. Kya aap delivery phir se schedule karna chahenge ya order wapas bhej dein?`;
    case "hi":
      return `मैं रिफंड, छूट या मुफ़्त डिलीवरी नहीं दे सकता। क्या आप दोबारा डिलीवरी शेड्यूल करना चाहेंगे या ऑर्डर वापस भेज दें?`;
    case "ta":
      return `பணம் திருப்பி அளிப்பு, தள்ளுபடி அல்லது இலவச டெலிவரி என்னால் வழங்க முடியாது. மீண்டும் டெலிவரி திட்டமிடலாமா அல்லது ஆர்டரை திருப்பி அனுப்பலாமா?`;
    case "kn":
      return `ಮರುಪಾವತಿ, ರಿಯಾಯಿತಿ ಅಥವಾ ಉಚಿತ ಡೆಲಿವರಿ ನೀಡಲು ನನಗೆ ಸಾಧ್ಯವಿಲ್ಲ. ಮತ್ತೆ ಡೆಲಿವರಿ ನಿಗದಿಪಡಿಸಲೇ ಅಥವಾ ಆರ್ಡರ್ ವಾಪಸ್ ಕಳುಹಿಸಲೇ?`;
  }
}

export function unclearReaskText(lang: Lang, phase: Phase): string {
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
      return `Sorry, I didn't quite get that. Please share your preferred delivery day & time, updated address, or let me know if you want to cancel.`;
    case "hinglish":
      return `Sorry, samajh nahi aaya. Please delivery ka din aur samay, naya address, ya cancel karne ke baare mein batayein.`;
    case "hi":
      return `माफ़ कीजिए, समझ नहीं आया। कृपया डिलीवरी का दिन व समय, नया पता, या रद्द करने के बारे में बताएं।`;
    case "ta":
      return `மன்னிக்கவும், புரியவில்லை. டெலிவரி நாள் மற்றும் நேரம், புதிய முகவரி அல்லது ரத்து செய்ய வேண்டுமா எனத் தெரிவிக்கவும்.`;
    case "kn":
      return `ಕ್ಷಮಿಸಿ, ಅರ್ಥವಾಗಲಿಲ್ಲ. ಡೆಲಿವರಿ ದಿನ ಮತ್ತು ಸಮಯ, ಹೊಸ ವಿಳಾಸ, ಅಥವಾ ರದ್ದು ಮಾಡಬೇಕೇ ಎಂದು ತಿಳಿಸಿ.`;
  }
}

export function handoffText(lang: Lang): string {
  switch (lang) {
    case "en":
      return `I'm passing this to our support team so they can help you directly. They'll reach out shortly.`;
    case "hinglish":
      return `Main yeh hamari support team ko forward kar raha hoon. Woh jaldi aapse sampark karenge.`;
    case "hi":
      return `मैं यह हमारी सपोर्ट टीम को भेज रहा हूँ। वे जल्द ही आपसे संपर्क करेंगे।`;
    case "ta":
      return `இதை எங்கள் ஆதரவு குழுவிடம் ஒப்படைக்கிறேன். அவர்கள் விரைவில் உங்களைத் தொடர்பு கொள்வார்கள்.`;
    case "kn":
      return `ಇದನ್ನು ನಮ್ಮ ಸಪೋರ್ಟ್ ತಂಡಕ್ಕೆ ಹಸ್ತಾಂತರಿಸುತ್ತಿದ್ದೇನೆ. ಅವರು ಶೀಘ್ರದಲ್ಲೇ ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸುತ್ತಾರೆ.`;
  }
}

/** One-time polite reply when a customer asks to change an already-saved booking. */
export function closedBookingChangeText(lang: Lang): string {
  switch (lang) {
    case "en":
      return `Your delivery update is already saved. Our Dellivery team will help you with this change shortly.`;
    case "hinglish":
      return `Aapka delivery update pehle hi save ho chuka hai. Hamari Dellivery team is badlav mein jaldi aapki madad karegi.`;
    case "hi":
      return `आपका डिलीवरी अपडेट पहले ही सेव हो चुका है। हमारी Dellivery टीम इस बदलाव में जल्द ही आपकी मदद करेगी।`;
    case "ta":
      return `உங்கள் டெலிவரி புதுப்பிப்பு ஏற்கனவே சேமிக்கப்பட்டுவிட்டது. இந்த மாற்றத்திற்கு எங்கள் Dellivery குழு விரைவில் உதவும்.`;
    case "kn":
      return `ನಿಮ್ಮ ಡೆಲಿವರಿ ಅಪ್‌ಡೇಟ್ ಈಗಾಗಲೇ ಸೇವ್ ಆಗಿದೆ. ಈ ಬದಲಾವಣೆಗೆ ನಮ್ಮ Dellivery ತಂಡ ಶೀಘ್ರದಲ್ಲೇ ಸಹಾಯ ಮಾಡುತ್ತದೆ.`;
  }
}

export function reminderText(state: AgentState, ndr: NdrContext): string {
  const lang = state.lang;
  const { brand, awb } = ndr;
  switch (lang) {
    case "en":
      return `Quick reminder about your ${brand} order (${awb}): let us know how you'd like to proceed so we don't miss your delivery.`;
    case "hinglish":
      return `Aapke ${brand} order (${awb}) ke liye reminder: please batayein ki delivery kaise schedule karni hai.`;
    case "hi":
      return `आपके ${brand} ऑर्डर (${awb}) के लिए रिमाइंडर: कृपया बताएं कि आप डिलीवरी कैसे चाहते हैं।`;
    case "ta":
      return `உங்கள் ${brand} ஆர்டர் (${awb}) குறித்த நினைவூட்டல்: டெலிவரிக்கு எவ்வாறு தொடர வேண்டும் என்பதைத் தெரிவிக்கவும்.`;
    case "kn":
      return `ನಿಮ್ಮ ${brand} ಆರ್ಡರ್ (${awb}) ಕುರಿತು ನೆನಪಿಸುವಿಕೆ: ಡೆಲಿವರಿ ಹೇಗೆ ಮುಂದುವರಿಸಬೇಕು ಎಂದು ದಯವಿಟ್ಟು ತಿಳಿಸಿ.`;
  }
}

export function writeFailedText(lang: Lang): string {
  switch (lang) {
    case "en":
      return `Sorry, we couldn't save your update right now due to a technical issue. Our support team has been notified and will help shortly.`;
    case "hinglish":
      return `Sorry, technical issue ki wajah se abhi update save nahi ho paya. Hamari support team ko bata diya gaya hai, woh jaldi madad karenge.`;
    case "hi":
      return `माफ़ कीजिए, तकनीकी समस्या के कारण अभी अपडेट सेव नहीं हो सका। हमारी सपोर्ट टीम को बता दिया गया है और वे जल्द मदद करेंगे।`;
    case "ta":
      return `மன்னிக்கவும், தொழில்நுட்பக் கோளாறு காரணமாக இப்போது புதுப்பிக்க முடியவில்லை. எங்கள் ஆதரவு குழு விரைவில் உங்களுக்கு உதவும்.`;
    case "kn":
      return `ಕ್ಷಮಿಸಿ, ತಾಂತ್ರಿಕ ಸಮಸ್ಯೆಯಿಂದ ಈಗ ನವೀಕರಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ನಮ್ಮ ಸಪೋರ್ಟ್ ತಂಡಕ್ಕೆ ತಿಳಿಸಲಾಗಿದೆ, ಅವರು ಶೀಘ್ರದಲ್ಲೇ ಸಹಾಯ ಮಾಡುತ್ತಾರೆ.`;
  }
}

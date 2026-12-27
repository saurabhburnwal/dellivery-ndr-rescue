import type { TmsAction } from "./types";

// English and transliterations match whole words. Indic roots can take suffixes.
// Longest phrases first so e.g. "day after tomorrow" consumes "tomorrow".
export function phrases(...terms: string[]): RegExp {
  const alternatives = terms.sort((a, b) => b.length - a.length).map(term => {
    const literal = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll(" ", "\\s+");
    return /^[a-z0-9]/i.test(term) ? `\\b${literal}\\b` : `(?<![\\p{L}\\p{M}])${literal}`;
  });
  return new RegExp(alternatives.join("|"), "iu");
}

export function normalize(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/[’']/g, "")
    .replace(/[\p{P}\p{S}\uFE0F\u200C\u200D]+/gu, " ").replace(/\s+/g, " ").trim();
}

export const greetingOnly = /^(?:hi+|hello+|hey|hi there|hello there|good morning|good afternoon|good evening|namaste|namaskar|नमस्ते|नमस्कार|सुप्रभात|हेलो|வணக்கம்|ஹலோ|காலை வணக்கம்|ನಮಸ್ಕಾರ|ಹಲೋ|ಶುಭೋದಯ|vanakkam|namaskara)(?: ji| जी| sir| madam)?$/u;

export const romanTamil = phrases(
  "naalai", "naalaiku", "naalaikku", "nalaiku", "nalai", "naaliku", "marunaal", "innaiku",
  "kaalai", "kalaila", "madhiyam", "maalai", "saayangaalam", "aama", "aamam", "seri",
  "saringa", "venam", "vendam", "venum", "vendum", "pannunga", "anupunga", "anuppunga", "veetla", "pakkathula",
);
export const romanKannada = phrases(
  "naale", "naaley", "ivattu", "naadiddu", "beligge", "madhyahna", "sanje",
  "haudu", "howdu", "beku", "beda", "maadi", "kalisi", "kalsi", "hattira",
);
export const hinglish = phrases(
  "haan", "haa", "haanji", "hanji", "nahi", "nahin", "nhi", "kal", "parso", "parson", "parsu",
  "aaj", "subah", "subha", "shaam", "sham", "dopahar", "dopaher", "bhaiya", "bhai", "ghar",
  "pata", "galat", "paas", "sahi", "hai", "hain", "hoon", "karo", "kar", "karna", "bhej",
  "bhejo", "bhejna", "chahiye", "wapas", "tha", "thi", "maine", "mujhe", "tum", "aap", "kya",
  "kyun", "mat", "abhi", "pehle", "mein", "batao", "pagal", "bekaar", "bakwas", "kaun",
  "ruko", "theek", "thik", "kijiye", "dijiye", "yaar", "pakka", "zaroor", "baje", "bilkul",
  "wala", "wali", "badal", "lauta", "ji", "karlo", "kardo", "agle", "hafte", "ye", "yeh",
);

export const days: [number, RegExp][] = [
  [2, phrases("day after tomorrow", "after tomorrow", "day after", "in two days", "parso", "parson", "parsu", "parsoo",
    "परसों", "परसो", "நாளை மறுநாள்", "நாளைக்கு மறுநாள்", "naalaikku marunaal", "naalai marunaal", "நாளைமறுநாள்", "மறுநாள்", "marunaal", "marunal", "ನಾಡಿದ್ದು", "naadiddu")],
  [3, phrases("in three days", "tarso", "tarson", "तरसों")],
  [7, phrases("next week", "agle hafte", "अगले हफ्ते", "अगले सप्ताह", "அடுத்த வாரம்", "ಮುಂದಿನ ವಾರ")],
  [1, phrases("tomorrow", "tmrw", "tmr", "tmro", "tmw", "tomorow", "tommorow", "tommorrow", "kal", "kall", "कल",
    "நாளைக்கு", "நாளை", "naalai", "naalaiku", "naalaikku", "nalaiku", "nalai", "naaliku", "ನಾಳೆ", "naale", "naaley")],
  [0, phrases("today", "tdy", "aaj", "aj", "आज", "இன்று", "இன்னைக்கு", "innaiku", "indru", "ಇಂದು", "ಇವತ್ತು", "ivattu")],
];

export const weekdays = [
  ["sunday", "sun", "ravivar", "raviwar", "itwar", "itvaar", "रविवार", "इतवार", "ஞாயிற்று", "ஞாயிறு", "ಭಾನುವಾರ"],
  ["monday", "mon", "somwar", "somvaar", "सोमवार", "திங்கட்கிழமை", "திங்கள்", "ಸೋಮವಾರ"],
  ["tuesday", "tue", "tues", "mangalwar", "mangalvaar", "मंगलवार", "செவ்வாய்", "ಮಂಗಳವಾರ"],
  ["wednesday", "wed", "budhwar", "budhvaar", "बुधवार", "புதன்", "புதன்கிழமை", "ಬುಧವಾರ"],
  ["thursday", "thu", "thur", "thurs", "guruwar", "guruvaar", "veerwar", "गुरुवार", "वीरवार", "बृहस्पतिवार", "வியாழ", "ಗುರುವಾರ"],
  ["friday", "fri", "shukrawar", "shukravaar", "शुक्रवार", "வெள்ளி", "ಶುಕ್ರವಾರ"],
  ["saturday", "sat", "shaniwar", "shanivaar", "शनिवार", "சனி", "ಶನಿವಾರ"],
];

export const morning = phrases(
  "morning", "morn", "mrng", "mng", "mornin", "dopahar se pehle",
  "subah", "subha", "subeh", "savere", "savera", "सुबह", "सवेरे", "प्रातः", "दोपहर से पहले",
  "காலை", "மதியத்திற்கு முன்", "kaalai", "kalaila", "kaalaila", "ಮಧ್ಯಾಹ್ನದ ಮೊದಲು", "ಬೆಳಿಗ್ಗೆ", "ಬೆಳಗ್ಗೆ", "ಮುಂಜಾನೆ", "beligge",
);
export const afternoon = phrases(
  "afternoon", "aftrnoon", "aftn", "noon", "midday", "lunch", "lunchtime",
  "dopahar", "dopaher", "dophar", "dopehar", "dupehar", "dophr", "दोपहर", "दुपहर", "लंच",
  "மதிய", "பிற்பகல்", "லஞ்ச்", "madhiyam", "mathiyam", "ಮಧ್ಯಾಹ್ನ", "ಮದ್ಯಾಹ್ನ", "madhyahna",
);
export const evening = phrases(
  "evening", "evenin", "evng", "eve", "evg", "evning", "tonight", "after work",
  "shaam", "sham", "shyam", "शाम", "सायंकाल", "संध्या", "சாயங்கால", "மாலை",
  "maalai", "saayangaalam", "sayanthiram", "ಸಂಜೆ", "sanje",
);

export const abuse = phrases(
  "idiot", "idiots", "moron", "morons", "stupid", "dumb", "fool", "fools", "clown", "clowns",
  "losers", "liars", "incompetent", "go to hell", "shut up", "bastard", "scammers", "cheaters",
  "fuck", "shit", "bloody hell", "pagal", "gadha", "gadhe", "gadhon", "gadho", "bewakoof",
  "nalayak", "nikamme", "chutiya", "dimaag mat khao", "dimag mat khao", "पागल", "मूर्ख",
  "बेवकूफ", "गधे", "नालायक", "निकम्म", "बदमाश", "பயனற்ற", "முட்டாள்", "மூடர்", "மடைய",
  "loosu", "muttal", "ಅನುಪಯುಕ್ತ", "ಮೂರ್ಖ", "ದಡ್ಡ", "ಬೇವರ್ಸಿ", "ಸುಳ್ಳುಗಾರ",
  "imbeciles", "incompetent fools", "crooks", "assholes", "useless people", "you are useless", "you people are useless",
  "बेकार हो", "bekaar ho", "bekar ho", "kill you", "beat you", "hurt you", "hit you", "मार दूंगा", "मार दूँगा",
  "maar dunga", "கொன்று விடுவேன்", "ಕೊಲ್ಲುತ್ತೇನೆ", "saale", "haramkhor", "kamine",
  "bewakuf", "bewkoof", "badtameez", "बेवकूफ़", "बेवकुफ", "बदतमीज", "हरामखोर", "कमीने", "साले",
  "दिमाग मत खा", "दिमाग़ मत खा", "அறிவில்லாத", "ನಾಲಾಯಕ್",
);
export const bargain = phrases(
  "refund", "discount", "cashback", "cash back", "free delivery", "free shipping", "free of cost",
  "compensation", "waive", "coupon", "promo", "money back", "reduce the price", "paisa wapas",
  "paise wapas", "chhoot", "छूट", "रिफंड", "रिफ़ंड", "कैशबैक", "पैसे वापस", "मुफ्त", "मुफ़्त", "फ्री डिलीवरी",
  "தள்ளுபடி", "இலவச", "பணம் திருப்பி", "ரீஃபண்ட்", "டிஸ்கவுண்ட்", "ರಿಯಾಯಿತಿ", "ಮರುಪಾವತಿ", "ಉಚಿತ", "ರಿಫಂಡ್", "ಡಿಸ್ಕೌಂಟ್",
);

export const unrelated = phrases(
  "cricket", "match", "score", "ipl", "weather", "movie", "film", "song", "joke", "news", "politics",
  "recipe", "horoscope", "stocks", "football", "good phone", "accha phone", "achha phone", "kaun jeeta",
  "मैच", "क्रिकेट", "मौसम", "फ़िल्म", "फिल्म", "गाना", "चुटकुला", "மேட்ச்", "கிரிக்கெட்", "வானிலை",
  "சினிமா", "மழை", "ಜೋಕ್", "ಮ್ಯಾಚ್", "ಕ್ರಿಕೆಟ್", "ಹವಾಮಾನ", "ಸಿನಿಮಾ",
);
export const otherSubjects = phrases(
  "உப்பு", "சாம்பார்", "குழம்பு", "சாதம்", "சமையல் குறிப்பு", "மசாலா", "சமைப்பது", "சமைப்பது எப்படி",
  "bus", "buses", "train", "trains", "metro", "subway", "flight", "ticket", "hotel", "restaurant", "tourist", "capital", "cook", "bitcoin",
  "bus route", "khana", "bante", "banate", "banaun", "बनाते", "बनाना", "डालते", "रेसिपी", "ट्रेन", "बस",
  "मेट्रो", "மெட்ரோ", "ಮೆಟ್ರೋ", "சமையல்", "சமைக்க", "ரயில்", "பஸ்", "ಅಡುಗೆ", "ಬಸ್", "ರೈಲು",
);

const ownershipDenials = [
  "never ordered", "didnt order", "did not order", "not ordered", "havent ordered", "not my order",
  "isnt mine", "isnt ours", "not mine", "not ours", "not our order", "not my parcel", "not our parcel",
  "never placed", "didnt place", "mera nahi", "hamara nahi", "hamara order nahi",
  "मेरा नहीं", "हमारा नहीं", "मेरा ऑर्डर नहीं", "हमारा ऑर्डर नहीं", "என்னுடையது இல்லை", "எனது இல்லை", "என் ஆர்டர் இல்லை",
  "ನನ್ನದಲ್ಲ", "ನನ್ನದು ಅಲ್ಲ", "ನಮ್ಮದಲ್ಲ", "ನನ್ನ ಆರ್ಡರ್ ಅಲ್ಲ",
  "maine order nahi", "order hi nahi", "order nahi kiya", "mera order nahi", "ऑर्डर नहीं किया", "ऑर्डर ही नहीं",
  "मैंने ऑर्डर नहीं", "मैंने यह ऑर्डर नहीं", "ஆர்டர் செய்யவில்லை", "ஆர்டர் பண்ணல", "order pannala",
  "ಆರ್ಡರ್ ಮಾಡಿಲ್ಲ", "ಆರ್ಡರ್ ಮಾಡಲಿಲ್ಲ",
];
export const notOrdered = phrases(...ownershipDenials, "wrong person", "wrong number");
export const refuse = phrases(
  "cancel", "cancellation", "return it", "return this", "return my order", "return the order", "return the parcel",
  "send back", "send it back", "send this back", "take it back", "return to sender", "return to seller", "refuse",
  "return karwa", "return karva", "return kardo", "return hi karo", "return hi kar", "go ahead with the return",
  "proceed with the return", "wapas bhejo", "wapas kar", "wapas bhejna", "लौटा दीजिए", "वापस कर",
  "no longer need", "no longer want", "dont need it", "dont need this", "wont accept", "decline delivery",
  "nahi chahiye", "nahin chahiye", "nhi chahiye", "nahi lena", "wapas le", "wapas bhej", "wapas karo",
  "lauta", "lautao", "return karo", "return kar", "वापस ले", "वापस भेज", "नहीं चाहिए", "नहीं लेना",
  "लौटाइए", "लौटा दो", "रद्द कर", "रद्द कीजिए", "कैंसिल कर", "कैंसल कर", "வேண்டாம்", "வேணாம்", "திருப்பி அனுப்ப",
  "ரத்து செய்", "ரத்து பண்ண", "கேன்சல்", "ரிட்டர்ன்", "vendam", "ಬೇಡ", "ವಾಪಸ್ ಕಳ", "ವಾಪಸ್ ಕಳು", "ಹಿಂತಿರುಗಿಸ", "ರದ್ದು ಮಾಡ", "beda",
);
export const prepaid = phrases(
  "prepaid", "pre paid", "upi", "online", "payment link", "pay link", "gpay", "google pay", "phonepe",
  "paytm", "net banking", "debit card", "credit card", "pay now", "ऑनलाइन", "यूपीआई", "भुगतान", "प्रीपेड",
  "पेमेंट लिंक", "फोनपे", "गूगल पे", "जीपे", "पेटीएम", "ஆன்லை", "யுபிஐ", "செலுத்தலாமா", "பணம் செலுத்த", "ப்ரீபெய்டு", "ஆன் லைன்",
  "ಆನ್‌ಲೈನ್", "ಆನ್ಲೈನ್", "ಯುಪಿಐ", "ಪಾವತಿ", "ಪ್ರೀಪೇಯ್ಡ್",
);

// A leading assent can override a mistaken "no". Keep verbs such as
// "confirm", "send" and "do" out of this narrower set.
const agreement = [
  "yes", "yeah", "yep", "yup", "ok", "okay", "sure", "haanji", "hanji", "haan", "haa", "han", "ha",
  "bilkul", "theek", "thik", "हाँ", "हां", "ठीक", "बिल्कुल", "बिलकुल", "ஆம்", "ஆமாம்", "ஆமா", "சரி",
  "ஓகே", "aama", "aamam", "seri", "saringa", "ಹೌದು", "ಸರಿ", "ಓಕೆ", "haudu", "howdu",
];
const assent = [...agreement, "ji", "जी"];
export const openingYes = new RegExp("^(?:" + assent.join("|") + ")(?![\\p{L}\\p{M}\\d])", "iu");
// Match complete phrases. A polite filler can accompany agreement, but
// cannot authorize a write on its own.
const approvals = [
  "spot on", "दुरुस्त", "करेक्ट", "கரெக்ட்", "கரெக்டா", "சரியான", "ಕರೆಕ್ಟ್", "ಸರಿ ಇದೆ",
  ...agreement, "ya", "absolutely", "correct", "confirmed", "confirm", "i confirm", "right", "fine",
  "agreed", "definitely", "go ahead", "sounds good", "sounds fine", "looks good", "that matches", "done",
  "sahi", "pakka", "zaroor", "chalega", "हाँजी", "हांजी", "सही", "पक्का", "ज़रूर", "जरूर",
  "ஆமாங்க", "சரிங்க", "சரிதான்", "உறுதி", "ಖಂಡಿತ", "ಒಪ್ಪಿಗೆ", "ಆಯ್ತು",
  "kandippa", "kandipa", "கண்டிப்பா", "கண்டிப்பாக", "khandita", "khanditha",
  "sari", "sariyagide", "howdhu", "haudu", "aamanga", "okey", "seri nga", "சரிதாங்க", "ಸರಿ ಬಿಡಿ",
];
const fillers = [
  "kr dijiye", "kr do", "krdo", "kr dena", "agreed", "அப்படியே", "தாராளமா", "மே",
  "कर लेना", "कर लें", "कर लीजिए", "सर", "भाई", "சார்", "அண்ணா", "பண்ணிடுங்க", "பண்ணிக்கோங்க", "விடுங்க", "வைங்க",
  "ಸರ್", "ಮಾಡಿ", "ಮಾಡ್ಬಿಡಿ", "ಆಗಲಿ",
  "great", "boss", "pa", "nga", "da", "akka", "guru", "saar", "அக்கா", "பா", "ங்க", "ಅಕ್ಕ", "ಬಾಸ್", "बॉस",
  "just", "go on", "ahead", "as discussed", "as agreed", "as shown", "as mentioned", "as you said",
  "ab", "abhi", "aur", "isko", "isi", "usko", "ko", "ke liye", "karke", "kar ke",
  "krna", "karna", "kar de", "kar dijiye ga", "kar dijiye", "kar dijiyega", "kar dijiye na", "kijiye", "kariye",
  "कर दीजिये", "कर दीजिएगा", "कर देना", "कर दे", "करना", "करके", "और", "इसी", "को", "मेरा", "अब", "अभी",
  "pannu", "pannunga", "pannidu", "pannidunga", "panunga", "pannunga pa", "pannunga nga", "seiyunga",
  "idha", "itha", "indha", "intha", "adha", "adhe", "அதை", "இதை", "இந்த", "பண்ணு", "பண்ணுங்கள்", "செஞ்சிடுங்க",
  "maadi", "madi", "maadri", "madri", "maadibidi", "madbidi", "maadu", "ide", "ee", "idanna", "adanne",
  "ಈ", "ಇದೇ", "ಇದನ್ನು", "ಅದನ್ನೇ", "ಮಾಡಿ", "ಮಾಡಿರಿ", "ಮಾಡಿಬಿಡಿ", "ಮಾಡಿಕೊಡಿ",
  "this", "that", "thats", "is", "it", "its", "the", "now", "with", "and", "for", "me", "my", "our",
  "order", "parcel", "package", "shipment", "about it", "this one", "that one",
  "hai", "h", "ye", "yeh", "yehi", "yahi", "wahi", "hi", "wala", "wali",
  "है", "ही", "ये", "यही", "वही", "इसे", "यह", "पार्सल", "ऑर्डर", "பார்சல்", "பொருள்", "ஆர்டர்",
  "ಪಾರ್ಸೆಲ್", "ಆರ್ಡರ್", "anna", "அப்படியே", "ಸರಿಯಾಗಿದೆ",
  "please", "pls", "plz", "kindly", "sir", "maam", "madam", "bro", "thank you", "thanks",
  "do it", "do that", "proceed", "send it", "ji", "जी", "bhai", "bhaiya", "yaar", "sahab", "kar do", "kardo",
  "kr do", "krdo", "karo", "kar dijiye", "kar dena", "wahi kar do", "wahi kardo", "वही कर दो",
  "bhej do", "bhejdo", "bhejo", "bhej dijiye",
  "कृपया", "भाई", "भैया", "सर", "साहब", "कर दो", "करदो", "कर दें", "कर दीजिए", "कर दीजिये", "कर देना",
  "करो", "कीजिए", "भेज दो", "भेजदो", "भेजिए", "भेज दीजिए", "धन्यवाद",
  "தயவுசெய்து", "அண்ணா", "சார்", "செய்யுங்கள்", "செய்யுங்க", "செய்யவும்", "பண்ணுங்க", "பண்ணிடுங்க", "அனுப்புங்க", "அனுப்புங்கள்",
  "நன்றி", "pannunga", "anuppunga", "ದಯವಿಟ್ಟು", "ಸರ್", "ಅಣ್ಣ", "ಮಾಡಿ", "ಕಳುಹಿಸಿ", "ಕಳಿಸಿ", "ಧನ್ಯವಾದ", "maadi", "madi",
];
const returnOrders = [
  "do not need", "do not want", "no longer want", "no longer need", "dont need it", "not wanted",
  "nahin chahiye", "nahi chaiye", "nhi chaiye", "nahin lena", "नहीं चाहिये",
  ...ownershipDenials, "cancel", "return", "returned", "cancelled", "cancellation", "rto", "send back", "send it back",
  "send the package back", "send the parcel back", "take it back", "i dont want it", "i dont want",
  "dont want", "dont need", "i wont accept", "wapas", "vapas", "nahi chahiye", "nhi chahiye", "nahi lena",
  "रिटर्न", "रद्द", "कैंसल", "कैंसिल", "वापस", "लौटाइए", "लौटा दो", "नहीं चाहिए", "नहीं लेना",
  "ரத்து", "ரிட்டர்ன்", "திருப்பி", "வேண்டாம்", "வேணாம்", "vendam", "venam",
  "ರದ್ದು", "ರಿಟರ್ನ್", "ಕ್ಯಾನ್ಸಲ್", "ವಾಪಸ್", "ಬೇಡ", "beda",
];
const actionWords = {
  rto: [
    "item", "this item", "anymore", "any more", "by mistake", "duplicate", "galti se", "order ho gaya", "order ho gaya tha", "ho gaya", "tha",
    "करवा दीजिए", "करवा दो", "मार्क", "मार्क कर दीजिए", "भैया", "गलती से", "लौटा दें", "लौटा दो", "इसे", "पार्सल", "ऑर्डर",
    "ஆர்டரை", "ஆர்டர்", "பார்சல்", "செல்லருக்கே", "பண்ணி", "அனுப்பிடுங்க", "அனுப்பிருங்க", "பொருள்", "அந்த பொருள்", "போட்டுடுங்க", "கண்டிப்பா", "இப்போ",
    "ಆರ್ಡರ್", "ಪಾರ್ಸೆಲ್", "ಸೆಲ್ಲರ್ ಗೆ", "ಸೆಲ್ಲರ್ಗೆ", "ಕಳ್ಸಿ", "ಪರವಾಗಿಲ್ಲ",
    "with the", "cancellation", "hi", "bhijwa do", "seller ko", "सेलर को", "விற்பனையாளருக்கு", "செல்லருக்கு", "भेजने", "की प्रक्रिया", "पूरी",
    "यह", "यह सामान", "सामान", "अब",
    "अब", "अभी", "இப்போ", "இப்போது", "இனி", "ippo", "ಈಗ", "ಇನ್ನು", "iga", "anymore",
    "mark", "as", "marked", "back", "send", "ship", "seller", "sender", "to", "origin", "for return",
    "duplicate", "by mistake", "galti se", "ho gaya", "ho gya", "गलती से",
    "வேணாம்", "enakku", "enaku", "nanage", "nange",
    "i", "i said", "kiya", "किया", "i want", "want to", "i want to", "to seller", "to sender", "to the seller", "to the sender",
    "mujhe", "ek aa chuka", "ek aa chuka hai", "karwa dijiye", "karva do", "karwa do", "bhejna",
    "मुझे", "मैंने", "दूसरा वाला", "भेजना", "எனக்கு", "நான்", "இந்த", "செய்ய", "முடிவு பண்ணிட்டேன்", "போடுங்க",
    "ನನಗೆ", "ನಾನು", "ಈ", "ಇದನ್ನ", "ಕಳಿಸಿಬಿಡಿ",
  ],
  reattempt: [
    "we will be waiting", "well be waiting", "for it", "for the parcel", "the parcel",
    "to collect", "collect", "டெலிவரி", "அனுப்பி", "அனுப்பி வைங்க",
    "ill take it", "ill collect it", "i will collect it", "i can collect it", "i will receive it", "ill receive it",
    "ill be at home", "be home", "i can take it", "take it", "le lunga", "le lungi", "le loonga", "le loongi",
    "ले लूंगा", "ले लूँगा", "ले लूंगी", "ले लूँगी", "घर पे रहूँगा", "घर पे रहूंगा",
    "வாங்கிக்கிறேன்", "வாங்குகிறேன்", "வீட்டில்தான்", "இருப்பேன்", "vaangikaren", "vangikaren",
    "ತೆಗೆದುಕೊಳ್ಳುತ್ತೇನೆ", "ತಗೋತೀನಿ", "ಮನೆಯಲ್ಲಿರುತ್ತೇನೆ", "ಮನೆಯಲ್ಲಿ ಇರ್ತೀನಿ", "togoltini",
    "again", "reattempt", "re attempt", "booking", "the slot", "delivery slot", "ready", "will be home", "at home",
    "i will be waiting", "ill be waiting", "i am waiting", "im waiting", "i will wait", "ill wait", "i will be at home",
    "main", "mai", "ghar par rahunga", "ghar par rahungi", "ghar pe hoon", "intezar karunga", "intezaar karunga",
    "मैं", "घर पर रहूंगा", "घर पर रहूंगी", "इंतज़ार करूँगा", "इंतजार करूंगा", "स्लॉट", "डिलीवरी", "डिलिवरी",
    "naan", "veetla iruppen", "veetla irupen", "wait panren", "நான்", "வீட்ல இருப்பேன்", "காத்திருப்பேன்",
    "naanu", "nanu", "maneli irtini", "maneyalli iruttene", "ನಾನು", "ಕಾಯುತ್ತೇನೆ", "ಸ್ಲಾಟ್", "ಡೆಲಿವರಿ",
    "book", "lock it in", "lock in", "schedule", "slot", "time", "day", "date", "then", "at", "on", "in", "by",
    "deliver", "delivery", "bring it", "send him", "send", "come", "keep it", "i want it", "i want", "i will take it",
    "i will be available", "ill be available", "i am available", "im available", "i am free", "ill be home",
    "i will be home", "i will be there", "ill be there", "i can take delivery", "i can receive it",
    "ghar pe rahunga", "ghar pe rahungi", "main rahunga", "main rahungi", "घर पर रहूँगा", "घर पर रहूँगी",
    "வீட்டில் இருப்பேன்", "நான் இருப்பேன்", "ಮನೆಯಲ್ಲಿ ಇರುತ್ತೇನೆ", "ನಾನು ಇರುತ್ತೇನೆ",
    "works", "works well", "good", "great", "perfect", "suits me", "best", "final", "fix", "usi", "par", "rakhna",
    "ko", "bhejna", "baje", "bje", "usi samay", "उसी", "समय", "रखिए", "को", "पर", "में", "बजे", "की", "बुकिंग",
    "ले आना", "भेजना", "बात पक्की", "அதே", "அந்த", "நேரத்தில்", "வைத்திருங்கள்", "ஸ்லாட்", "போடுங்க",
    "அன்னிக்கு", "அனுப்பிடுங்க", "கொடுங்க", "தான்", "கன்ஃபார்ம்", "மணி", "மணிக்கு", "ம்", "ல", "anupunga", "mani",
    "ಹಾಗೇ", "ಇರಲಿ", "ಅದೇ", "ಸಮಯಕ್ಕೆ", "ಫೈನಲ್", "ಹಾಕಿ", "ಗಂಟೆ", "ಕ್ಕೆ",
  ],
  address: [
    "adress", "adres", "that", "this one", "for delivery", "my order", "my parcel", "isi", "yahi",
    "यही", "यह", "अड्रेस", "இதையே", "இதுக்கே", "அட்ரஸை", "இருக்கு", "எல்லாம்", "என்", "ಇದೇ", "ಗೆ", "ಎಲ್ಲಾ",
    "all", "those", "everything", "looks", "exact", "exactly", "as is", "thats all", "this is", "as above", "this place",
    "अब", "सब", "बिलकुल", "एकदम", "इसी", "दीजिए", "दें", "इसे", "इसी को",
    "இப்போ", "இப்போது", "சரியா", "இது", "தான்", "இதுதான்", "ippo", "thaan", "dhaan",
    "ಈಗ", "ಇದು", "ಇದನ್ನೇ", "ಸರಿಯಾಗಿದೆ", "iga", "ide", "sariyagide",
    "details", "changes", "updated", "one", "it here", "use it", "at", "on", "naye", "pate", "isi par",
    "एड्रेस", "पते", "पर", "ही", "इस", "नए", "mugavari", "முகவரியை", "முகவரிக்கு", "முகவரில", "அட்ரஸுக்கு",
    "vilasa", "vilaasa", "ವಿಳಾಸಕ್ಕೆ", "ವಿಳಾಸವನ್ನು", "ವಿಳಾಸವನ್ನೇ", "ಅಡ್ರೆಸ್",
    "address", "new", "pin", "pincode", "pin code", "landmark", "city", "near", "opposite", "opp", "behind",
    "next to", "beside", "above", "save", "update", "the change", "use", "place", "home", "deliver it home",
    "send it home", "deliver it there", "to this address", "to that address", "all details look good", "send to hostel",
    "deliver", "there", "to", "send", "change it", "ke bagal mein", "के पीछे", "எதிரில்", "பக்கத்துல", "ಪಕ್ಕದಲ್ಲಿ",
    "mera", "naya", "pata", "ke paas", "ke samne", "ke saamne", "kar lo", "kr lo", "badal do", "badal dijiye",
    "मेरा", "नया", "पता", "के सामने", "के पास", "पिन", "बदल दो", "डाल दें", "इसी पते पर देना", "अब पूरा",
    "புது", "முகவரி", "அட்ரஸ்", "எதிர்ல", "அருகில்", "அந்த வீட்டுக்கு", "வச்சுக்கோங்க", "idhe", "podunga",
    "ಹೊಸ", "ವಿಳಾಸ", "ಹತ್ತಿರ", "ಇಲ್ಲಿಗೇ",
  ],
  payment_mode: [
    "across", "option", "payment option", "mark it", "करने", "की", "करता हूँ", "करती हूँ", "சிஓடியை", "ப்ரீபெய்டா", "ப்ரீபெய்ட்",
    "மாத்துறதை", "ஆப்ஷனுக்கு", "மாத்திடுங்க",
    "ஆன்லைன்லயே", "கட்டிறேன்", "கட்டிடறேன்", "பண்ணிடுறேன்", "பண்ணிடறேன்", "மாத்தி", "ಆನ್ ಲೈನ್", "ಫೋನ್ ಪೇ", "ಕಳ್ಸಿ", "ಶೇರ್",
    "நான்", "ನಾನು", "இப்ப", "பணம் கட்டுறேன்", "ಕಟ್ಟುತ್ತೀನಿ", "ಮಾಡುತ್ತೀನಿ",
    "right now", "im paying", "i am paying", "i will", "ill", "using", "through", "gpay", "google pay", "phonepe", "phone pe",
    "abhi", "abhi hi", "turant", "kar deta hu", "kar deta hoon", "kar dungi", "kar leti hu", "karo", "kardunga",
    "जीपे", "गूगल पे", "फोनपे", "फोन पे", "यूपीआई से", "तुरंत", "कर देता हूँ", "कर देती हूँ", "करूंगा", "करूँगा", "करूँगी",
    "भेज दें", "बना दो",
    "இப்போ", "இப்போது", "இப்பவே", "உடனே", "இப்பொழுது", "யூபிஐ", "ஜிபே", "போன்பே", "மூலம்", "பணம்", "கட்டுகிறேன்",
    "பண்றேன்", "பண்ணுறேன்", "செலுத்துவேன்", "லிங்கை", "ippo", "ippove", "udane", "katturen",
    "ಈಗ", "ಈಗಲೇ", "ತಕ್ಷಣ", "ಯುಪಿಐ", "ಜಿಪೇ", "ಫೋನ್ಪೇ", "ಮೂಲಕ", "ಮಾಡ್ತೀನಿ", "ಕಟ್ಟುತ್ತೇನೆ", "ಲಿಂಕನ್ನು", "ಈಗಲೆ", "iga", "eega",
    "mode", "method", "a", "please send", "via", "by", "with upi", "i can pay", "make it", "ill do it", "right away",
    "main", "mai", "se", "mein", "me", "pe", "kar dunga", "kar dungi", "kar lunga", "kar lungi", "de dunga",
    "कर दूंगा", "कर दूँगा", "कर लूंगा", "कर लूँगा", "भुगतान", "भेज देना", "दूंगा", "मोड",
    "ku", "kku", "la", "naan", "panren", "pannuren", "ஆன்லைன்", "ப்ரீபெய்டு", "பேமெண்ட்", "யுபிஐ", "செலுத்துகிறேன்",
    "ge", "alli", "nanu", "naanu", "madtini", "maadtini", "ಪ್ರೀಪೇಯ್ಡ್ಗೆ", "ಪೇಮೆಂಟ್", "ಮಾಡುತ್ತೇನೆ",
    "switch", "change", "from", "to", "do the switch", "online", "pay", "payment", "link", "send", "share",
    "send it over", "prepaid", "pre paid", "upi", "i will pay", "ill pay", "bhejna", "bhej dena", "kar do na", "karlo",
    "ऑनलाइन", "प्रीपेड", "में", "बदल दो", "पेमेंट", "लिंक", "यूपीआई", "मैं", "अभी", "से", "भर देता हूँ", "भरूँगा",
    "ஆன்லைனில்", "ஆன்லைனுக்கு", "பணம் செலுத்துகிறேன்", "மாற்றுங்கள்", "ப்ரீபெய்டுக்கு", "மாத்துங்க", "லிங்க்",
    "ಆನ್ಲೈನ್", "ಪಾವತಿ", "ಪ್ರೀಪೇಯ್ಡ್", "ಗೆ", "ಬದಲಾಯಿಸಿ", "ಲಿಂಕ್",
  ],
};

// Shared verbs need an object. "Send the link" and "send it back"
// describe different changes even though both start with "send".
const sending = [
  "send", "share", "forward", "text", "issue", "generate", "dispatch", "send it",
  "bhejo", "bhej", "bhejna", "bhejdo", "bhej do", "bhej dena", "bhej dijiye", "bhijwa do", "bhijwa", "bhijvao",
  "भेज", "भेजिए", "भेजें", "भेज दो", "भेज दीजिए", "भेज देना", "भिजवा", "शेयर",
  "அனுப்புங்க", "அனுப்புங்கள்", "அனுப்பவும்", "அனுப்பிடுங்க", "அனுப்பு", "ஷேர்", "anuppunga", "anupunga", "anuppu", "anupidu",
  "ಕಳುಹಿಸಿ", "ಕಳ್ಸಿ", "ಕಳಿಸಿ", "ಕಳಿಸಿಬಿಡಿ", "ಕಳುಹಿಸಿರಿ", "ಶೇರ್", "kalisi", "kalsi", "kaluhisi", "kalsbidi", "kalsi bidi",
];
const booking = [
  "book", "fix", "schedule", "reschedule", "lock", "lock in", "lock it in", "deliver", "redeliver", "bring it",
  "बुक", "फिक्स", "लॉक", "शेड्यूल", "डिलीवर", "पक्का कर", "भिजवाना",
  "புக்", "ஃபிக்ஸ்", "பிக்ஸ்", "டெலிவர்", "லாக்", "பதிவு", "podunga",
  "ಬುಕ್", "ಫಿಕ್ಸ್", "ನಿಗದಿ", "ಲಾಕ್", "ಡೆಲಿವರ್", "nigadi",
];
const switching = [
  "switch", "convert", "change", "make", "move", "badal", "badal do", "badlo", "बदल", "बदलें", "बदल दो", "बदल दीजिए",
  "स्विच", "कन्वर्ट", "மாற்றுங்கள்", "மாற்றுங்க", "மாத்துங்க", "maathunga", "mathunga", "maathidu",
  "ಬದಲಿಸಿ", "ಬದಲಾಯಿಸಿ", "badalisi", "badalayisi",
];
const saving = [
  "save", "update", "use", "set", "add", "keep", "register", "record", "use it", "save it", "update it",
  "daal do", "rakh lo", "likh lo", "सेव", "अपडेट", "दर्ज", "रख लो", "लिख लो", "इस्तेमाल",
  "சேமிக்கவும்", "சேமிங்க", "சேமியுங்கள்", "சேவ்", "அப்டேட்", "பயன்படுத்துங்க", "பயன்படுத்துங்கள்", "vachukonga",
  "ಉಳಿಸಿ", "ಬಳಸಿ", "ಸೇವ್", "ಅಪ್ಡೇಟ್", "ನವೀಕರಿಸಿ", "ulisi", "balasi", "upayogisi",
];
const returning = [
  "return", "cancel", "rto", "send back", "send it back", "take it back", "ship back", "mark return",
  "wapas", "waapas", "wapis", "vapas", "lautao", "रिटर्न", "रद्द", "कैंसल", "कैंसिल", "वापस", "वापिस", "लौटाओ", "लौटाइए",
  "ரத்து", "ரிட்டர்ன்", "கேன்சல்", "திருப்பி", "திரும்ப", "thiruppi", "thirupi", "thirumba", "rathu",
  "ರದ್ದು", "ರಿಟರ್ನ್", "ಕ್ಯಾನ್ಸಲ್", "ವಾಪಸ್", "ಹಿಂದಕ್ಕೆ", "ಹಿಂತಿರುಗಿಸಿ", "vaapas", "hinde", "hindakke", "hindege", "raddu",
];
const confirming = ["confirm", "कन्फर्म", "कंफर्म", "पुष्टि", "கன்ஃபார்ம்", "கன்ஃபர்ம்", "உறுதி", "ಕನ್ಫರ್ಮ್", "ದೃಢೀಕರಿಸಿ"];
const sendVerb = phrases(...sending);
const bookVerb = phrases(...booking);
const switchVerb = phrases(...switching);
const saveVerb = phrases(...saving);
export const returnVerb = phrases(...returning);
export const completedCommand = /^(?:karo|kardo|do|dijiye|bhejo|करो|दो|दीजिए|दीजिये|भेजिए|कीजिए|பண்ணுங்க|அனுப்புங்க|அனுப்புங்கள்|செய்யுங்கள்|ಮಾಡಿ|ಕಳಿಸಿ|ಕಳುಹಿಸಿ)$/u;
const confirmVerb = phrases(...confirming);
const doVerb = phrases("karo", "kardo", "kar do", "krdo", "kar", "कर", "करो", "कीजिए", "பண்ண", "pannu", "pannunga", "ಮಾಡಿ", "maadi", "madi");
const destination = phrases("address", "pata", "pate", "पता", "पते", "एड्रेस", "முகவரி", "அட்ரஸ்", "mugavari", "ವಿಳಾಸ", "vilasa");
const payment = phrases("prepaid", "online", "upi", "pre paid", "payment", "प्रीपेड", "ऑनलाइन", "भुगतान", "ப்ரீபெய்டு", "ஆன்லை", "ಪ್ರೀಪೇಯ್ಡ್", "ಆನ್ಲೈನ್");

type Change = Exclude<TmsAction["type"], "opt_out">;
function instructs(action: Change, text: string) {
  const send = sendVerb.test(text);
  const confirm = confirmVerb.test(text);
  switch (action) {
    case "reattempt": return bookVerb.test(text) || send || (confirm && scheduleWords.test(text));
    case "payment_mode": return (link.test(text) && (send || confirm))
      || (payment.test(text) && (switchVerb.test(text) || doVerb.test(text) || confirm));
    case "address": return saveVerb.test(text) || (destination.test(text) && (switchVerb.test(text) || send || confirm));
    case "rto": return returnVerb.test(text) || (send && /\bback\b/.test(text));
  }
}

const informationWords = phrases("date", "time", "slot", "details", "number", "status", "message", "msg", "confirmation", "receipt",
  "samay", "tareekh", "तारीख", "समय", "नंबर", "मैसेज", "தேதி", "நேரம்", "நம்பர்", "மெசேஜ்", "ದಿನಾಂಕ", "ಸಮಯ", "ನಂಬರ್", "ಮೆಸೇಜ್");

// Only instructions for this proposal get a small allowance for incidental
// words. A plain yes still has to account for every word.
function consentPattern(action: Change, verbs: string[], commands: string[]) {
  const positive = new Set([...approvals, ...commands, ...confirming].map(normalize));
  const terms = [...new Set([...positive, ...fillers, ...actionWords[action], ...verbs].map(normalize))]
    .sort((a, b) => b.length - a.length);
  const pattern = new RegExp("(?:^| )(" + terms.join("|") + ")(?= |$)", "gu");
  return (text: string) => {
    let agreed = false;
    const remainder = text.replace(pattern, (_, term: string) => {
      agreed ||= positive.has(term);
      return "";
    });
    const rest = remainder.trim();
    // "Text me the date" asks for information. It does not book the delivery.
    if (action === "reattempt" && (/\b(?:text|share|forward|issue|generate)\b|शेयर|ஷேர்|ಶೇರ್/u.test(text)
        || (!agreed && sendVerb.test(text) && informationWords.test(text) && !parcel.test(text)))) return false;
    // "Yes, send the order" asks for delivery, not for a return.
    if (action === "rto" && sendVerb.test(text) && !returnVerb.test(text) && !/\bback\b/.test(text)
        && (parcel.test(text) || /order|ऑर्डर|ஆர்டர|ಆರ್ಡರ್|\bsend it\b/u.test(text))) return false;
    if (!rest && agreed) return true;
    if (!instructs(action, text)) return false;
    // "I will return" can mean the customer is coming back. A return needs an object or a yes.
    if (action === "rto" && !agreed && /\bi(?:ll| will| am| can| may)? return/.test(text) && !parcel.test(text) && !/\breturn it\b/.test(text)) return false;
    // An unknown word can change the meaning: "I will return to Pune", "lock the door".
    // Only a delivery or prepaid switch with a clear yes may contain a few.
    return !rest || (agreed && action !== "address" && action !== "rto"
      && rest.split(/\s+/).length <= 3 && !unsafeExtra.test(rest));
  };
}

export const consentFor: Record<TmsAction["type"], (text: string) => boolean> = {
  rto: consentPattern("rto", [...returning, ...sending], returnOrders),
  reattempt: consentPattern("reattempt", [...booking, ...sending], ["book it", "book that", "lock it in", "do it", "proceed"]),
  address: consentPattern("address", [...saving, ...switching, ...sending], ["save it", "update it", "do it", "proceed"]),
  payment_mode: consentPattern("payment_mode", [...switching, ...sending], ["send the link", "do it", "proceed"]),
  opt_out: () => false,
};

export const affirmative = phrases(
  ...approvals, "ji", "जी", "proceed", "book it", "book that", "do it", "lock it in",
  "karo", "kar do", "kar dijiye", "bhej do", "bhejo", "कर दीजिए", "कर दें", "कर दो", "भेजिए", "लौटाइए",
  "அனுப்புங்க", "அனுப்புங்கள்", "செய்யுங்கள்", "பண்ணுங்க", "ಮಾಡಿ", "ಕಳುಹಿಸಿ", "ಹಾಗೇ",
);
// An undo verb can come before or after the return it refers to.
const returnObject = "(?:return|rto|cancellation|wapas|vapas|रिटर्न|वापसी|रद्दीकरण|ரிட்டர்ன்|ரிட்டர்னை|திருப்பி அனுப்புவதை|ರಿಟರ್ನ್|ರಿಟರ್ನ್ ಅನ್ನು|ವಾಪಸ್)";
const undo = "(?:cancel|withdraw|stop|undo|revoke|reverse|drop|rok|hata|radd|रद्द|कैंसल|कैंसिल|रोक|हटा|ரத்து|கேன்சல்|நிறுத்த\\S*|ರದ್ದು|ಕ್ಯಾನ್ಸಲ್|ನಿಲ್ಲಿಸ\\S*)";
const connector = "(?:(?:the|my|this|that|please|request|ko|ka|की|को|का|कृपया|அதை|ಅನ್ನು) )*";
export const undoReturn = new RegExp(
  "(?:^| )(?:" + undo + " " + connector + returnObject + "|" + returnObject + " " + connector + undo + ")(?: |$)", "u",
);

export const negative = phrases(
  "no", "nope", "nah", "wrong", "incorrect", "nahi", "nahin", "nhi", "galat", "नहीं", "गलत", "இல்லை",
  "தவறு", "சரியில்லை", "illa", "ತಪ್ಪು", "ಸರಿಯಿಲ್ಲ",
);
export const plainNo = /^(?:no|nope|nah|nahi|nahin|nhi|नहीं|नही|ना|இல்லை|illa|ಇಲ್ಲ)(?: thanks| thank you| ji| जी)?$/u;
export function isNegative(text: string) {
  // Kannada "ಇಲ್ಲ" (no) is also the start of "ಇಲ್ಲಿ" (here).
  return negative.test(text) || /(?:^| )ಇಲ್ಲ(?:$| )/u.test(text);
}
export const question = phrases(
  "is there", "are there", "do you know", "does anyone know",
  "why", "when", "where", "is it", "are we", "will it", "does that", "did you", "how", "what", "who", "which", "are you sure", "is that", "can you", "could you",
  "will you", "would you", "can i", "do i", "should i", "kab", "kahan", "kaise", "kya", "kyun", "kyu", "kaun",
  "कब", "कहाँ", "कैसे", "क्यों", "क्या", "कौन", "எப்போது", "எங்கே", "எப்படி", "ஏன்", "என்ன", "முடியுமா",
  "எப்போ", "ಯಾವಾಗ", "ಎಲ್ಲಿ", "ಹೇಗೆ", "ಏಕೆ", "ಯಾಕೆ", "ಏನು", "ಯಾರು",
);
export const redelivery = phrases("reattempt", "re attempt", "redeliver", "re deliver", "redelivery", "re delivery", "schedule", "reschedule", "try again", "फिर से भेज", "दोबारा भेज", "மீண்டும் அனுப்ப", "ಮತ್ತೆ ಕಳುಹಿ");

// "main" alone is also the Roman Hindi pronoun. Require a street number
// for that reading. Include the number after a sector, lane or ward in
// the match so a following landmark starts at the right boundary.
const ordinalStreet = /(?<![\p{L}\p{M}\d])\p{Nd}+(?:st|nd|rd|th|वां|वीं|वा|वी|ला|ली|रा|री|வது|ஆம்|ನೇ|ನೆಯ)?\s*(?:main\b|cross\b|block\b|मेन|मुख्य|क्रॉस|ब्लॉक|மெயின்|குறுக்கு|கிராஸ்|பிளாக்|ಮೇನ್|ಮುಖ್ಯ|ಕ್ರಾಸ್|ಬ್ಲಾಕ್)/iu;
const streetWithNumber = /(?<![\p{L}\p{M}])(?:sector|ward|gali|lane|block|phase|गली|सेक्टर|ब्लॉक|रोड|फेज|टावर|वार्ड|वॉर्ड|வார்டு|வார்ட்|செக்டர்|பிளாக்|ವಾರ್ಡ್|ಸೆಕ್ಟರ್|ಬ್ಲಾಕ್)\s*(?:(?:no\.?|number|नंबर|नम्बर|नं\.?|எண்|நம்பர்|ನಂ\.?|ನಂಬರ್|ಸಂಖ್ಯೆ)\s*)?(?:\[HOUSE\]|\p{Nd}+[a-z]?)/iu;
export const numberedStreet = new RegExp(ordinalStreet.source + "|" + streetWithNumber.source, "giu");
export const building = phrases(
  "bhawan", "bhavan", "nest", "nivas", "niwas", "manor", "mansion", "palace", "residency", "villa",
  "residences", "villas", "homes", "gardens", "court", "arcade", "society", "apt", "apts", "illam",
  "apartments", "apartment", "flats", "towers", "tower", "heights", "enclave", "complex", "plaza", "building",
  "अपार्टमेंट्स", "हाइट्स", "टावर्स", "टावर", "सोसाइटी", "रेसिडेंसी", "रेज़िडेंसी",
  "டவர்", "டவர்ஸ்", "ஹைட்ஸ்", "குடியிருப்பு", "ரெசிடென்சி", "அபார்ட்மென்ட்", "அடுக்குமாடி",
  "ಟವರ್", "ಟವರ್ಸ್", "ಹೈಟ್ಸ್", "ರೆಸಿಡೆನ್ಸಿ", "ಅಪಾರ್ಟ್ಮೆಂಟ್ಸ್", "ಅಪಾರ್ಟ್‌ಮೆಂಟ್",
  "भवन", "निवास", "धाम", "अपार्टमेंट", "रेजिडेंसी", "இல்லம்", "பவன்", "அபார்ட்மெண்ட்", "நிலையம்",
  "ಭವನ", "ನಿವಾಸ", "ಅಪಾರ್ಟ್ಮೆಂಟ್", "ಮನೆ",
);
const streetNames = phrases(
  "street", "road", "rd", "lane", "nagar", "colony", "sector", "layout", "cross", "phase", "block", "tower",
  "floor", "apartment", "apartments", "apt", "flats", "villa", "building", "enclave", "residency", "heights",
  "society", "complex", "plaza", "chawl", "grove", "view", "park", "garden", "marg", "gali", "terrace",
  "मार्ग", "गली", "नगर", "अपार्टमेंट", "धाम", "कॉलोनी", "कालोनी", "रोड", "लेन", "विहार", "सेक्टर", "ब्लॉक",
  "सोसाइटी", "मंजिल", "मंज़िल", "एन्क्लेव", "टावर", "बाग", "बाजार", "बाज़ार", "पार्क", "फेज", "रेजिडेंसी",
  "मेन", "क्रॉस", "वार्ड", "தெரு", "சாலை", "இல்லம்", "நகர்", "மெயின்", "கிராஸ்", "பிளாக்", "செக்டர்", "வார்டு",
  "ರಸ್ತೆ", "ನಗರ", "ಮನೆ", "ಮೇನ್", "ಕ್ರಾಸ್", "ಬ್ಲಾಕ್", "ಸೆಕ್ಟರ್", "ವಾರ್ಡ್",
);
export const streetEnd = new RegExp([numberedStreet, streetNames, building].map(re => re.source).join("|"), "iu");
export const landmarkBefore = phrases(
  "landmark", "near", "opposite", "opp", "behind", "beside", "next to", "above", "below", "across from",
  "in front of", "paas mein", "paas me", "पास में", "सामने", "लैंडमार्क", "लैंड मार्क", "लैण्डमार्क",
  "निशानी", "पहचान", "नज़दीक", "नजदीक", "அடையாளம்", "ಗುರುತು",
);
export const landmarkAfter = phrases(
  "ke bagal mein", "ke bagal me", "ke samney", "ke peechhe", "ke peechay",
  "ke paas", "k paas", "ke pas", "ke samne", "ke saamne", "ke piche", "ke peeche", "ke bagal", "ke side",
  "ke upar", "k upar", "के पास", "के सामने", "के पीछे", "के बगल", "के ऊपर", "के नज़दीक",
  "के ठीक सामने", "के बिल्कुल सामने", "के बिलकुल सामने", "के सामने ही", "के पास में", "के बगल में",
  "के बगल मे", "के पास ही", "के पीछे ही", "के नजदीक", "के समीप", "के बराबर में", "के बाजू में",
  "அருகில்", "அருகே", "எதிரில்", "எதிர்ல", "எதிரே", "பக்கத்தில்", "பக்கத்துல", "பின்னாடி", "pakkathula", "arugil", "ethirla",
  "ಹತ್ತಿರ", "ಹತ್ತಿರದಲ್ಲಿ", "ಎದುರು", "ಎದುರಿಗೆ", "ಪಕ್ಕ", "ಪಕ್ಕದಲ್ಲಿ", "ಮುಂದೆ", "ಹಿಂದೆ", "hattira", "pakkadalli",
);
export const originalAddress = phrases(
  "same address", "old address", "original address", "previous address", "existing address", "current address",
  "address on file", "address is the same", "address is same", "address as before", "address unchanged",
  "address is unchanged", "same delivery address", "address remains the same", "address already given",
  "purana address", "purane address", "purana pata", "purane pate", "pehle wala address", "pahle wala address",
  "pehle wale address", "pehle wala pata", "wahi address", "wahi pata", "usi address", "usi pate", "address wahi",
  "पुराना पता", "पुराने पते", "पुराना एड्रेस", "पुराने एड्रेस", "पुराने अड्रेस", "पुराना अड्रेस", "पहले वाला पता", "पहले वाले पते",
  "पहले वाला एड्रेस", "वही पता", "वही एड्रेस", "उसी पते", "उसी एड्रेस", "पता वही",
  "அதே முகவரி", "பழைய முகவரி", "முந்தைய முகவரி", "அதே அட்ரஸ", "பழைய அட்ரஸ", "முகவரி அதே",
  "adhe address", "athe address", "pazhaya address", "pazhaiya address", "palaya address", "pazhaiya mugavari",
  "ಅದೇ ವಿಳಾಸ", "ಹಳೆ ವಿಳಾಸ", "ಹಳೇ ವಿಳಾಸ", "ಹಳೆಯ ವಿಳಾಸ", "ಹಿಂದಿನ ವಿಳಾಸ", "ಅದೇ ಅಡ್ರೆಸ್", "ಹಳೆಯ ಅಡ್ರೆಸ್", "ವಿಳಾಸ ಅದೇ",
  "ade address", "hale address", "haleya vilasa",
);
export const correctAddress = phrases(
  "address is correct", "address is already correct", "address is right", "address is fine", "address sahi hai", "pata sahi hai",
  "पता सही है", "एड्रेस सही है", "முகவரி சரி", "அட்ரஸ் சரி", "ವಿಳಾಸ ಸರಿ", "ಅಡ್ರೆಸ್ ಸರಿ",
);
// Match the contact noun as a whole word. In particular, कॉलोनी is a
// locality in an address, even though it starts with कॉल.
export const callbackRequest = phrases(
  "callback", "call back", "call me", "call us", "please call", "call after", "call in", "phone me", "ring me",
  "call karo", "call karna", "call kar do", "call krdo", "call kardo", "call kariye", "call kar dena", "phone karo",
  "कॉल कर", "फोन कर", "फ़ोन कर", "कॉल कीजिए", "फोन कीजिए", "बात करा",
  "அழைக்கவும்", "அழையுங்கள்", "கால் பண்ண", "போன் பண்ண", "கால் செய்ய", "call pannunga",
  "ಕರೆ ಮಾಡಿ", "ಕರೆ ಮಾಡು", "ಕಾಲ್ ಮಾಡಿ", "ಫೋನ್ ಮಾಡಿ", "call maadi",
  "call kro", "call krdo", "phone karna", "call kijiye", "call panunga", "call madi", "kare madi", "kare maadi",
);
export const differentAddress = phrases(
  "different address", "another address", "other address", "dusra address", "doosra address", "aur address",
  "दूसरा पता", "दूसरे पते", "दूसरा एड्रेस", "வேறு முகவரி", "வேற முகவரி", "ಬೇರೆ ವಿಳಾಸ",
);
export const addressChange = phrases(
  "different address", "another address", "wrong address", "address is wrong", "change address", "change my address", "update address", "update my address",
  "new address", "address galat", "ghar ka number", "ghar ka pata", "पता गलत", "नया पता",
  "முகவரி தவறு", "புது முகவரி", "ವಿಳಾಸ ತಪ್ಪಾಗಿದೆ", "ಹೊಸ ವಿಳಾಸ",
);

export const standaloneStop = new Set([
  "stop", "opt out", "optout", "unsubscribe", "unsubscribe me", "रुको", "बंद करो", "बंद कीजिए",
  "நிறுத்து", "நிறுத்துங்கள்", "நிறுத்துங்க", "ನಿಲ್ಲಿಸಿ", "ನಿಲ್ಲಿಸು",
]);
export const contact = phrases(
  "message", "messages", "msg", "msgs", "text", "texts", "sms", "whatsapp", "contact", "call", "calls",
  "phone", "email", "ping", "reach out", "notifications", "alerts", "updates",
  "संदेश", "मैसेज", "मेसेज", "मैसज", "मैसेजेस", "एसएमएस", "संपर्क", "कॉल", "फोन", "फ़ोन",
  "टेक्स्ट", "टेक्सट", "अपडेट", "व्हाट्सएप", "व्हाट्सऐप", "नोटिफिकेशन", "पिंग",
  "செய்தி", "செய்திகளை", "மெசேஜ்", "குறுஞ்செய்தி", "தொடர்பு", "அழைப்பு", "கால்", "போன்",
  "ಸಂದೇಶ", "ಸಂದೇಶಗಳನ್ನು", "ಮೆಸೇಜ್", "ಮೆಸೇಜುಗಳನ್ನು", "ಸಂಪರ್ಕ", "ಕಾಲ್", "ಕರೆ", "ಫೋನ್",
  "sandesh", "sandesham", "sandesha", "sandeshagalu", "seithi", "seidhigal", "mesaj", "messege",
  "வாட்ஸ்அப்", "வாட்ஸ்ஆப்", "வாட்ஸப்", "அறிவிப்பு", "மெசேஜ்கள்", "மெசேஜ்களை", "செய்திகள்", "அப்டேட்",
  "ವಾಟ್ಸಾಪ್", "ವಾಟ್ಸ್ಯಾಪ್", "ನೋಟಿಫಿಕೇಶನ್", "ಮೆಸೇಜ್ಗಳನ್ನು", "ಸಂದೇಶಗಳು", "ಅಪ್ಡೇಟ್", "सूचना",
);
export const contactList = phrases(
  "list", "lists", "listla", "listlerndhu", "listlendhu", "listla irundhu", "listinda", "listininda",
  "pattiyal", "pattiyalil", "pattiyalilirundhu", "pattiyinda", "सूची", "लिस्ट", "பட்டிய", "லிஸ்ட்", "ಪಟ್ಟಿ", "ಲಿಸ್ಟ್",
);
export const removeFromList = phrases(
  "remove me", "remove my", "take me off", "take my number off", "delete me", "delete my", "drop me", "exclude me",
  "hata", "hatao", "hatado", "nikaal", "nikal", "nikalo", "हटा", "हटाइ", "निकाल", "निकालिए",
  "remove", "neekunga", "neekkunga", "eduthudunga", "neekavum", "நீக்க", "எடுத்து", "அகற்ற", "ரிமூவ்",
  "tegeyiri", "tegedu", "tegiri", "tegeduhaaki", "tegeduhaki", "ತೆಗೆ", "ತೆಗೆದುಹಾಕಿ", "ರಿಮೂವ್",
);
// Canonicalize Roman Hindi spelling and spacing before checking whether
// the contact verb belongs to a stop command or an alternative channel.
export const romanMessage = /\b(?:m(?:e|ai)?s{1,3}[aei]?[gj]e?s?|mas{1,2}[ei]?[gj]e?s?)\b/g;
export const romanBandCommand = /\b(?:(?:ka?r(?:na|ne)|bheja?(?:na|ne)) )?ba?ndh? ?(?:ka?r ?(?:do|de|dena|dijiye|dijie)|ka?ro|k(?:i|ee)?ji(?:ye|e)|kariye|karein)\b/g;
export const endContact = phrases(
  "mat bhejiyega", "nahi bhejiyega", "na bheje", "na bhejna", "na kare", "na karein",
  "नहीं भेजें", "नहीं करें", "मत भेजिए", "बंद कीजिए", "मत कीजिए",
  "anuppadheenga", "anupatheenga", "anuppathinga", "anupadhinga", "anuppadhinga", "anuppadheergal", "anupathinga", "anupadheenga",
  "pannadheenga", "pannathinga", "vendam", "vendaam", "venam", "niruthunga", "niruthidu",
  "kalsabedi", "kalusabedi", "kaluhisabedi", "kalisbedi", "kalsbedi", "madabedi", "maadabedi", "beda", "bedi", "nillisi",
  "mat bhejo", "mat bhejna", "mat karo", "mat karna", "band karo", "band kar do", "bhejna band",
  "mat krna", "mat kro", "mt kro", "mt krna", "mat bhej", "mt bhejna", "mat bhejiye", "band kro", "band krdo",
  "nahi chahiye", "nhi chahiye", "nahi bhejna", "nhi bhejna", "nahin bhejna", "nahi karna", "nhi karna",
  "नहीं चाहिए", "नहीं चाहिये", "नहीं भेजना", "नहीं करना", "बंद कर", "बन्द कर", "बंद कीजि",
  "मत भेज", "मत कर", "मत कीजि", "ना भेज", "न भेज", "ना कर", "न कर", "न कीजि",
  "நிறுத்து", "அனுப்பாத", "வேண்டாம்", "வேணாம்", "கொள்ளாத", "anuppatheenga", "pannatheenga",
  "ನಿಲ್ಲಿಸಿ", "ನಿಲ್ಲಿಸು", "ಕಳುಹಿಸಬೇಡಿ", "ಕಳಿಸಬೇಡಿ", "ಮಾಡಬೇಡಿ", "ಬೇಡ", "madbedi", "kalisabedi",
);
export const removeContact = phrases(
  "remove my number", "remove me from your list", "take me off the list", "take me off your list", "delete my number", "list se hata", "list se hatao",
  "number hatao", "नंबर हटा", "सूची से हटा", "எண்ணை நீக்க", "நம்பரை நீக்க", "ನಂಬರ್ ತೆಗೆ", "ಸಂಖ್ಯೆ ತೆಗೆ",
);
export const wait = phrases(
  "wait", "hold on", "one sec", "one second", "a second", "one minute", "a minute", "a moment",
  "hang on", "yet", "later", "pause", "give me a", "ruko", "rukna", "rukiye", "ruk", "ek min",
  "ek minute", "baad mein", "रुको", "रुकिए", "रुकिये", "एक मिनट", "बाद में", "காத்திரு", "பொறு",
  "ஒரு நிமி", "பிறகு", "konjam iru", "ತಡಿ", "ತಡೆಯಿರಿ", "ಒಂದು ನಿಮಿಷ", "ನಂತರ",
);
export const hedge = phrases(
  "maybe", "perhaps", "might", "possibly", "unsure", "i guess", "probably", "depends", "if", "unless",
  "provided", "but", "however", "though", "except", "instead", "rather", "actually", "different", "another",
  "let me", "need to check", "need to ask", "i think", "may be", "ill check", "ill ask", "once i", "shayad", "shaayad", "agar", "lekin", "magar",
  "puchh ke", "poochh ke", "dekh ke", "check karke", "soch ke", "शायद", "अगर", "यदि", "लेकिन",
  "मगर", "परंतु", "किंतु", "पूछना", "चेक कर", "ஒருவேளை", "தெரியல", "தெரியவில்லை", "ஆனால்",
  "இருந்தாலும்", "இருந்தால்", "என்றால்", "முதலில்", "கேட்டு", "பார்க்கிறேன்", "ಬಹುಶಃ", "ಗೊತ್ತಿಲ್ಲ", "ಆದರೆ", "ಆದ್ರೆ", "ಇದ್ದರೆ", "ಮೊದಲು", "ಕೇಳಿ", "ನೋಡುತ್ತೇನೆ",
);
export const negation = phrases(
  "not", "dont", "didnt", "isnt", "arent", "wasnt", "shouldnt", "couldnt", "doesnt", "wont", "wouldnt", "cant", "cannot", "never", "mistake", "mat",
  "नही", "செய்யாத", "பண்ணாத", "அனுப்பாத", "வேண்டாம்", "வேணாம்", "vendam", "venam", "beda", "ಬೇಡ", "ಮಾಡಬೇಡ",
  "ಕಳುಹಿಸಬೇಡ", "ಕಳಿಸಬೇಡ", "ಹಿಂತಿರುಗಿಸಬೇಡ", "ದೃಢೀಕರಿಸಬೇಡ",
);
export function hasNegation(text: string) {
  return isNegative(text) || negation.test(text) || /(?:^| )(?:मत|ना|இல்ல)(?: |$)/u.test(text);
}
export const change = phrases(
  "change", "modify", "different", "shift", "move", "badal", "badalna", "बदल", "மாற்ற", "மாத்த", "ಬದಲಾಯಿಸ",
);

export const keepOrder = phrases(
  "want to keep", "ill keep it", "ill take it", "changed my mind", "mat cancel", "mat return",
  "mat wapas", "रद्द मत", "कैंसल मत", "वापस मत", "मत रद्द", "मत कैंसल", "मत वापस",
  "ரத்து செய்ய வேண்டாம்", "ரத்து பண்ண வேண்டாம்", "ரத்து செய்யாத", "திருப்பி அனுப்ப வேண்டாம்", "திருப்பி அனுப்பாத",
  "ರದ್ದು ಮಾಡಬೇಡ", "ವಾಪಸ್ ಕಳುಹಿಸಬೇಡ", "ವಾಪಸ್ ಕಳಿಸಬೇಡ", "ವಾಪಸ್ ಬೇಡ",
);
export const cashOnly = phrases(
  "stick to cash", "only have cash", "pay cash", "cash only", "cash on delivery", "cod only", "keep cod",
  "keep it on cod", "keep it cod",
  "cash hi", "sirf cash", "cod hi", "सिर्फ नकद", "सिर्फ कैश", "नकद ही", "कैश ही", "பணமாகவே", "ನಗದು ಮಾತ್ರ",
);
export const addressWords = phrases("address", "pincode", "pin code", "landmark", "पता", "पिनकोड", "முகவரி", "ವಿಳಾಸ");
export const unitWords = phrases(
  "flat", "house", "plot", "door", "makan", "मकान", "फ्लैट", "प्लॉट", "வீடு", "கதவு", "மனை", "ಮನೆ", "ಫ್ಲಾಟ್", "ಪ್ಲಾಟ್",
);
export const deliveryWords = phrases(
  "deliver", "delivery", "bring it", "keep it", "want it", "want the order", "slot", "चाहिए मुझे",
  "डिलीवरी", "டெலிவரி", "ಡೆಲಿವರಿ",
);
// A verb like "send" can answer the agent's return question. A recipient,
// destination, or request to take possession makes the direction explicit.
export const receive = phrases(
  "deliver", "delivered", "delivery", "redeliver", "redelivery", "bring it", "bring my", "bring the",
  "bring this", "bring me", "send it home", "send it to me", "send to me", "send it here", "to my house",
  "to my home", "to my address", "give it to me", "give me the parcel", "receive it", "receive the",
  "accept it", "accept the", "take it", "keep the order", "keep the parcel", "ship it to me",
  "de do", "dedo", "de dijiye", "de dena", "de do na", "le aao", "le ao", "lekar aao", "lao", "la do",
  "laa do", "la dena", "lena hai", "lena chahta", "lena chahti", "le lunga", "le lungi", "de jao", "pahuncha do", "pahucha do",
  "दे दो", "देदो", "दे दीजिए", "दे दें", "दे देना", "दे जाओ", "ले आओ", "लेकर आओ", "लाना", "लाओ", "ला दो",
  "लेना है", "लेना चाह", "ले लूंगा", "ले लूँगा", "ले लूंगी", "ले लूँगी", "पहुँचा", "पहुंचा", "डिलीवर", "डिलिवर",
  "வீட்டுக்கு", "வீட்டிற்கு", "வீடுக்கு", "கொண்டு வா", "கொண்டு வர", "கொடுங்க", "கொடுங்கள்", "குடுங்க",
  "டெலிவரி", "டெலிவர்", "வாங்கிக்க", "பெறுகிறேன்", "veetukku", "veetuku", "veettukku", "veetla",
  "kondu vaanga", "kondu vanga", "kudunga", "kodunga", "vaangikaren",
  "ಮನೆಗೆ", "ಕೊಡಿ", "ತನ್ನಿ", "ತಂದುಕೊಡಿ", "ತೆಗೆದುಕೊಳ್ಳು", "ಡೆಲಿವರಿ", "ಡೆಲಿವರ್",
  "manege", "maneghe", "kodi", "tanni", "tandu kodi", "thandu kodi", "togoltini",
);
export const parcel = phrases(
  "order", "parcel", "package", "shipment", "item", "saman", "samaan", "ऑर्डर", "आर्डर", "पार्सल", "सामान",
  "ஆர்டர்", "பார்சல்", "பொருள்", "ಆರ್ಡರ್", "ಪಾರ್ಸೆಲ್", "ಸಾಮಾನು",
);
export const recipient = phrases(
  "me", "here", "home", "my place", "mujhe", "muje", "mere paas", "yahan", "idhar", "ghar", "मुझे", "घर", "यहाँ", "यहां",
  "எனக்கு", "எனக்குக்", "இங்கே", "enakku", "enaku", "ನನಗೆ", "ಇಲ್ಲಿಗೆ", "nanage", "nange",
);
export const dispatch = phrases(
  "send", "ship", "dispatch", "give", "bhej", "bhejo", "bhejna", "bhejiye", "bhejdo", "bhijwa", "bhijwao",
  "भेज", "भिजवा", "सामान दो", "पार्सल दो", "ऑर्डर दो", "அனுப்ப", "anuppunga", "anupunga", "ಕಳುಹಿ", "ಕಳಿಸಿ", "kalisi", "kalsi", "kaluhisi",
);
export const returnDirection = phrases(
  "back", "return", "seller", "sender", "wapas", "vapas", "wapis", "वापस", "वापिस", "लौटा", "திருப்பி", "திரும்ப",
  "thiruppi", "வாபஸ்", "ವಾಪಸ್", "ಹಿಂದಕ್ಕೆ", "ಹಿಂತಿರುಗಿ",
);
export const link = phrases("link", "लिंक", "லிங்க்", "லிங்க", "ಲಿಂಕ್");
export const wish = phrases(
  "want", "need", "would like", "id like", "chahiye", "chahie", "chaiye", "chahiyeh", "chahiy", "chahye",
  "चाहिए", "चाहिये", "வேண்டும்", "வேணும்", "வேனும்", "venum", "vendum", "vaenum", "வேணு", "ಬೇಕು", "ಬೇಕಾಗಿದೆ", "beku", "beeku",
);
export const otherRequest = phrases(
  "pickup", "pick up", "collect it", "to collect", "agent", "supervisor", "manager", "speak to", "talk to", "support",
  "receipt", "invoice", "tracking number", "phone number", "mobile number", "customer care",
  "पिकअप", "एजेंट", "मैनेजर", "பிக்கப்", "பேச வேண்டும்", "ಪಿಕಪ್", "ಮಾತನಾಡಬೇಕು",
);
export const deniedRefusal = phrases(
  "didnt refuse", "did not refuse", "never refused", "didnt say no", "did not say no", "never said no",
  "didnt say cancel", "never said cancel", "mana nahi", "mana nhi", "mana nahin", "na nahi bola",
  "nahi bola hi nahi", "nahi kaha hi nahi", "मना नहीं", "मना नही", "ना नहीं कहा", "नहीं बोला ही नहीं",
  "சொல்லவில்லை", "சொல்லல", "மறுக்கவில்லை", "sollala", "sollavillai",
  "ಹೇಳಿಲ್ಲ", "ಹೇಳಲಿಲ್ಲ", "ಅಂದಿಲ್ಲ", "ಅನ್ನಲಿಲ್ಲ", "ನಿರಾಕರಿಸಿಲ್ಲ", "helilla", "helalilla", "andilla",
);
export const scheduleWords = phrases(
  "time", "date", "day", "slot", "timing", "samay", "din", "waqt", "समय", "दिन", "तारीख", "टाइम",
  "நேரம்", "தேதி", "நாள்", "ಸಮಯ", "ದಿನ", "ದಿನಾಂಕ",
);
export const cash = phrases("cash", "cod", "नकद", "कैश", "सीओडी", "பணமாக", "சிஓடி", "ನಗದು", "ಸಿಒಡಿ");
const conflicts = [
  "im out", "am out", "out of town", "not available", "not home", "not free", "not possible", "not working",
  "wont work", "wont be home", "will not be home", "wont be at home", "will not be at home", "not at home",
  "cant make it", "cannot make it", "away", "busy", "meeting", "meetings", "travelling", "traveling", "unavailable",
  "nahi rahunga", "nahi rahungi", "nhi rahunga", "nahi honga", "ghar pe nahi", "ghar par nahi", "bahar",
  "नहीं रहूंगा", "नहीं रहूँगा", "नहीं रहूंगी", "नहीं रहूँगी", "घर पर नहीं", "घर पे नहीं", "व्यस्त", "उपलब्ध नहीं",
  "இருக்க மாட்டேன்", "இருக்கமாட்டேன்", "வீட்டில் இல்லை", "முடியாது", "பிஸி", "வெளியே",
  "ಮನೆಯಲ್ಲಿಲ್ಲ", "ಮನೆಯಲ್ಲಿ ಇಲ್ಲ", "ಇರುವುದಿಲ್ಲ", "ಇರಲ್ಲ", "ಬಿಡುವಿಲ್ಲ", "ಆಗುವುದಿಲ್ಲ", "ಹೊರಗೆ",
];
export const slotConflict = phrases(...conflicts);
export const unavailable = phrases(
  ...conflicts, "out of", "cant", "cannot",
  "not in the", "not morning", "not afternoon", "not evening", "not tomorrow", "not today",
  "nahi", "nahin", "mat", "नहीं", "बाहर", "இல்லை", "ಇಲ್ಲ",
);

// In "usi time par", par is a postposition. Elsewhere it can mean "but".
export const harmlessContext = /\b(?:i will|ill) wait\b|\b(?:time|address|ghar|pate|slot) par\b|\bright away\b|\bwait panren\b|காத்திருப்பேன்/gu;
export const qualification = phrases(
  "par", "mt", "varna", "baad me", "baad mein", "mat", "nhi", "nahi", "नहीं", "बाद में",
  "ஆனா", "aanaal", "aanal", "aana", "illai", "illa", "வேணா", "aadre", "adare", "aadare", "adre", "beda", "ಬೇಡ",
  "only after", "once approved", "subject to", "depending on", "once they", "once he", "once she",
);
const unsafeExtra = phrases(
  "ask", "decide", "decides", "permission", "check", "whether", "first", "deciding", "pending", "unsure",
  "asks", "agree", "agrees", "approves", "approve", "approval", "allows", "depends", "mom", "dad", "wife", "husband",
  "brother", "sister", "family", "someone", "anyone", "call", "phone", "ring", "hear", "heard", "unless",
  "appointment", "ticket", "membership", "subscription", "reservation", "payment", "booking", "refund", "pickup",
  "listening", "listen", "hear", "speaking", "talking", "understand", "understood", "saying", "said", "says",
  "next", "month", "months", "week", "weeks", "weekend", "year", "after", "instead", "mahine", "mahina", "hafte", "hafta", "agle", "agla",
  "महीने", "महीना", "हफ्ते", "हफ़्ते", "अगले", "அடுத்த", "மாதம்", "வாரம்", "ಮುಂದಿನ", "ತಿಂಗಳು", "ವಾರ",
  "later", "before", "hold", "stop", "until", "unless", "or", "only when", "bad", "early", "late", "difficult",
  "problem", "impossible", "change", "wrong", "cancelled", "already", "mistake", "replace", "replacement", "exchange",
  "else", "other", "somewhere", "office", "street", "road", "gate", "pin", "landmark", "city", "taxi", "tickets",
  "par", "puch", "pooch", "puchna", "pehle", "baad", "bolo", "suno", "sun", "suna", "samjha", "mushkil", "galat",
  "karu", "kya", "mummy", "papa", "puchna", "poochna", "poochke", "puchke", "dekh", "badlo", "badalna",
  "पूछ", "पहले", "बाद", "सुन", "बोल", "दिक्कत", "गलत", "रुक", "या",
  "ana", "vera", "bere", "apram", "piragu", "illa", "mudiyathu", "ketu", "kettu", "pesunga", "kelvi",
  "pannatheenga", "pannadheenga", "vendam", "venam", "vendaa", "matten", "kekkanum", "yaaru", "yaarunga",
  "madbedi", "maadbedi", "madabedi", "maadabedi", "bedi", "bedaa", "agalla", "bekilla", "yaaru", "swalpa",
  "கேட்ட", "கேட்க", "பேச", "கேட்கிற", "அப்புறம்", "வேறு", "இல்லை", "மாட்டேன்", "அல்லது",
  "aadre", "adre", "aadare", "adare", "amele", "illa", "agalla", "kelbeku", "kelthidini", "heli",
  "ಕೇಳ", "ಮೇಲೆ", "ಆಮೇಲೆ", "ಅಥವಾ", "ನಿರ್ಧರಿಸ", "ಹೇಳಿ", "ಇಲ್ಲ", "ಬೇರೆ",
);

// Check for competing actions before granting any allowance for extra words.
export function competingRequest(action: Change, text: string) {
  if (action === "reattempt") text = text.replace(/\b(?:i will|ill|i can) collect it\b/, "");
  if (cash.test(text) || callbackRequest.test(text) || otherRequest.test(text) || bargain.test(text)) return true;
  if (action !== "rto" && (returnVerb.test(text) || refuse.test(text))) return true;
  if (action !== "payment_mode" && (payment.test(text) || prepaid.test(text) || link.test(text))) return true;
  if (action !== "address" && (destination.test(text) || addressWords.test(text)
      || saveVerb.test(text.replace(/\bkeep it\b/, "")))) return true;
  const scheduling = action === "address" ? text.replace(/\bdeliver\b/g, "") : text;
  if (action !== "reattempt" && (scheduleWords.test(scheduling) || redelivery.test(scheduling) || bookVerb.test(scheduling))) return true;
  return false;
}

// Words are ordered from one to twelve and only recognized before clock units.
export const spokenHours: [string[], string][] = [
  ["one two three four five six seven eight nine ten eleven twelve".split(" "), "o'clock|am\\b|pm\\b"],
  ["ek do teen chaar paanch chhe saat aath nau das gyarah barah".split(" "), "baje|bje"],
  ["एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह".split(" "), "बजे"],
  ["ஒரு இரண்டு மூன்று நான்கு ஐந்து ஆறு ஏழு எட்டு ஒன்பது பத்து பதினொரு பன்னிரண்டு".split(" "), "மணி"],
  ["ಒಂದು ಎರಡು ಮೂರು ನಾಲ್ಕು ಐದು ಆರು ಏಳು ಎಂಟು ಒಂಬತ್ತು ಹತ್ತು ಹನ್ನೊಂದು ಹನ್ನೆರಡು".split(" "), "ಗಂಟೆ"],
];

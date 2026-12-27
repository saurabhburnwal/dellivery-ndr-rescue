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

export const romanTamil = phrases(
  "naalai", "naalaiku", "naalaikku", "nalaiku", "nalai", "naaliku", "marunaal", "innaiku",
  "kaalai", "kalaila", "madhiyam", "maalai", "saayangaalam", "aama", "aamam", "seri",
  "saringa", "venam", "vendam", "pannunga", "anupunga", "anuppunga", "veetla", "pakkathula",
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
);
export const complaint = phrases(
  "useless", "terrible service", "worst company", "worst service", "nonsense", "garbage", "trash",
  "pathetic", "scam", "fraud", "bekaar", "bekar", "bakwas", "बेकार", "बकवास", "परेशान मत करो",
  "தொல்லை செய்யாதீர்கள்", "மோசமான", "ತೊಂದರೆ ಕೊಡಬೇಡಿ", "ಕೆಟ್ಟ ಕಂಪನಿ", "ಕಳಪೆ",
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
  "bus", "train", "flight", "ticket", "hotel", "restaurant", "tourist", "capital", "cook", "bitcoin",
  "bus route", "khana", "bante", "banate", "banaun", "बनाते", "बनाना", "डालते", "रेसिपी", "ट्रेन", "बस",
  "சமையல்", "சமைக்க", "ரயில்", "பஸ்", "ಅಡುಗೆ", "ಬಸ್", "ರೈಲು",
);

export const notOrdered = phrases(
  "never ordered", "didnt order", "did not order", "not ordered", "havent ordered", "not my order",
  "isnt mine", "not mine", "not ours", "wrong person", "wrong number", "never placed", "didnt place",
  "maine order nahi", "order hi nahi", "order nahi kiya", "mera order nahi", "ऑर्डर नहीं किया", "ऑर्डर ही नहीं",
  "मैंने ऑर्डर नहीं", "मैंने यह ऑर्डर नहीं", "ஆர்டர் செய்யவில்லை", "ஆர்டர் பண்ணல", "order pannala",
  "ಆರ್ಡರ್ ಮಾಡಿಲ್ಲ", "ಆರ್ಡರ್ ಮಾಡಲಿಲ್ಲ",
);
export const refuse = phrases(
  "cancel", "cancellation", "return it", "return this", "return my order", "return the order", "return the parcel",
  "send back", "send it back", "send this back", "take it back", "return to sender", "refuse",
  "no longer need", "no longer want", "dont need it", "dont need this", "wont accept", "decline delivery",
  "nahi chahiye", "nahin chahiye", "nhi chahiye", "nahi lena", "wapas le", "wapas bhej", "wapas karo",
  "lauta", "lautao", "return karo", "return kar", "वापस ले", "वापस भेज", "नहीं चाहिए", "नहीं लेना",
  "लौटाइए", "लौटा दो", "रद्द कर", "रद्द कीजिए", "कैंसिल कर", "कैंसल कर", "வேண்டாம்", "வேணாம்", "திருப்பி அனுப்ப",
  "ரத்து செய்", "ரத்து பண்ண", "கேன்சல்", "ரிட்டர்ன்", "vendam", "ಬೇಡ", "ವಾಪಸ್ ಕಳ", "ಹಿಂತಿರುಗಿಸ", "ರದ್ದು ಮಾಡ", "beda",
);
export const prepaid = phrases(
  "prepaid", "pre paid", "upi", "online", "payment link", "pay link", "gpay", "google pay", "phonepe",
  "paytm", "net banking", "debit card", "credit card", "pay now", "ऑनलाइन", "यूपीआई", "भुगतान", "प्रीपेड",
  "पेमेंट लिंक", "फोनपे", "ஆன்லை", "யுபிஐ", "செலுத்தலாமா", "பணம் செலுத்த", "ப்ரீபெய்டு", "ஆன் லைன்",
  "ಆನ್‌ಲೈನ್", "ಆನ್ಲೈನ್", "ಯುಪಿಐ", "ಪಾವತಿ", "ಪ್ರೀಪೇಯ್ಡ್",
);

export const affirmative = phrases(
  "yes", "yeah", "yep", "yup", "ya", "ok", "okay", "sure", "fine", "right", "correct", "confirm", "confirmed",
  "go ahead", "proceed", "book it", "book that", "do it", "sounds good", "sounds fine", "looks good", "thats it",
  "thats good", "thats my place", "thats my home", "thats the place", "done", "definitely", "agreed",
  "haan", "haa", "ha", "han", "haanji", "hanji", "ji", "sahi", "theek", "thik", "bilkul", "pakka", "zaroor",
  "karo", "kar do", "kar dijiye", "bhej do", "bhejo", "chalega", "हाँ", "हां", "जी", "सही", "ठीक", "बिल्कुल",
  "बिलकुल", "पक्का", "ज़रूर", "जरूर", "कर दीजिए", "कर दें", "कर दो", "भेजिए", "लौटाइए", "ஆம்", "ஆமா",
  "சரி", "ஓகே", "உறுதி", "அனுப்புங்க", "அனுப்புங்கள்", "செய்யுங்கள்", "பண்ணுங்க", "aama", "aamam",
  "seri", "saringa", "ಹೌದು", "ಸರಿ", "ಖಂಡಿತ", "ಮಾಡಿ", "ಕಳುಹಿಸಿ", "ಹಾಗೇ", "ಒಪ್ಪಿಗೆ", "ಓಕೆ", "haudu", "howdu",
);
export const negative = phrases(
  "no", "nope", "nah", "wrong", "incorrect", "nahi", "nahin", "nhi", "galat", "नहीं", "गलत", "இல்லை",
  "தவறு", "சரியில்லை", "illa", "ತಪ್ಪು", "ಸರಿಯಿಲ್ಲ",
);
export function isNegative(text: string) {
  // Kannada "ಇಲ್ಲ" (no) is also the start of "ಇಲ್ಲಿ" (here).
  return negative.test(text) || /(?:^| )ಇಲ್ಲ(?:$| )/u.test(text);
}
export const question = phrases(
  "why", "when", "where", "is it", "are we", "will it", "does that", "did you", "how", "what", "who", "which", "are you sure", "is that", "can you", "could you",
  "will you", "would you", "can i", "do i", "should i", "kab", "kahan", "kaise", "kya", "kyun", "kyu", "kaun",
  "कब", "कहाँ", "कैसे", "क्यों", "क्या", "कौन", "எப்போது", "எங்கே", "எப்படி", "ஏன்", "என்ன", "முடியுமா",
  "எப்போ", "ಯಾವಾಗ", "ಎಲ್ಲಿ", "ಹೇಗೆ", "ಏಕೆ", "ಯಾಕೆ", "ಏನು", "ಯಾರು",
);
export const redelivery = phrases("reattempt", "re attempt", "redeliver", "re deliver", "redelivery", "re delivery", "schedule", "reschedule", "फिर से भेज", "दोबारा भेज", "மீண்டும் அனுப்ப", "ಮತ್ತೆ ಕಳುಹಿ");

export const streetEnd = phrases(
  "street", "road", "rd", "lane", "nagar", "colony", "sector", "layout", "cross", "phase", "block", "tower",
  "floor", "apartment", "apartments", "apt", "flats", "villa", "building", "enclave", "residency", "heights",
  "society", "complex", "plaza", "chawl", "grove", "view", "park", "garden", "marg", "gali", "terrace",
  "मार्ग", "गली", "नगर", "अपार्टमेंट", "धाम", "कॉलोनी", "தெரு", "சாலை", "இல்லம்", "நகர்", "ರಸ್ತೆ", "ನಗರ", "ಮನೆ",
);
export const landmarkBefore = phrases(
  "landmark", "near", "opposite", "opp", "behind", "beside", "next to", "above", "below", "across from",
  "in front of", "paas mein", "paas me", "पास में", "लैंडमार्क", "नज़दीक", "அடையாளம்", "ಗುರುತು",
);
export const landmarkAfter = phrases(
  "ke paas", "k paas", "ke pas", "ke samne", "ke saamne", "ke piche", "ke peeche", "ke bagal", "ke side",
  "ke upar", "k upar", "के पास", "के सामने", "के पीछे", "के बगल", "के ऊपर", "के नज़दीक",
  "அருகில்", "எதிரில்", "எதிர்ல", "பக்கத்தில்", "பக்கத்துல", "பின்னாடி", "pakkathula", "arugil", "ethirla",
  "ಹತ್ತಿರ", "ಎದುರು", "ಪಕ್ಕ", "ಮುಂದೆ", "ಹಿಂದೆ", "hattira", "pakkadalli",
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
  "notifications", "alerts", "updates", "संदेश", "मैसेज", "मेसेज", "एसएमएस", "संपर्क", "कॉल",
  "செய்தி", "மெசேஜ்", "குறுஞ்செய்தி", "தொடர்பு", "அழைப்பு", "ಸಂದೇಶ", "ಮೆಸೇಜ್", "ಸಂಪರ್ಕ", "ಕಾಲ್",
);
export const endContact = phrases(
  "mat bhejo", "mat bhejna", "mat karo", "mat karna", "band karo", "band kar do", "bhejna band",
  "nahi chahiye", "nhi chahiye", "बंद कर", "बंद कीजिए", "मत भेज", "मत कर", "मत कीजिए", "नहीं चाहिए",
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
  "இருந்தாலும்", "முதலில்", "கேட்டு", "பார்க்கிறேன்", "ಬಹುಶಃ", "ಗೊತ್ತಿಲ್ಲ", "ಆದರೆ", "ಆದ್ರೆ", "ಮೊದಲು", "ಕೇಳಿ", "ನೋಡುತ್ತೇನೆ",
);
export const negation = phrases(
  "not", "dont", "didnt", "isnt", "arent", "wasnt", "shouldnt", "couldnt", "doesnt", "wont", "wouldnt", "cant", "cannot", "never", "mistake", "mat",
  "नही", "செய்யாத", "பண்ணாத", "வேண்டாம்", "வேணாம்", "vendam", "venam", "beda", "ಬೇಡ", "ಮಾಡಬೇಡ",
);
export const change = phrases(
  "change", "modify", "different", "shift", "move", "badal", "badalna", "बदल", "மாற்ற", "மாத்த", "ಬದಲಾಯಿಸ",
);

export const keepOrder = phrases(
  "want to keep", "ill keep it", "ill take it", "keep it", "changed my mind", "mat cancel", "mat return",
  "mat wapas", "रद्द मत", "कैंसल मत", "वापस मत", "मत रद्द", "मत कैंसल", "मत वापस",
  "ரத்து செய்ய வேண்டாம்", "ரத்து செய்யாத", "திருப்பி அனுப்ப வேண்டாம்", "திருப்பி அனுப்பாத",
  "ರದ್ದು ಮಾಡಬೇಡ", "ವಾಪಸ್ ಕಳುಹಿಸಬೇಡ", "ವಾಪಸ್ ಬೇಡ",
);
export const cashOnly = phrases(
  "stick to cash", "only have cash", "pay cash", "cash only", "cash on delivery", "cod only", "keep cod",
  "cash hi", "sirf cash", "cod hi", "सिर्फ नकद", "सिर्फ कैश", "नकद ही", "कैश ही", "பணமாகவே", "ನಗದು ಮಾತ್ರ",
);
export const addressWords = phrases("address", "pincode", "pin code", "landmark", "पता", "पिनकोड", "முகவரி", "ವಿಳಾಸ");
export const deliveryWords = phrases(
  "deliver", "delivery", "bring it", "keep it", "want it", "want the order", "slot", "चाहिए मुझे",
  "डिलीवरी", "டெலிவரி", "ಡೆಲಿವರಿ",
);
export const cash = phrases("cash", "cod", "नकद", "कैश", "பணமாக", "ನಗದು");
export const unavailable = phrases(
  "im out", "am out", "out of", "not available", "not home", "not free", "not possible", "not working",
  "wont work", "cant", "cannot", "busy", "meeting", "meetings", "travelling", "traveling", "unavailable",
  "not in the", "not morning", "not afternoon", "not evening", "not tomorrow", "not today",
  "nahi", "nahin", "mat", "bahar", "नहीं", "व्यस्त", "बाहर", "இல்லை", "முடியாது", "வெளியே", "ಇಲ್ಲ", "ಆಗುವುದಿಲ್ಲ", "ಹೊರಗೆ",
);

// Words are ordered from one to twelve and only recognized before clock units.
export const spokenHours: [string[], string][] = [
  ["one two three four five six seven eight nine ten eleven twelve".split(" "), "o'clock|am\\b|pm\\b"],
  ["ek do teen chaar paanch chhe saat aath nau das gyarah barah".split(" "), "baje|bje"],
  ["एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह".split(" "), "बजे"],
  ["ஒரு இரண்டு மூன்று நான்கு ஐந்து ஆறு ஏழு எட்டு ஒன்பது பத்து பதினொரு பன்னிரண்டு".split(" "), "மணி"],
  ["ಒಂದು ಎರಡು ಮೂರು ನಾಲ್ಕು ಐದು ಆರು ಏಳು ಎಂಟು ಒಂಬತ್ತು ಹತ್ತು ಹನ್ನೊಂದು ಹನ್ನೆರಡು".split(" "), "ಗಂಟೆ"],
];

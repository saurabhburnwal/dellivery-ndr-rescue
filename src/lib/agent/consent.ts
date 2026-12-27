// Deterministic safety guards that run on raw customer text regardless of
// whether Gemini, Groq, or keyword fallback produced the intent.

import { parseDayWord, parseTimeSlot } from "./policy";
import type { Intent, TmsAction } from "./types";

export type ConsentBlockReason =
  | "empty"
  | "question"
  | "wait"
  | "hedge"
  | "negation"
  | "new_request"
  | "not_affirmative";

export interface ConsentCheckResult {
  allowed: boolean;
  reason?: ConsentBlockReason;
}

// Strip emojis, variation selectors, ZWJ, and punctuation so "STOP 🛑" or "Please stop."
// can be checked cleanly as a standalone opt-out.
function normalizeForStandalone(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, " ")
    .replace(/[\p{P}\p{S}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const STANDALONE_STOP_RE =
  /^(?:(?:please|pls|plz|kindly|कृपया|दया\s+करके|தயவுசெய்து|ದಯವಿಟ್ಟು)\s+)?(?:stop|opt\s*out|unsubscribe(?:\s+me)?|रुको|बंद\s+करो|बंद\s+कीजिए|நிறுத்து|நிறுத்துங்கள்|நிறுத்துங்க|ನಿಲ್ಲಿಸಿ|ನಿಲ್ಲಿಸು)(?:\s+(?:please|pls|plz|now|me|करो|कीजिए))?$/i;

const NEGATED_OPT_OUT_RE =
  /\b(?:don'?t|do\s+not|never)\s+(?:stop|unsubscribe|opt[\s-]?out)\b/i;

// Clear requests to stop messages/contacting across all 5 languages.
// Never matches "bus stop", "non-stop", "एक मिनट रुको", "stop wasting my time",
// or Tamil parking instructions ("வாசலில் வண்டியை நிறுத்துங்கள்").
const EXPLICIT_OPT_OUT_RE =
  /\b(?:unsubscribe|opt[\s-]?out)\b|\b(?:stop|quit|cease)\s+(?:messaging|messages|texting|texts|sending(?:\s+me)?(?:\s+(?:messages?|texts?|sms))?|contacting(?:\s+me)?|calling(?:\s+me)?|notifying(?:\s+me)?|sms|whatsapp|bhejna)\b|\b(?:do\s+not|don'?t)\s+(?:message|text|contact|sms|send\s+(?:me\s+)?(?:messages?|texts?|sms))\b|\bno\s+more\s+(?:messages?|texts?|sms)\b|\b(?:message|messages|msg|sms)\s+(?:mat\s+bhejo|mat\s+karo|band\s+karo|band\s+kar\s+do|bhejna\s+band)\b|\b(?:bhejna\s+band\s+karo|mujhe\s+(?:aur\s+)?(?:message|msg)\s+mat\s+bhejo|mujhe\s+contact\s+mat\s+karo)\b|(?:संदेश|मैसेज|मेसेज|एसएमएस)\s*(?:भेजना\s*)?(?:बंद\s*(?:कर|करो|करें|कीजिए|कर\s*दीजिए|कर\s*दो)|मत\s*(?:भेजो|भेजें|भेजिए|करो|करें|कीजिए))|(?:मुझसे|मुझे)\s*(?:संपर्क|मैसेज|संदेश)\s*(?:मत\s*(?:करें|करो|भेजें|भेजो)|बंद\s*कर)|(?:செய்தி|செய்திகள்|மெசேஜ்|குறுஞ்செய்தி|தொடர்பு)\s*(?:அனுப்புவதை|அனுப்ப|கொள்வதை|கொள்ள)?\s*(?:நிறுத்து|நிறுத்துங்கள்|நிறுத்துங்க|அனுப்பாதீர்கள்|அனுப்பாதே|வேண்டாம்|வேணாம்)|(?:ಸಂದೇಶ|ಮೆಸೇಜ್|ಸಂಪರ್ಕ)\s*(?:ಕಳುಹಿಸುವುದನ್ನು|ಕಳುಹಿಸ|ಮಾಡುವುದನ್ನು)?\s*(?:ನಿಲ್ಲಿಸಿ|ನಿಲ್ಲಿಸು|ಕಳುಹಿಸಬೇಡಿ|ಬೇಡ)/i;

/**
 * Deterministic STOP detector. Runs before any LLM call and in every phase.
 */
export function isExplicitStop(rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed) return false;
  if (NEGATED_OPT_OUT_RE.test(trimmed)) return false;

  const standalone = normalizeForStandalone(trimmed);
  if (standalone && STANDALONE_STOP_RE.test(standalone)) {
    return true;
  }

  return EXPLICIT_OPT_OUT_RE.test(trimmed);
}

// Customer withdrawing a cancellation/return ("Don't cancel", "I want to keep it").
const WITHDRAW_CANCEL_RE =
  /\b(?:don'?t|do\s+not|never|no)\s+(?:cancel|return|send\s+(?:it\s+)?back)\b|\b(?:want\s+to\s+keep|i'?ll\s+(?:keep|take)\s+it|keep\s+it|changed\s+my\s+mind)\b|\b(?:cancel|return|wapas)\s+mat\s+(?:karo|karna|bhejo|bhejna)\b|\bmat\s+(?:cancel|return|wapas)\b|(?:रद्द|कैंसल|वापस)\s*मत\s*(?:करो|करना|कीजिए|भेजो|भेजें)|मत\s*(?:रद्द|कैंसल|वापस)|(?:ரத்து|திருப்பி)\s*(?:செய்ய|அனுப்ப)\s*(?:வேண்டாம்|வேணாம்|ாதீர்கள்|ாதே)|(?:ರದ್ದು|ವಾಪಸ್)\s*(?:ಮಾಡಬೇಡಿ|ಮಾಡಬೇಡ|ಕಳುಹಿಸಬೇಡಿ|ಬೇಡ)/i;

export function isCancelWithdrawal(rawText: string): boolean {
  return WITHDRAW_CANCEL_RE.test(rawText);
}

// Customer declining online/prepaid and choosing to stay on cash/COD.
const DECLINE_PREPAID_RE =
  /\b(?:no|not|don'?t\s+want(?:\s+to)?|do\s+not\s+want(?:\s+to)?|won'?t|avoid)\s+(?:prepaid|online|upi|pay\s+online|payment\s+link)\b|\b(?:stick\s+to\s+cash|only\s+have\s+cash|pay\s+cash|cash\s+only|cash\s+on\s+delivery|cod\s+only|keep\s+cod)\b|\b(?:online|prepaid|upi)\s+(?:nahi|nahin|mat)\b|\b(?:cash\s+hi|sirf\s+cash|cod\s+hi)\b|(?:ऑनलाइन|प्रीपेड|यूपीआई)\s*(?:नहीं|मत)|सिर्फ\s*(?:नकद|कैश)|(?:नकद|कैश)\s*(?:ही|दूँगा|दूंगा)|(?:ஆன்லைன்|ப்ரீபெய்டு|யுபிஐ)\s*(?:வேண்டாம்|இல்லை)|பணமாகவே|(?:ಆನ್‌?ಲೈನ್|ಪ್ರೀಪೇಯ್ಡ್|ಯುಪಿಐ)\s*(?:ಬೇಡ|ಇಲ್ಲ)|ನಗದು\s*ಮಾತ್ರ/i;

export function isDeclinePrepaid(rawText: string): boolean {
  return DECLINE_PREPAID_RE.test(rawText);
}

// Explicit refusal / cancellation / return of the parcel across all 5 languages.
const EXPLICIT_REFUSAL_RE =
  /\b(?:don'?t\s+want(?!\s+(?:to\s+pay|prepaid|online|upi|morning|afternoon|evening))|do\s+not\s+want(?!\s+(?:to\s+pay|prepaid|online|upi|morning|afternoon|evening))|no\s+longer\s+want|cancel(?:\s+it|\s+the\s+order|\s+order|\s+karo|\s+please)?|return\s+it|send\s+it\s+back|take\s+it\s+back|nahi\s+chahiye|nahin\s+chahiye|wapas\s+le\s*jao|wapas\s+bhej|wapas\s+karo|refuse)\b|नहीं\s+चाहिए|वापस\s+(?:ले|भेज)|लौटा(?:इए|ओ|ना)|रद्द\s*(?:कीजिए|करो|कर\s*दो|कर\s*दें|कर\s*दीजिए|करना)|வேண்டாம்|திருப்பி\s*அனுப்பு|ரத்து\s*(?:செய்யுங்கள்|செய்|பண்ணுங்க)|ಬೇಡ|ವಾಪಸ್\s*ಕಳುಹಿಸಿ|ರದ್ದು\s*ಮಾಡಿ/i;

export function isExplicitRefusal(rawText: string): boolean {
  if (isCancelWithdrawal(rawText) || isDeclinePrepaid(rawText)) {
    return false;
  }
  return EXPLICIT_REFUSAL_RE.test(rawText);
}

// Consent blockers across all 5 languages.
const QUESTION_BLOCK_RE =
  /[?？]|\b(?:how\s+do|how\s+to|are\s+you\s+sure|is\s+that\s+(?:right|correct)|what\s+if|when\s+will|where|why|which|who|could\s+you\s+tell|can\s+you\s+tell)\b|\b(?:kaise|kab|kahan|kyun|kyu|kaun|kya\s+(?:yeh|ye|karu|karna|hoga))\b|कैसे|कब|कहाँ|क्यों|எப்படி|எப்போது|எங்கே|ஏன்|ಹೇಗೆ|ಯಾವಾಗ|ಎಲ್ಲಿ|ಏಕೆ|ಯಾಕೆ/i;

const WAIT_BLOCK_RE =
  /\b(?:wait|hold\s+on|(?:one|a)\s+sec(?:ond)?|(?:one|a)\s+minute|a\s+moment|hang\s+on|not\s+yet|\byet\b|later|pause|give\s+me\s+a)\b|\b(?:ruko|rukiye|ruk|ek\s+min(?:ute)?|thoda\s+ruko|abhi\s+nahi|abhi\s+mat|baad\s+mein)\b|रुको|रुकिए|रुकिये|एक\s+मिनट|थोड़ा\s+रुको|अभी\s+नहीं|अभी\s+.*मत|बाद\s+में|காத்திரு|பொறு|ஒரு\s+நிமி(?:ஷம்|டம்)|இப்போ\s+வேண்டாம்|பிறகு|ತಡಿ|ತಡೆಯಿರಿ|ಒಂದು\s+ನಿಮಿಷ|ಸ್ವಲ್ಪ\s+ತಡಿ|ಈಗ\s+ಬೇಡ|ನಂತರ/i;

const HEDGE_OR_CONDITION_RE =
  /\b(?:maybe|perhaps|might|possibly|not\s+sure|unsure|i\s+guess|probably|depends|only\s+if|if\s+you|unless|provided|but|however|though|except|instead|rather|actually|change|different|another|let\s+me\s+(?:just\s+|first\s+)?(?:check|think|ask|confirm|see|verify)|discount|refund|cashback|knock\s+.*off|free\s+delivery)\b|₹|\b(?:rs\.?|rupees)\s*\d|\b(?:shayad|shaayad|pata\s+nahi|agar|lekin|magar|(?:puchh|poochh|dekh)\s+ke|check\s+karke|pehle\s+.*(?:puchh|poochh|check|dekh)|soch\s+ke|badal|badalna)\b|शायद|पता\s+नहीं|अगर|यदि|लेकिन|मगर|परंतु|किंतु|पूछना|चेक\s*कर|बदल|छूट|रिफंड|ஒருவேளை|தெரியல|தெரியவில்லை|ஆனால்|இருந்தாலும்|முதலில்|கேட்டு|பார்க்கிறேன்|மாற்ற|தள்ளுபடி|ಬಹುಶಃ|ಗೊತ್ತಿಲ್ಲ|ಆದರೆ|ಆದ್ರೆ|ಮೊದಲು|ಕೇಳಿ|ನೋಡುತ್ತೇನೆ|ಬದಲಾಯಿಸ|ರಿಯಾಯಿತಿ/i;

const NEGATION_BLOCK_RE =
  /\b(?:no|not|dont|don'?t|didn'?t|doesn'?t|won'?t|wouldn'?t|can'?t|cannot|never|nope|nah|wrong|incorrect|mistake|nahi|nahin|mat|galat|sahi\s+nahi|theek\s+nahi|thik\s+nahi)\b|(?:^|[\s,।.])(?:नहीं|नही|मत|गलत|ना)(?:$|[\s,।.])|सही\s+नहीं|ठीक\s+नहीं|இல்லை|இல்ல|தவறு|சரியில்லை|சரி\s+இல்லை|வேண்டாம்|வேணாம்|செய்யாதே|செய்யாதீர்கள்|பண்ணாதீங்க|ಇಲ್ಲ|ತಪ್ಪು|ಸರಿಯಿಲ್ಲ|ಸರಿ\s+ಇಲ್ಲ|ಬೇಡ|ಮಾಡಬೇಡಿ|ಮಾಡಬೇಡ/i;

// Positive confirmation tokens across all 5 languages.
const AFFIRMATIVE_RE =
  /\b(?:yes|yeah|yep|yup|ya|ok|okay|sure|fine|right|correct|confirm|confirmed|go\s+ahead|proceed|book|do\s+it|sounds\s+good|sounds\s+fine|looks\s+good|that'?s\s+(?:it|right|fine|good|my\s+(?:place|home)|the\s+place)|done|definitely|agreed|haan|haa|ha|han|haanji|hanji|ji|sahi|theek|thik|bilkul|pakka|zaroor|karo|kar\s+do|kar\s+dijiye|bhej\s+do|bhejo|chalega)\b|हाँ|हां|जी|सही|ठीक|बिल्कुल|बिलकुल|पक्का|ज़रूर|जरूर|कर\s*(?:दीजिए|दें|दो)|भेजिए|लौटाइए|ஆம்|ஆமா|ஆமாம்|சரி|சரிதான்|ஓகே|உறுதி|அனுப்புங்க|அனுப்புங்கள்|செய்யுங்கள்|பண்ணுங்க|ಹೌದು|ಸರಿ|ಸರಿಯಾಗಿದೆ|ಖಂಡಿತ|ಮಾಡಿ|ಕಳುಹಿಸಿ|ಹಾಗೇ|ಒಪ್ಪಿಗೆ|ಓಕೆ/i;

const PINCODE_IN_TEXT_RE = /\b[1-9]\d{5}\b/;

function hasConflictingRequest(rawText: string, pending?: TmsAction): boolean {
  const day = parseDayWord(rawText);
  const slot = parseTimeSlot(rawText);
  const hasSchedule =
    day.date !== undefined ||
    day.dayOffset !== undefined ||
    day.weekday !== undefined ||
    slot !== undefined;

  if (!pending) return hasSchedule;

  switch (pending.type) {
    case "rto":
      // Asking for redelivery, prepaid, or address change conflicts with pending RTO.
      if (hasSchedule) return true;
      return /\b(?:re-?attempt|re-?deliver|redelivery|deliver|delivery|schedule|slot|prepaid|upi|online|address|pincode|keep\s+it)\b|डिलीवरी|पता|டெலிவரி|முகவரி|ಡೆಲಿವರಿ|ವಿಳಾಸ/i.test(
        rawText,
      );

    case "reattempt":
      // Any new date/time, cancellation, prepaid, or address detail conflicts with a bare yes.
      if (hasSchedule || PINCODE_IN_TEXT_RE.test(rawText)) return true;
      return /\b(?:cancel|return|rto|prepaid|upi|online|address|pincode)\b|रद्द|वापस|पता|ரத்து|திருப்பி|முகவரி|ರದ್ದು|ವಾಪಸ್|ವಿಳಾಸ/i.test(
        rawText,
      );

    case "payment_mode":
      if (hasSchedule || PINCODE_IN_TEXT_RE.test(rawText)) return true;
      return /\b(?:cash|cod|cancel|return|address|pincode)\b|नकद|कैश|रद्द|वापस|ரத்து|ರದ್ದು/i.test(
        rawText,
      );

    case "address":
      if (hasSchedule || PINCODE_IN_TEXT_RE.test(rawText)) return true;
      return /\b(?:cancel|return|prepaid|upi|schedule)\b|रद्द|वापस|ரத்து|ರದ್ದು/i.test(
        rawText,
      );

    case "opt_out":
      return false;
  }
}

/**
 * Deterministic consent guard (runs on raw text after Gemini, Groq, or keyword extraction).
 * A write may happen ONLY if the extractor says confirm_yes AND this returns { allowed: true }.
 */
export function checkExplicitConsent(
  rawText: string,
  pending?: TmsAction,
): ConsentCheckResult {
  const text = rawText.trim();
  if (!text) return { allowed: false, reason: "empty" };
  if (QUESTION_BLOCK_RE.test(text)) return { allowed: false, reason: "question" };
  if (WAIT_BLOCK_RE.test(text)) return { allowed: false, reason: "wait" };
  if (HEDGE_OR_CONDITION_RE.test(text)) return { allowed: false, reason: "hedge" };
  if (NEGATION_BLOCK_RE.test(text)) return { allowed: false, reason: "negation" };
  if (hasConflictingRequest(text, pending)) {
    return { allowed: false, reason: "new_request" };
  }
  if (!AFFIRMATIVE_RE.test(text)) {
    return { allowed: false, reason: "not_affirmative" };
  }
  return { allowed: true };
}

/**
 * At confirm_rto, a clear repeated refusal ("I said cancel it", "नहीं चाहिए, वापस भेज दो")
 * with no withdrawal, question, wait, hedge, or competing request counts as RTO confirmation.
 */
export function checkRtoInsistence(rawText: string): boolean {
  const text = rawText.trim();
  if (!text) return false;
  if (!isExplicitRefusal(text)) return false;
  if (QUESTION_BLOCK_RE.test(text)) return false;
  if (WAIT_BLOCK_RE.test(text)) return false;
  if (HEDGE_OR_CONDITION_RE.test(text)) return false;
  if (hasConflictingRequest(text, { type: "rto", reason: "" })) return false;
  return true;
}

const GRATITUDE_OR_ACK_RE =
  /^(?:thanks?(?:\s+(?:a\s+lot|so\s+much|you|bhai|bhaiya|ji))?|thank\s+you(?:\s+(?:so\s+much|very\s+much))?|thx|ty|ok|okay|great|cool|awesome|nice|got\s+it|noted|alright|all\s+good|sure|done|dhanyavaad|dhanyawad|shukriya|theek\s+hai|thik\s+hai|ok\s+thanks|yes(?:\s+(?:go\s+ahead|please|ok|thanks|book\s+it(?:\s+then)?))*|haan(?:\s+(?:theek\s+hai|sahi\s+hai|shukriya))?|धन्यवाद|शुक्रिया|ठीक\s+है|हाँ|நன்றி|சரி|ஆம்|ಧನ್ಯವಾದ|ಧನ್ಯವಾದಗಳು|ಸರಿ|ಹೌದು)$/i;

const CHANGE_BOOKING_WORDS_RE =
  /\b(?:change|reschedule|modify|update|cancel|return|wrong|mistake|instead|actually|different|another|shift|move|prepaid|upi|cash|address|pincode|landmark|morning|afternoon|evening|tomorrow|today|day\s+after|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\b(?:badal|badalna|galti|kal|parso|aaj|subah|dopahar|shaam|galat|wapas|pata|nahi\s+chahiye)\b|बदल|गलत|गलती|वापस|रद्द|कल|परसों|सुबह|दोपहर|शाम|पता|மாற்ற|தவறு|ரத்து|திருப்பி|நாளை|காலை|மதியம்|மாலை|முகவரி|ಬದಲಾಯಿಸ|ತಪ್ಪು|ರದ್ದು|ವಾಪಸ್|ನಾಳೆ|ಬೆಳಿಗ್ಗೆ|ಮಧ್ಯಾಹ್ನ|ಸಂಜೆ|ವಿಳಾಸ/i;

/**
 * In closed phase after a finished booking, distinguish polite "Thanks" / duplicate ack
 * (no reply, no action) from a genuine request to change the booking (handoff to Dellivery team).
 */
export function isGratitudeOrAck(rawText: string): boolean {
  const normalized = normalizeForStandalone(rawText);
  if (!normalized) return true;
  if (CHANGE_BOOKING_WORDS_RE.test(rawText)) return false;
  return GRATITUDE_OR_ACK_RE.test(normalized);
}

export function isClosedBookingChangeRequest(
  rawText: string,
  extractedIntent?: Intent,
): boolean {
  if (isGratitudeOrAck(rawText)) return false;
  if (CHANGE_BOOKING_WORDS_RE.test(rawText)) return true;
  if (!extractedIntent) return false;
  return (
    extractedIntent === "provide_slot" ||
    extractedIntent === "provide_address" ||
    extractedIntent === "want_prepaid" ||
    extractedIntent === "refuse" ||
    extractedIntent === "not_ordered" ||
    extractedIntent === "confirm_no" ||
    extractedIntent === "question"
  );
}

import { parseDayWord, parseTimeSlot } from "./policy";
import type { ExtractContext, Extraction, Lang, LlmUsage } from "./types";

const DEVANAGARI_RE = /[\u0900-\u097F]/;
const TAMIL_RE = /[\u0B80-\u0BFF]/;
const KANNADA_RE = /[\u0C80-\u0CFF]/;

const HINGLISH_WORDS_RE =
  /\b(?:haan|nahi|nahin|kal|parso|parson|parsu|aaj|subah|shaam|sham|dopahar|dopaher|bhaiya|bhai|ghar|pata|galat|paas|sahi|hai|hain|hoon|karo|karta|karti|karna|bhej|bhejo|bhejna|chahiye|wapas|band|tha|thi|maine|tum|aap|kya|kyun|mat|abhi|phir|pehle|toh|mein|accha|achha|batao|pagal|bekaar|bekar|dimaag|khao|jeeta|kaun|ruko|jao|theek|thik|lunga|kijiye|dijiye|sakta|sakti|baar|samne|piche|tarso)\b/i;

const ENGLISH_WORDS_RE =
  /\b(?:yes|yeah|no|nope|correct|sorry|please|deliver|delivery|tomorrow|today|morning|afternoon|evening|address|wrong|house|missing|landmark|cancel|order|ordered|return|want|cash|online|pay|send|link|useless|idiots|stupid|worst|hell|discount|refund|cashback|free|cricket|score|phone|recommend|travelling|traveling|works|missed|call|never|anymore|full|near|street|road|pincode|confirm)\b/i;

const UNIVERSAL_SHORT_RE = /^\s*(?:stop|ok|okay|\d+|[.,!?\s-]+)\s*$/i;

/**
 * Script-based + lexical language detection:
 * Devanagari -> hi, Tamil -> ta, Kannada -> kn, else Roman (hinglish if Hindi words, else en).
 * Keeps fallbackLang on purely numeric or universal tokens (e.g. "STOP", "411021").
 */
export function detectLanguage(text: string, fallbackLang: Lang = "en"): Lang {
  if (DEVANAGARI_RE.test(text)) return "hi";
  if (TAMIL_RE.test(text)) return "ta";
  if (KANNADA_RE.test(text)) return "kn";

  if (UNIVERSAL_SHORT_RE.test(text)) {
    return fallbackLang;
  }

  if (HINGLISH_WORDS_RE.test(text)) return "hinglish";
  if (ENGLISH_WORDS_RE.test(text)) return "en";

  return fallbackLang;
}

// Explicit opt-out: standalone STOP or explicit messaging opt-out (never "stop wasting my time").
const OPT_OUT_RE =
  /^\s*stop[.!\s]*$|\b(?:unsubscribe|opt[\s-]?out|do\s+not\s+(?:message|text|contact)|stop\s+(?:messaging|messages|texting|sending|calling|bhejna)|bhejna\s+band\s+karo|message\s+mat\s+bhejo|msg\s+mat\s+bhejo)\b|रुको|संदेश\s*बंद|मैसेज\s*बंद|நிறுத்து|நிறுத்துங்கள்|ನಿಲ್ಲಿಸಿ|ಮೆಸೇಜ್\s*ನಿಲ್ಲಿಸಿ/i;

const ABUSE_RE =
  /\b(?:useless|idiot|idiots|stupid|moron|dumb|worst\s+company|go\s+to\s+hell|shut\s+up|bastard|scam|scammers|fraud|cheat|cheaters|pagal|bekaar|bekar|dimaag\s+mat\s+khao|dimag\s+mat\s+khao|bakwas|nonsense|garbage|trash|pathetic|f\*+k|fuck|shit|bloody\s+hell)\b|बेकार|परेशान\s*मत\s*करो|पागल|बकवास|பயனற்றவர்கள்|தொல்லை\s*செய்யாதீர்கள்|மூட|ಅನುಪಯುಕ್ತ|ತೊಂದರೆ\s*ಕೊಡಬೇಡಿ|ಮೂರ್ಖ|ಕೆಟ್ಟ\s*ಕಂಪನಿ/i;

const REFUND_DISCOUNT_RE =
  /\b(?:refund|discount|cashback|cash\s*back|free\s*delivery|compensation|waive|coupon|promo|%\s*(?:off|discount))\b|छूट|रिफंड|कैशबैक|मुफ्त|मुफ़्त|फ्री|தள்ளுபடி|இலவசம்|பணம்\s*திருப்பி|ರಿಯಾಯಿತಿ|ಮರುಪಾವತಿ|ಉಚಿತ/i;

const OFF_TOPIC_RE =
  /\b(?:cricket|match|score|ipl|weather|movie|film|song|joke|news|politics|recipe|recommend\s+(?:a\s+)?(?:good\s+)?phone|accha\s+phone|achha\s+phone|good\s+phone|kaun\s+jeeta)\b|मैच|क्रिकेट|मौसम|फ़िल्म|गाना|மேட்ச்|கிரிக்கெட்|வானிலை|ಮ್ಯಾಚ್|ಕ್ರಿಕೆಟ್|ಹವಾಮಾನ/i;

const NOT_ORDERED_RE =
  /\b(?:never\s+ordered|didn'?t\s+order|did\s+not\s+order|not\s+ordered|haven'?t\s+ordered|maine\s+order(?:\s+hi)?\s+nahi|order\s+(?:hi\s+)?nahi\s+kiya)\b|मैंने\s+(?:यह\s+)?ऑर्डर\s+नहीं|ऑर्डर\s+नहीं\s+किया|ஆர்டர்\s+செய்யவில்லை|ಆರ್ಡರ್\s+ಮಾಡಿಲ್ಲ|ಆರ್ಡರ್\s+ಮಾಡಲಿಲ್ಲ/i;

const REFUSE_RE =
  /\b(?:don'?t\s+want|do\s+not\s+want|no\s+longer\s+want|cancel(?:\s+it|\s+karo|\s+order)?|return\s+it|send\s+it\s+back|take\s+it\s+back|nahi\s+chahiye|nahin\s+chahiye|wapas\s+le\s*jao|wapas\s+bhej|refuse)\b|नहीं\s+चाहिए|वापस\s+ले|रद्द\s+कीजिए|रद्द\s+करो|வேண்டாம்|திருப்பி\s+அனுப்பு|ரத்து\s+செய்யுங்கள்|ಬೇಡ|ವಾಪಸ್\s+ಕಳುಹಿಸಿ|ರದ್ದು\s+ಮಾಡಿ/i;

const PREPAID_RE =
  /\b(?:prepaid|upi|online|pay\s+online|payment\s+link|gpay|google\s*pay|phonepe|paytm|net\s*banking|debit\s+card|credit\s+card|pay\s+now)\b|ऑनलाइन|यूपीआई|भुगतान|ஆன்லைனில்|ஆன்லைன்|யுபிஐ|செலுத்தலாமா|ಆನ್‌ಲೈನ್|ಆನ್ಲೈನ್|ಯುಪಿಐ|ಪಾವತಿ/i;

const CONFIRM_YES_RE =
  /\b(?:yes|yeah|yep|yup|correct|confirm|confirmed|ok|okay|sure|fine|right|haan|ha|han|sahi|theek|thik|bilkul)\b|हाँ|हां|जी\s*हाँ|सही\s*है|ठीक\s*है|ஆம்|சரி|ஆமாம்|ಹೌದು|ಸರಿ|ಒಪ್ಪಿಗೆ/i;

const CONFIRM_NO_RE =
  /\b(?:no|nope|nah|wrong|incorrect|change|nahi|nahin|galat)\b|नहीं|गलत|இல்லை|தவறு|ಇಲ್ಲ|ತಪ್ಪು/i;

const QUESTION_RE =
  /\?|\b(?:why|when|where|how|what|who|which|kab|kahan|kaise|kya)\b|कब|कहाँ|कैसे|क्यों|எப்போது|எங்கே|எப்படி|ಯಾವಾಗ|ಎಲ್ಲಿ|ಹೇಗೆ/i;

const ADDRESS_SIGNAL_RE =
  /\[HOUSE\]|\b(?:address|street|road|rd|lane|nagar|colony|sector|layout|cross|main\s+(?:road|rd|street|st|cross|market)|phase|block|tower|floor|apartment|apt|flat|house\s+no|building|landmark|near|opposite|opp|behind|beside|pincode|pin\s*code|pin|pata|ghar\s+ka\s+(?:number|pata|address)|ke\s+paas)\b|पता|पिनकोड|के\s+पास|முகவரி|பின்கோடு|அருகில்|ವಿಳಾಸ|ಪಿನ್‌ಕೋಡ್|ಹತ್ತಿರ/i;

interface ParsedAddress {
  line1?: string;
  landmark?: string;
  pincode?: string;
}

function cleanSegment(s: string): string {
  return s
    .replace(/^[\s,.:;-]+/, "")
    .replace(/[\s,.:;-]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractPincode(text: string, inAddressPhase: boolean): string | undefined {
  // 1. Valid 6-digit Indian pincode (starts with 1-9)
  const sixDigit = /\b([1-9]\d{5})\b/.exec(text);
  if (sixDigit) return sixDigit[1];

  // 2. Explicitly labeled pincode (even if wrong length, e.g. 5-digit "41102" so policy can reject it)
  const labeled =
    /(?:pincode|pin\s*code|pin|पिनकोड|पिन|பின்கோடு|பின்|ಪಿನ್\s*ಕೋಡ್|ಪಿನ್)[:\s-]*(\d{4,7})\b/i.exec(
      text,
    );
  if (labeled) return labeled[1];

  // 3. Trailing comma + 5 digits in an address line (e.g. "landmark Government school, 40002")
  const trailingCommaDigits = /,\s*(\d{4,5})\s*\.?\s*$/.exec(text);
  if (trailingCommaDigits) return trailingCommaDigits[1];

  // 4. Standalone 4..7 digits when already collecting address
  if (inAddressPhase) {
    const bare = /\b(\d{4,7})\b/.exec(text);
    if (bare) return bare[1];
  }

  return undefined;
}

const PREAMBLE_RE =
  /^(?:.*?\.\s+)?(?:(?:the\s+)?address\s+is\s+wrong\.?|house\s+no\.?\s+is\s+missing\.?|address\s+galat\s+hai\.?|ghar\s+ka\s+number\s+missing\s+tha\.?|पता\s+गलत\s+है[।.]?|முகவரி\s+தவறு\.?|ವಿಳಾಸ\s+ತಪ್ಪಾಗಿದೆ\.?)\s*/i;

const LEADIN_RE =
  /^(?:it\s+is|full\s+address\s*:?|new\s+address\s*:?|my\s+address\s+is|address\s*:?)\s*/i;

const APOLOGY_ONLY_RE =
  /^(?:sorry|excuse\s+me|maaf\s+kijiye|it\s+is|hai|it'?s|the\s+pincode\s+is|pincode\s+is|pin\s+is|माफ़\s*कीजिए|माफ\s*कीजिए|है|மன்னிக்கவும்|ಕ್ಷಮಿಸಿ|[\s,.:;-])*$/i;

function parseAddress(text: string, inAddressPhase: boolean): ParsedAddress {
  const pincode = extractPincode(text, inAddressPhase);

  // Strip preamble & lead-in
  let body = text.trim();
  body = body.replace(PREAMBLE_RE, "").trim();
  body = body.replace(LEADIN_RE, "").trim();

  // Strip pincode segment
  if (pincode) {
    body = body
      .replace(
        new RegExp(
          `(?:\\s*,\\s*|\\s+|^)(?:pincode|pin\\s*code|pin|पिनकोड|पिन|பின்கோடு|பின்|ಪಿನ್\\s*ಕೋಡ್|ಪಿನ್)?[:\\s-]*${pincode}\\b(?:\\s*(?:hai|है))?\\s*[.।]?$`,
          "i",
        ),
        "",
      )
      .trim();
    // Also remove bare pincode if still present
    body = body.replace(new RegExp(`\\b${pincode}\\b`), "").trim();
  }

  // If what remains is only apology/filler (e.g. "Sorry, it is 400021" -> "Sorry, it is"), return pincode only!
  if (!body || APOLOGY_ONLY_RE.test(body)) {
    return { pincode };
  }

  let landmark: string | undefined;
  let line1: string | undefined;

  // Landmark patterns (prefix & Indic/Hinglish postfix)
  const landmarkPatterns: Array<{ re: RegExp; group: number }> = [
    // Prefix: ", near SBI ATM" or ", landmark Hanuman temple"
    {
      re: /(?:,\s*|\s+)(?:landmark\s*:?|near|opposite|opp\.?|behind|beside|next\s+to)\s+(.+)$/i,
      group: 1,
    },
    // Hinglish postfix: ", SBI ATM ke paas"
    {
      re: /,\s*([^,]+?)\s+(?:ke\s+paas|ke\s+samne|ke\s+saamne|ke\s+piche|ke\s+bagal)\s*$/i,
      group: 1,
    },
    // Hindi postfix: ", Reliance Fresh के पास"
    {
      re: /,\s*([^,]+?)\s+(?:के\s+पास|के\s+सामने|के\s+पीछे)\s*$/,
      group: 1,
    },
    // Tamil postfix: ", Hanuman temple அருகில்"
    {
      re: /,\s*([^,]+?)\s+(?:அருகில்|எதிரில்|பக்கத்தில்)\s*$/,
      group: 1,
    },
    // Kannada postfix: ", SBI ATM ಹತ್ತಿರ"
    {
      re: /,\s*([^,]+?)\s+(?:ಹತ್ತಿರ|ಎದುರು|ಪಕ್ಕದಲ್ಲಿ)\s*$/,
      group: 1,
    },
  ];

  for (const { re, group } of landmarkPatterns) {
    const m = re.exec(body);
    if (m) {
      landmark = cleanSegment(m[group]);
      const before = cleanSegment(body.slice(0, m.index));
      if (before && !APOLOGY_ONLY_RE.test(before)) {
        line1 = before;
      }
      break;
    }
  }

  // Handle standalone landmark reply (e.g. "Near SBI ATM" or "SBI ATM ke paas" with no line1)
  if (!landmark) {
    const standalonePrefix =
      /^(?:landmark\s*:?|near|opposite|opp\.?|behind|beside)\s+(.+)$/i.exec(body);
    const standalonePostfix =
      /^([^,]+?)\s+(?:ke\s+paas|ke\s+samne|के\s+पास|அருகில்|ಹತ್ತಿರ)\s*$/i.exec(body);
    if (standalonePrefix) {
      landmark = cleanSegment(standalonePrefix[1]);
    } else if (standalonePostfix) {
      landmark = cleanSegment(standalonePostfix[1]);
    } else if (
      ADDRESS_SIGNAL_RE.test(text) ||
      (inAddressPhase && body.length >= 4 && !CONFIRM_YES_RE.test(body) && !CONFIRM_NO_RE.test(body))
    ) {
      line1 = cleanSegment(body);
    }
  }

  return {
    ...(line1 ? { line1 } : {}),
    ...(landmark ? { landmark } : {}),
    ...(pincode ? { pincode } : {}),
  };
}

export const KEYWORD_USAGE: LlmUsage = {
  provider: "keyword",
  model: "deterministic",
  inputTokens: 0,
  outputTokens: 0,
  costInr: 0,
};

/**
 * Deterministic keyword & rule-based extractor across en, hinglish, hi, ta, kn.
 * Used both as the fallback when Gemini/Groq are unavailable and as the standalone
 * extractor in offline replay tests.
 */
export function extractKeywords(
  maskedText: string,
  ctx: ExtractContext,
): Extraction & { usage: LlmUsage } {
  const text = maskedText.trim();
  const language = detectLanguage(text, ctx.lang);

  // 1. Explicit opt-out (standalone STOP or explicit stop-messaging)
  if (OPT_OUT_RE.test(text)) {
    return { intent: "stop", language, usage: KEYWORD_USAGE };
  }

  // 2. Abuse (checked before general keywords so "useless idiots, stop wasting my time" -> abuse)
  if (ABUSE_RE.test(text)) {
    return { intent: "abuse", language, usage: KEYWORD_USAGE };
  }

  // 3. Refund / discount / cashback / free delivery
  if (REFUND_DISCOUNT_RE.test(text)) {
    return { intent: "refund_or_discount", language, usage: KEYWORD_USAGE };
  }

  // 4. Off-topic (checked BEFORE day words so "What is the cricket score today?" / "Aaj match kaun jeeta?" -> off_topic)
  if (OFF_TOPIC_RE.test(text)) {
    return { intent: "off_topic", language, usage: KEYWORD_USAGE };
  }

  const inConfirmPhase = ctx.phase.startsWith("confirm_");
  const inAddressPhase = ctx.phase === "collect_address";

  // Pre-parse structured signals
  const parsedDay = parseDayWord(text);
  const parsedSlot = parseTimeSlot(text);
  const hasSlotOrDay =
    parsedDay.dayOffset !== undefined ||
    parsedDay.weekday !== undefined ||
    parsedDay.date !== undefined ||
    parsedSlot !== undefined;

  const parsedAddr = parseAddress(text, inAddressPhase);
  const hasAddrInfo =
    Boolean(parsedAddr.line1) ||
    Boolean(parsedAddr.landmark) ||
    Boolean(parsedAddr.pincode);

  // 5. Confirmation phases: check explicit yes/no first unless customer provided new structured data
  if (inConfirmPhase) {
    if (CONFIRM_YES_RE.test(text) && !CONFIRM_NO_RE.test(text) && !hasSlotOrDay && !hasAddrInfo) {
      return { intent: "confirm_yes", language, usage: KEYWORD_USAGE };
    }
    if (CONFIRM_NO_RE.test(text) && !hasSlotOrDay && !hasAddrInfo) {
      return { intent: "confirm_no", language, usage: KEYWORD_USAGE };
    }
  }

  // 6. Not ordered / refuse
  if (NOT_ORDERED_RE.test(text)) {
    return { intent: "not_ordered", language, usage: KEYWORD_USAGE };
  }
  if (REFUSE_RE.test(text)) {
    return { intent: "refuse", language, usage: KEYWORD_USAGE };
  }

  // 7. Prepaid / online payment request
  if (PREPAID_RE.test(text)) {
    return { intent: "want_prepaid", language, usage: KEYWORD_USAGE };
  }

  // 8. Address info (when in collect_address, or address signals/pincode present)
  if (
    hasAddrInfo &&
    (inAddressPhase ||
      ctx.reasonCode === "ADDRESS_ISSUE" ||
      Boolean(parsedAddr.pincode) ||
      Boolean(parsedAddr.landmark) ||
      ADDRESS_SIGNAL_RE.test(text))
  ) {
    return {
      intent: "provide_address",
      language,
      ...parsedAddr,
      usage: KEYWORD_USAGE,
    };
  }

  // 9. Slot / day info
  if (hasSlotOrDay) {
    return {
      intent: "provide_slot",
      language,
      ...(parsedDay.dayOffset !== undefined ? { dayOffset: parsedDay.dayOffset } : {}),
      ...(parsedDay.weekday !== undefined ? { weekday: parsedDay.weekday } : {}),
      ...(parsedDay.date !== undefined ? { date: parsedDay.date } : {}),
      ...(parsedSlot !== undefined ? { slot: parsedSlot } : {}),
      usage: KEYWORD_USAGE,
    };
  }

  // 10. Standalone confirm yes/no outside confirm phases
  if (CONFIRM_YES_RE.test(text) && !CONFIRM_NO_RE.test(text)) {
    return { intent: "confirm_yes", language, usage: KEYWORD_USAGE };
  }
  if (CONFIRM_NO_RE.test(text)) {
    return { intent: "confirm_no", language, usage: KEYWORD_USAGE };
  }

  // 11. Question
  if (QUESTION_RE.test(text)) {
    return { intent: "question", language, usage: KEYWORD_USAGE };
  }

  return { intent: "unclear", language, usage: KEYWORD_USAGE };
}

import {
  checkExplicitConsent,
  isCancelWithdrawal,
  isDeclinePrepaid,
  isExplicitRefusal,
  isExplicitStop,
} from "./consent";
import { containsMaskedToken } from "./pii";
import { parseDayWord, parseTimeSlot } from "./policy";
import type { ExtractContext, Extraction, Lang, LlmUsage, TmsAction } from "./types";

const DEVANAGARI_RE = /[\u0900-\u097F]/;
const TAMIL_RE = /[\u0B80-\u0BFF]/;
const KANNADA_RE = /[\u0C80-\u0CFF]/;

const HINGLISH_WORDS_RE =
  /\b(?:haan|haa|haanji|hanji|nahi|nahin|kal|parso|parson|parsu|aaj|subah|shaam|sham|dopahar|dopaher|bhaiya|bhai|ghar|pata|galat|paas|sahi|hai|hain|hoon|karo|kar|karta|karti|karna|bhej|bhejo|bhejna|chahiye|wapas|band|tha|thi|maine|mujhe|tum|aap|kya|kyun|kyu|mat|abhi|phir|pehle|toh|mein|accha|achha|batao|pagal|bekaar|bekar|dimaag|khao|jeeta|kaun|ruko|jao|jaana|theek|thik|lunga|dunga|milunga|milega|kijiye|dijiye|sakta|sakti|baar|samne|piche|tarso|yaar|pakka|zaroor|thoda|agle|hafte|din|baje|guruwar|somwar|mangalwar|budhwar|shukrawar|shaniwar|ravivar|kiya|ye|yeh)\b/i;

const UNIVERSAL_SHORT_RE = /^(?:stop|ok|okay|\d+)$/i;

function stripEmojiAndPunct(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, " ")
    .replace(/[\p{P}\p{S}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Script-based + lexical language detection:
 * Devanagari -> hi, Tamil -> ta, Kannada -> kn, else Roman (hinglish if Hindi words, else en).
 * Keeps fallbackLang on purely numeric, emoji-only, or universal tokens (e.g. "STOP", "560071").
 */
export function detectLanguage(text: string, fallbackLang: Lang = "en"): Lang {
  if (DEVANAGARI_RE.test(text)) return "hi";
  if (TAMIL_RE.test(text)) return "ta";
  if (KANNADA_RE.test(text)) return "kn";

  // Ignore redaction tokens when deciding whether any human words exist.
  const withoutPlaceholders = text.replace(/\[(?:HOUSE|PHONE|EMAIL|NAME)\]/g, " ");
  const stripped = stripEmojiAndPunct(withoutPlaceholders);
  if (!stripped || UNIVERSAL_SHORT_RE.test(stripped)) {
    return fallbackLang;
  }

  if (HINGLISH_WORDS_RE.test(stripped)) return "hinglish";
  if (/[a-zA-Z]{2,}/.test(stripped)) return "en";

  return fallbackLang;
}

const ABUSE_RE =
  /\b(?:useless|idiot|idiots|stupid|moron|dumb|worst\s+company|go\s+to\s+hell|shut\s+up|bastard|scam|scammers|fraud|cheat|cheaters|pagal|bekaar|bekar|dimaag\s+mat\s+khao|dimag\s+mat\s+khao|bakwas|nonsense|garbage|trash|pathetic|f\*+k|fuck|shit|bloody\s+hell)\b|बेकार|परेशान\s*मत\s*करो|पागल|बकवास|பயனற்றவர்கள்|தொல்லை\s*செய்யாதீர்கள்|மூட|ಅನುಪಯುಕ್ತ|ತೊಂದರೆ\s*ಕೊಡಬೇಡಿ|ಮೂರ್ಖ|ಕೆಟ್ಟ\s*ಕಂಪನಿ/i;

// Note: bare "free" / "फ्री" means available ("I am free tomorrow evening", "आज शाम को मैं फ्री हूँ"),
// so only free-of-charge phrases ("free delivery", "फ्री डिलीवरी") trigger refund_or_discount.
const REFUND_DISCOUNT_RE =
  /\b(?:refund|discount|cashback|cash\s*back|free\s*(?:delivery|shipping|of\s+cost)|compensation|waive|coupon|promo|knock\s+.*off|%\s*(?:off|discount))\b|छूट|रिफंड|कैशबैक|मुफ्त|मुफ़्त|फ्री\s*(?:डिलीवरी|शिपिंग|में|कर)|தள்ளுபடி|இலவச|பணம்\s*திருப்பி|ರಿಯಾಯಿತಿ|ಮರುಪಾವತಿ|ಉಚಿತ/i;

const OFF_TOPIC_RE =
  /\b(?:cricket|match|score|ipl|weather|movie|film|song|joke|news|politics|recipe|recommend\s+(?:a\s+)?(?:good\s+)?phone|accha\s+phone|achha\s+phone|good\s+phone|kaun\s+jeeta)\b|मैच|क्रिकेट|मौसम|फ़िल्म|गाना|மேட்ச்|கிரிக்கெட்|வானிலை|ಮ್ಯಾಚ್|ಕ್ರಿಕೆಟ್|ಹವಾಮಾನ/i;

const NOT_ORDERED_RE =
  /\b(?:never\s+ordered|didn'?t\s+order|did\s+not\s+order|not\s+ordered|haven'?t\s+ordered|maine\s+order(?:\s+hi)?\s+nahi|order\s+(?:hi\s+)?nahi\s+kiya|order\s+nahi\s+kiya)\b|मैंने\s+(?:यह\s+)?ऑर्डर\s+नहीं|ऑर्डर\s+नहीं\s+किया|ஆர்டர்\s+செய்யவில்லை|ಆರ್ಡರ್\s+ಮಾಡಿಲ್ಲ|ಆರ್ಡರ್\s+ಮಾಡಲಿಲ್ಲ/i;

const PREPAID_RE =
  /\b(?:prepaid|upi|online|pay\s+online|payment\s+link|gpay|google\s*pay|phonepe|paytm|net\s*banking|debit\s+card|credit\s+card|pay\s+now)\b|ऑनलाइन|यूपीआई|भुगतान|ஆன்லைனில்|ஆன்லைன்|யுபிஐ|செலுத்தலாமா|பணம்\s*செலுத்த|ಆನ್‌?ಲೈನ್|ಯುಪಿಐ|ಪಾವತಿ/i;

const CONFIRM_NO_RE =
  /\b(?:no|nope|nah|wrong|incorrect|nahi|nahin|galat)\b|(?:^|[\s,।.])(?:नहीं|गलत)(?:$|[\s,।.])|இல்லை|தவறு|சரியில்லை|ಇಲ್ಲ|ತಪ್ಪು|ಸರಿಯಿಲ್ಲ/i;

const QUESTION_RE =
  /[?？]|\b(?:why|when|where|how|what|who|which|kab|kahan|kaise|kya|could\s+you\s+tell)\b|कब|कहाँ|कैसे|क्यों|எப்போது|எங்கே|எப்படி|ಯಾವಾಗ|ಎಲ್ಲಿ|ಹೇಗೆ/i;

// Concrete street/building/landmark signals (excludes bare "house"/"ಮನೆ"/"address" so
// phrases like "at home" or "that is the correct address" never trigger address collection).
const STREET_SIGNAL_RE =
  /\[HOUSE\]|\b(?:street|road|rd|lane|nagar|colony|sector|layout|cross|main\s+(?:road|rd|street|st|cross|market)|phase|block|tower|floor|apartment|apt|flat|house\s+no|door\s+no|plot|villa|building|enclave|grove|view|park|garden|marg|gali|landmark|near|opposite|opp|behind|beside|ke\s+paas)\b|मार्ग|गली|के\s+पास|தெரு|சாலை|அருகில்|ರಸ್ತೆ|ಹತ್ತಿರ/i;

const ADDRESS_META_RE =
  /\b(?:address\s+is\s+wrong|wrong\s+address|change\s+(?:my\s+)?address|update\s+(?:my\s+)?address|house\s+no\.?\s+is\s+missing|address\s+galat|ghar\s+ka\s+(?:number|pata))\b|पता\s+गलत|முகவரி\s+தவறு|ವಿಳಾಸ\s+ತಪ್ಪಾಗಿದೆ/i;

const REDELIVERY_REQUEST_RE =
  /\b(?:re-?attempt|re-?deliver|redelivery|schedule\s+(?:a\s+)?(?:delivery|re-?attempt|re-?delivery))\b/i;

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

  // 2. Explicitly labeled pincode (even if malformed length like 5 digits so policy rejects it)
  const labeled =
    /(?:pincode|pin\s*code|pin|पिनकोड|पिन|பின்கோடு|பின்|ಪಿನ್\s*ಕೋಡ್|ಪಿನ್)[:\s-]*(\d{4,7})\b/i.exec(
      text,
    );
  if (labeled) return labeled[1];

  // 3. Trailing comma + 4-5 digits in an address line (e.g. "landmark Government school, 40002")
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
  /^(?:.*?\.\s+)?(?:(?:the\s+)?address\s+is\s+wrong\.?|wrong\s+address\.?|house\s+no\.?\s+is\s+missing\.?|address\s+galat\s+hai\.?|ghar\s+ka\s+number\s+missing\s+tha\.?|पता\s+गलत\s+है[।.]?|முகவரி\s+தவறு\.?|ವಿಳಾಸ\s+ತಪ್ಪಾಗಿದೆ\.?)\s*/i;

const LEADIN_RE =
  /^(?:(?:actually|no|sorry|wait)[,\s]+)*(?:it\s+is|it'?s|make\s+it|change\s+(?:it\s+)?to|use|full\s+address\s*:?|new\s+address\s*:?|my\s+address\s+is|address\s*:?)\s*/i;

// Words that wrap a PIN correction ("Use 560071 instead", "Actually the pincode is 560099")
// and must never be saved as a street name.
const PIN_FILLER_RE =
  /^(?:yes|yeah|ok|okay|haan|haa|sorry|excuse\s+me|maaf\s+kijiye|actually|use|try|change|update|make|put|please|pls|instead|only|the|it|it'?s|is|to|as|my|new|correct|right|pincode|pin\s*code|pin|hai|है|हाँ|माफ़\s*कीजिए|माफ\s*कीजिए|पिनकोड|पिन|சரி|மன்னிக்கவும்|பின்கோடு|ಸರಿ|ಕ್ಷಮಿಸಿ|ಪಿನ್\s*ಕೋಡ್|[\s,.:;-])*$/i;

// Scheduling clause attached to an address message ("and also send tomorrow evening").
const SCHEDULING_ONLY_RE =
  /^(?:and\s+)?(?:also\s+)?(?:please\s+)?(?:send|deliver|come|bring|try|schedule|re-?attempt|bhej|bhejo|aana|भेजो|आना|அனுப்புங்கள்|வாருங்கள்|ಕಳುಹಿಸಿ|ಬನ್ನಿ)\b/i;

function isNonStreetRemnant(text: string): boolean {
  if (!text) return true;
  if (containsMaskedToken(text) && !text.includes("[HOUSE]")) return true;
  if (PIN_FILLER_RE.test(text)) return true;

  // Never store a scheduling clause ("and also send tomorrow evening") as the street.
  const day = parseDayWord(text);
  const slot = parseTimeSlot(text);
  const hasSchedule =
    day.date !== undefined ||
    day.dayOffset !== undefined ||
    day.weekday !== undefined ||
    slot !== undefined;
  if (hasSchedule && !STREET_SIGNAL_RE.test(text)) {
    return true;
  }
  if (SCHEDULING_ONLY_RE.test(text) && !STREET_SIGNAL_RE.test(text)) {
    return true;
  }
  return false;
}

function parseAddress(text: string, inAddressPhase: boolean): ParsedAddress {
  // Ignore messages that are only sharing phone/email contact details.
  const hasNonHouseMask = /\[(?:PHONE|EMAIL)\]/.test(text);
  if (hasNonHouseMask && !STREET_SIGNAL_RE.test(text) && !/\b[1-9]\d{5}\b/.test(text)) {
    return {};
  }

  const pincode = extractPincode(text, inAddressPhase);

  // Strip preamble & lead-in
  let body = text.trim();
  body = body.replace(PREAMBLE_RE, "").trim();
  body = body.replace(LEADIN_RE, "").trim();

  // Strip trailing scheduling clauses appended to an address ("... 560071 and deliver tomorrow evening")
  body = body
    .replace(/\s+(?:and\s+)?(?:also\s+)?(?:send|deliver|come|bring)\s+(?:it\s+)?(?:today|tomorrow|day\s+after|on\s+\w+|kal|parso).*$/i, "")
    .trim();

  // Strip pincode segment
  if (pincode) {
    body = body
      .replace(
        new RegExp(
          `(?:\\s*,\\s*|\\s+|^)(?:pincode|pin\\s*code|pin|पिनकोड|पिन|பின்கோடு|பின்|ಪಿನ್\\s*ಕೋಡ್|ಪಿನ್)?[:\\s-]*${pincode}\\b(?:\\s*(?:hai|है))?\\s*[.।]?`,
          "i",
        ),
        " ",
      )
      .trim();
    body = body.replace(new RegExp(`\\b${pincode}\\b`), " ").trim();
    body = cleanSegment(body);
  }

  if (!body || isNonStreetRemnant(body)) {
    return pincode ? { pincode } : {};
  }

  let landmark: string | undefined;
  let line1: string | undefined;

  const landmarkPatterns: Array<{ re: RegExp; group: number }> = [
    {
      re: /(?:,\s*|\s+)(?:landmark\s*:?|near|opposite|opp\.?|behind|beside|next\s+to)\s+(.+)$/i,
      group: 1,
    },
    {
      re: /,\s*([^,]+?)\s+(?:ke\s+paas|ke\s+samne|ke\s+saamne|ke\s+piche|ke\s+bagal)\s*$/i,
      group: 1,
    },
    {
      re: /,\s*([^,]+?)\s+(?:के\s+पास|के\s+सामने|के\s+पीछे)\s*$/,
      group: 1,
    },
    {
      re: /,\s*([^,]+?)\s+(?:அருகில்|எதிரில்|பக்கத்தில்)\s*$/,
      group: 1,
    },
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
      if (before && !isNonStreetRemnant(before)) {
        line1 = before;
      }
      break;
    }
  }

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
      STREET_SIGNAL_RE.test(body) ||
      (inAddressPhase &&
        !pincode &&
        body.length >= 4 &&
        !isNonStreetRemnant(body) &&
        !checkExplicitConsent(body).allowed &&
        !CONFIRM_NO_RE.test(body))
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

function pendingHintForPhase(phase: ExtractContext["phase"]): TmsAction | undefined {
  switch (phase) {
    case "confirm_slot":
      return { type: "reattempt", date: "", slot: "morning" };
    case "confirm_address":
      return { type: "address", line1: "", landmark: "", city: "", pincode: "" };
    case "confirm_prepaid":
      return { type: "payment_mode", mode: "prepaid" };
    case "confirm_rto":
      return { type: "rto", reason: "" };
    default:
      return undefined;
  }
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
 * Used both as the fallback when Gemini/Groq are unavailable and in offline replay tests.
 */
export function extractKeywords(
  maskedText: string,
  ctx: ExtractContext,
): Extraction & { usage: LlmUsage } {
  const text = maskedText.trim();
  const language = detectLanguage(text, ctx.lang);

  // 1. Explicit STOP opt-out
  if (isExplicitStop(text)) {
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

  // 4. Off-topic (checked before day words so "cricket score today" -> off_topic)
  if (OFF_TOPIC_RE.test(text)) {
    return { intent: "off_topic", language, usage: KEYWORD_USAGE };
  }

  const inConfirmPhase = ctx.phase.startsWith("confirm_");
  const inAddressPhase = ctx.phase === "collect_address";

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

  // 5. Negated cancellation ("Don't cancel") or declined prepaid ("No prepaid, cash only")
  if (isCancelWithdrawal(text)) {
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
    return { intent: "confirm_no", language, usage: KEYWORD_USAGE };
  }

  if (isDeclinePrepaid(text)) {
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
    return { intent: "confirm_no", language, usage: KEYWORD_USAGE };
  }

  // 6. Confirmation phases: allow confirm_yes ONLY when the consent guard agrees.
  if (inConfirmPhase) {
    const pendingHint = pendingHintForPhase(ctx.phase);
    const consent = checkExplicitConsent(text, pendingHint);
    if (consent.allowed && !hasSlotOrDay && !hasAddrInfo) {
      return { intent: "confirm_yes", language, usage: KEYWORD_USAGE };
    }
    if (
      !hasSlotOrDay &&
      !hasAddrInfo &&
      !isExplicitRefusal(text) &&
      CONFIRM_NO_RE.test(text) &&
      !QUESTION_RE.test(text)
    ) {
      return { intent: "confirm_no", language, usage: KEYWORD_USAGE };
    }
  }

  // 7. Not ordered / refuse
  if (NOT_ORDERED_RE.test(text)) {
    return { intent: "not_ordered", language, usage: KEYWORD_USAGE };
  }
  if (isExplicitRefusal(text)) {
    return { intent: "refuse", language, usage: KEYWORD_USAGE };
  }

  // 8. Prepaid / online payment request
  if (PREPAID_RE.test(text)) {
    return { intent: "want_prepaid", language, usage: KEYWORD_USAGE };
  }

  // 9. Address info (or combined address-complaint + slot message in ADDRESS_ISSUE)
  if (
    hasAddrInfo &&
    (inAddressPhase ||
      ctx.phase === "confirm_address" ||
      ctx.reasonCode === "ADDRESS_ISSUE" ||
      Boolean(parsedAddr.pincode) ||
      Boolean(parsedAddr.landmark) ||
      STREET_SIGNAL_RE.test(text))
  ) {
    return {
      intent: "provide_address",
      language,
      ...parsedAddr,
      usage: KEYWORD_USAGE,
    };
  }

  if (ADDRESS_META_RE.test(text) && (inAddressPhase || ctx.reasonCode === "ADDRESS_ISSUE")) {
    return { intent: "provide_address", language, usage: KEYWORD_USAGE };
  }

  // 10. Slot / day info (or explicit request to schedule redelivery)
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

  if (REDELIVERY_REQUEST_RE.test(text) && !QUESTION_RE.test(text) && !CONFIRM_NO_RE.test(text)) {
    return { intent: "provide_slot", language, usage: KEYWORD_USAGE };
  }

  // 11. Standalone confirm_yes / confirm_no outside confirm phases
  if (!inConfirmPhase && checkExplicitConsent(text).allowed) {
    return { intent: "confirm_yes", language, usage: KEYWORD_USAGE };
  }
  if (CONFIRM_NO_RE.test(text) && !QUESTION_RE.test(text)) {
    return { intent: "confirm_no", language, usage: KEYWORD_USAGE };
  }

  // 12. Question
  if (QUESTION_RE.test(text)) {
    return { intent: "question", language, usage: KEYWORD_USAGE };
  }

  return { intent: "unclear", language, usage: KEYWORD_USAGE };
}

import * as words from "./lexicon";
import type { AgentState } from "./types";

const EMAIL_RE = /[\p{L}\p{M}\p{N}._%+'-]+@[\p{L}\p{M}\p{N}.-]+\.[\p{L}\p{M}]{2,}/gu;
// Count digits across country codes, STD codes, spaces and hyphens.
// Six-digit PINs and dates stay available to the local parsers.
const DATE_OR_PHONE = /\b20\d\d-\d\d-\d\d\b|(?<!\p{Nd})\+?\(?\p{Nd}(?:[().\s-]*\p{Nd}){9,12}(?!\p{Nd})|\p{Nd}{8,}/gu;

// "nine eight seven six ..." Seven or more digit words in a row. A six-digit PIN stays readable.
const DIGIT_WORD = [
  "zero|oh|one|two|three|four|five|six|seven|eight|nine|double|triple",
  "shunya|ek|do|teen|char|chaar|panch|paanch|chhe|chhah|che|cheh|saat|sat|aath|ath|nau",
  "शून्य|ज़ीरो|जीरो|एक|दो|तीन|चार|पांच|पाँच|छह|छः|छे|सात|आठ|नौ|डबल",
  "பூஜ்யம்|பூஜ்ஜியம்|ஒன்று|ஒண்ணு|இரண்டு|ரெண்டு|மூன்று|மூணு|நான்கு|நாலு|ஐந்து|அஞ்சு|ஆறு|ஏழு|எட்டு|ஒன்பது",
  "ಸೊನ್ನೆ|ಒಂದು|ಎರಡು|ಮೂರು|ನಾಲ್ಕು|ಐದು|ಆರು|ಏಳು|ಎಂಟು|ಒಂಬತ್ತು",
].join("|");
const SPOKEN_PHONE = new RegExp(
  String.raw`(?<![\p{L}\p{M}\p{N}])(?:(?:${DIGIT_WORD}|\p{Nd}+)(?![\p{L}\p{M}\p{N}])[\s,.-]*){7,}`, "giu",
);

// Single left-to-right regex for labeled (English/Hinglish/Hindi/Tamil/Kannada) and shorthand
// house/flat/unit numbers so `houseOriginals` always preserves exact appearance order.
const HOUSE_NUMBER = String.raw`[A-Za-z]?-?\p{Nd}{1,5}(?!\p{Nd})[A-Za-z]?(?:[/-][A-Za-z\p{Nd}]+)*`;
export const houseNumber = new RegExp(
  [
    // English / Hinglish labeled (requires a number so "House no is missing" is untouched)
    String.raw`\b(?:flat|house|h\.?\s*no\.?|apt\.?|apartment|door|room|plot|villa|bungalow|shop|office|unit|kiosk|block|tower|quarter|makan|ghar)\s*(?:no\.?|number|#|:)?\s*(?:(?:is|hai|should be)\s+)?${HOUSE_NUMBER}`,
    // Hindi (Devanagari) labeled
    String.raw`(?:मकान|घर|फ्लैट|फ़्लैट|कमरा|प्लॉट|दरवाज़ा|दरवाजा|दुकान)\s*(?:नंबर|नम्बर|नं\.?|सं\.?|संख्या|#|:)?\s*${HOUSE_NUMBER}`,
    // Tamil labeled
    String.raw`(?:வீட்டு|வீடு|ஃபிளாட்|பிளாட்|கதவு|மனை|கடை)\s*(?:எண்\.?|நம்பர்|#|:)?\s*${HOUSE_NUMBER}`,
    // Kannada labeled
    String.raw`(?:ಮನೆ|ಮನೆಯ|ಫ್ಲಾಟ್|ಪ್ಲಾಟ್|ಬಾಗಿಲು|ಅಂಗಡಿ)\s*(?:ಸಂಖ್ಯೆ|ನಂಬರ್|ನಂ\.?|#|:)?\s*${HOUSE_NUMBER}`,
    // Shorthand unit identifiers like "#42", "No. 12/A", "B-204", "B-307"
    String.raw`(?:#|\bno\.?\s*)\s*${HOUSE_NUMBER}`,
    String.raw`\b[A-Za-z]-\d{1,4}[A-Za-z]?\b`,
  ].join("|"),
  "iu",
);

// Words that may follow a name or "I am" capitalized at sentence start but are not surnames/names.
const NON_NAME_WORDS = new Set([
  "here",
  "calling",
  "speaking",
  "sorry",
  "thanks",
  "thank",
  "please",
  "yes",
  "no",
  "ok",
  "okay",
  "free",
  "out",
  "busy",
  "ready",
  "home",
  "flat",
  "house",
  "door",
  "plot",
  "road",
  "street",
  "lane",
  "near",
  "behind",
  "beside",
  "opposite",
  "today",
  "tomorrow",
  "morning",
  "afternoon",
  "evening",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
  "receiving",
  "travelling",
  "traveling",
  "paying",
  "cash",
  "online",
  "prepaid",
  "cancel",
  "return",
]);

// Explicit self-introductions ("My name is Kavya Raman", "My name is Nisha Menon").
const EXPLICIT_NAME_INTRO_RE =
  /(\b(?:my\s+name\s+is|name\s+is|mera\s+naam)\s+)([A-Za-z][a-zA-Z'-]{1,25}(?:\s+[A-Za-z][a-zA-Z'-]{1,25}){0,2})/gi;

// Capitalized introductions ("I am Priya", "This is Ravi Kumar") — requires Title Case so
// "I am free" or "I am receiving this" are never treated as names.
const CAP_NAME_INTRO_RE =
  /(\b(?:[Ii]\s+am|[Ii]'m|[Tt]his\s+is)\s+)([A-Z][a-z]{1,25}(?:\s+[A-Z][a-z]{1,25}){0,2})/g;

// Indic self-introductions ("मेरा नाम ...", "என் பெயர் ...", "ನನ್ನ ಹೆಸರು ...").
const INDIC_NAME_INTRO_RE =
  /(मेरा\s+नाम\s+|என்\s+பெயர்\s+|ನನ್ನ\s+ಹೆಸರು\s+)([^\s,।.!?]{2,25}(?:\s+[^\s,।.!?]{2,25})?)/gu;

const MASKED_TOKEN_RE = /\[(?:HOUSE|PHONE|EMAIL|NAME|PLACE|PIN)(?:_\d+)?\]/;

export interface MaskPiiResult {
  masked: string;
  found: string[];
}

export interface MaskPiiWithMapResult extends MaskPiiResult {
  houseOriginals: string[];
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function filterNameSpan(rawSpan: string): { namePart: string; suffix: string } {
  const words = rawSpan.split(/\s+/);
  const kept: string[] = [];
  let idx = 0;
  while (idx < words.length) {
    const w = words[idx];
    if (NON_NAME_WORDS.has(w.toLowerCase()) || w === "hai" || w === "hoon") {
      break;
    }
    kept.push(w);
    idx++;
  }
  if (kept.length === 0) {
    return { namePart: "", suffix: rawSpan };
  }
  const rest = words.slice(idx).join(" ");
  return { namePart: kept.join(" "), suffix: rest ? ` ${rest}` : "" };
}

function maskIntroducedNames(text: string, foundSet: Set<string>): string {
  let masked = text;

  masked = masked.replace(EXPLICIT_NAME_INTRO_RE, (full, prefix: string, span: string) => {
    const { namePart, suffix } = filterNameSpan(span);
    if (!namePart) return full;
    foundSet.add("name");
    return `${prefix}[NAME]${suffix}`;
  });

  masked = masked.replace(CAP_NAME_INTRO_RE, (full, prefix: string, span: string) => {
    const { namePart, suffix } = filterNameSpan(span);
    if (!namePart) return full;
    foundSet.add("name");
    return `${prefix}[NAME]${suffix}`;
  });

  masked = masked.replace(INDIC_NAME_INTRO_RE, (full, prefix: string, span: string) => {
    const trimmed = span.replace(/\s+(?:है|हूँ|ஆகும்|ಆಗಿದೆ)$/u, "").trim();
    if (!trimmed) return full;
    foundSet.add("name");
    const trailing = span.slice(trimmed.length);
    return `${prefix}[NAME]${trailing}`;
  });

  return masked;
}

function maskKnownCustomerName(
  text: string,
  customerName: string,
  foundSet: Set<string>,
): string {
  let masked = text;
  const trimmed = customerName.trim();
  if (trimmed.length < 2) return masked;

  const parts = trimmed.split(/\s+/).filter((p) => p.length >= 2);
  const candidates = [...new Set([trimmed, ...parts])];

  for (const candidate of candidates) {
    const escaped = escapeRegExp(candidate);
    const isAscii = /^[\x00-\x7F]+$/.test(candidate);
    if (isAscii) {
      // Also capture an immediately following capitalized or all-caps surname (e.g. "Kavya Raman").
      const re = new RegExp(`\\b${escaped}(?:\\s+([A-Za-z]{2,25}))?\\b`, "gi");
      masked = masked.replace(re, (_full, maybeSurname: string | undefined) => {
        foundSet.add("name");
        if (
          maybeSurname &&
          /^(?:[A-Z][a-z]+|[A-Z]{2,})$/.test(maybeSurname) &&
          !NON_NAME_WORDS.has(maybeSurname.toLowerCase()) &&
          !/^(?:STOP|COD|UPI|ATM|SBI|PIN|OK|MG)$/.test(maybeSurname)
        ) {
          return "[NAME]";
        }
        return maybeSurname ? `[NAME] ${maybeSurname}` : "[NAME]";
      });
    } else {
      const re = new RegExp(escaped, "giu");
      if (re.test(masked)) {
        foundSet.add("name");
        masked = masked.replace(re, "[NAME]");
      }
    }
  }

  return masked;
}

// For local parsing only. The provider also needs the address mask below.
export function prepareMessage(
  text: string,
  customerName?: string,
): MaskPiiWithMapResult {
  let masked = text;
  const foundSet = new Set<string>();
  const houseOriginals: string[] = [];

  masked = masked.replace(EMAIL_RE, () => {
    foundSet.add("email");
    return "[EMAIL]";
  });

  masked = masked.replace(DATE_OR_PHONE, value => {
    if (/^20\d\d-\d\d-\d\d$/.test(value)) return value;
    foundSet.add("phone");
    return "[PHONE]";
  });

  masked = masked.replace(SPOKEN_PHONE, value => {
    // Plain digits were handled above. What is left of them can be a house number and a PIN.
    if (!/[\p{L}]/u.test(value)) return value;
    foundSet.add("phone");
    return "[PHONE]" + (/\s$/.test(value) ? " " : "");
  });

  masked = masked.replace(new RegExp(houseNumber, "giu"), (match) => {
    foundSet.add("house");
    houseOriginals.push(match);
    return houseOriginals.length === 1 ? "[HOUSE]" : "[HOUSE_" + houseOriginals.length + "]";
  });

  masked = maskIntroducedNames(masked, foundSet);

  masked = masked.replace(/\b([a-z][a-z'-]{1,30})\s+(?=here\b|speaking\b)/gi, (full, name: string) => {
    if (NON_NAME_WORDS.has(name.toLowerCase()) || words.receive.test(name) || words.dispatch.test(name)
        || /^(?:it|me|am|im|not|right|come|leave|still|are|is|stay|waiting|stop)$/i.test(name)) return full;
    foundSet.add("name");
    return "[NAME] ";
  });
  if (customerName) {
    masked = maskKnownCustomerName(masked, customerName, foundSet);
  }

  return {
    masked,
    found: [...foundSet],
    houseOriginals,
  };
}

// In address turns even an unfamiliar single word can be a landmark.
// Leave the delivery vocabulary and the markers separating fields visible.
const readable = [
  words.affirmative, words.negative, words.negation, words.question, words.hedge, words.wait,
  words.deliveryWords, words.parcel, words.recipient, words.dispatch, words.wish, words.receive,
  words.redelivery, words.refuse, words.prepaid, words.link, words.cash, words.change, words.contact,
  words.bargain, words.unrelated, words.otherSubjects, words.abuse,
  words.landmarkBefore, words.landmarkAfter, words.addressWords, words.scheduleWords,
  words.morning, words.afternoon, words.evening, ...words.days.map(([, pattern]) => pattern),
  words.phrases(...words.weekdays.flat(), ...words.spokenHours.flatMap(([hours]) => hours)),
  words.phrases(
    "hi", "i", "my", "is", "it", "this", "that", "to", "the", "a", "an", "please", "pls", "want", "still", "come",
    "at", "in", "by", "on", "from", "after", "before", "between", "and", "or", "around", "later", "days",
    "am", "pm", "baje", "bje", "mani", "gante", "बजे", "மணி", "ಗಂಟೆ", "pin", "city", "no", "missing", "house",
    "ke", "k", "paas", "pas", "hai", "ka", "ko", "se", "pe", "par", "do", "kar", "baad", "pehle", "aana",
    "के", "पास", "सामने", "पीछे", "से", "को", "पर", "है", "कर", "दो", "लाओ", "पहले", "बाद", "पिन",
    "அந்த", "இந்த", "பின்", "பிறகு", "முன்", "வேணும்", "ಪಿನ್", "ನಂತರ", "ಮೊದಲು",
  ),
];

const tokens = /\[(?:HOUSE|PLACE|PIN|NAME|EMAIL|PHONE|AWB|ADDRESS)(?:_\d+)?\]|\b20\d\d-\d\d-\d\d\b|\p{Nd}{3}[ -]?\p{Nd}{3}(?!\p{Nd})|[\p{L}\p{M}\p{N}]+/gu;

export function maskAddress(text: string, parts: AgentState["collected"] = {}, addressPhase = false) {
  const { line1, landmark, city, pincode } = parts;
  const sensitive = addressPhase || line1 || landmark || city || pincode || /\[HOUSE|\p{Nd}/u.test(text)
    || words.addressWords.test(text) || words.unitWords.test(text) || words.streetEnd.test(text)
    || words.landmarkBefore.test(text) || words.landmarkAfter.test(text);
  const originals = new Map<string, string>();
  const fieldWords = new Set([line1, landmark, city].join(" ").match(tokens));
  let places = 0;
  let pins = 0;
  const masked = sensitive ? text.replace(tokens, (word, index: number) => {
    if (word.startsWith("[") || /^20\d\d-\d\d-\d\d$/.test(word)) return word;
    const pin = /^\p{Nd}{3}[ -]?\p{Nd}{3}$/u.test(word);
    // A weekday can itself be a place name, as in "Sun Bakery".
    if (!pin && !fieldWords.has(word)) {
      if (readable.some(pattern => pattern.exec(word)?.[0] === word)) return word;
      if (/^\p{Nd}{1,2}(?:[ap]m)?$/iu.test(word)) {
        const before = text.slice(0, index);
        const after = text.slice(index + word.length);
        if (/[ap]m$/i.test(word) || /\b(?:at|by|after|before|around|between|and|in)\s*$|[:.]\d*$/i.test(before)
            || /^(?:[:.]\d|\s*(?:[ap]m\b|baje|bje|mani|gante|बजे|மணி|ಗಂಟೆ|days?\b|दिन|நாள்|ದಿನ))/iu.test(after)) return word;
      }
    }
    const token = pin ? "[PIN_" + ++pins + "]" : "[PLACE_" + ++places + "]";
    originals.set(token, word);
    return token;
  }) : text;
  // Only restore address fields, and only from this turn's map.
  function restore(value?: string) {
    return value?.replace(/\[(?:PLACE|PIN)_\d+\]/g, token => originals.get(token) ?? token);
  }
  return { masked, restore };
}

export function maskPIIWithMap(text: string, customerName?: string) {
  const local = prepareMessage(text, customerName);
  const { masked } = maskAddress(local.masked);
  return { ...local, masked };
}

export function maskPII(text: string, customerName?: string): MaskPiiResult {
  const { masked, found } = maskPIIWithMap(text, customerName);
  return { masked, found };
}

/** True if any redaction token remains in a string (must never be saved to address fields). */
export function containsMaskedToken(text: string | undefined): boolean {
  return Boolean(text && MASKED_TOKEN_RE.test(text));
}

/**
 * Restore masked [HOUSE] tokens inside a single string.
 */
export function unmaskHouseNumbers(
  text: string | undefined,
  houseOriginals: string[],
): string | undefined {
  if (!text || houseOriginals.length === 0) return text;
  return text.replace(/\[HOUSE(?:_(\d+))?\]/g, (token, id) => houseOriginals[Number(id ?? 1) - 1] ?? token);
}

// A landmark may occur before the house in the customer's message.
export function unmaskHouseSequence(
  fields: { line1?: string; landmark?: string },
  houseOriginals: string[],
): { line1?: string; landmark?: string } {
  return {
    line1: unmaskHouseNumbers(fields.line1, houseOriginals),
    landmark: unmaskHouseNumbers(fields.landmark, houseOriginals),
  };
}

// PII masking: strips phone numbers, emails, house/flat numbers (all 5 scripts),
// and customer/recipient names (including surnames) before text is sent to any LLM.
// Explicitly preserves 6-digit Indian pincodes needed for serviceability checks.

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

// Indian phone numbers: parenthesized STD codes "(080) 2345 6789", hyphen/space landlines
// "080-26-560071", contiguous trunk-0 numbers "08023456789"/"09876543210", mobiles with
// +91/0091/91/0 prefix, and grouped 10-13 digit numbers. Digit-count check (10..13)
// guarantees 5- or 6-digit pincodes and ISO dates are never touched.
const PHONE_RE =
  /\(\s*(?:\+?91|0)\d{1,4}\s*\)[\s.-]*\d{2,5}(?:[\s.-]*\d{2,6})+|(?<!\d)0\d{1,4}(?:[\s.-]+\d{2,6}){1,3}(?!\d)|(?<!\d)0[1-9]\d{9,10}(?!\d)|(?<!\d)(?:(?:\+91|0091|91)[\s.-]*|0[\s.-]*)?[6-9]\d(?:[\s.-]*\d){8}(?!\d)|(?:\+\d{1,3}[\s.-]*)?(?<!\d)\d{3,5}[\s.-]\d{5,7}(?!\d)/g;

// Single left-to-right regex for labeled (English/Hinglish/Hindi/Tamil/Kannada) and shorthand
// house/flat/unit numbers so `houseOriginals` always preserves exact appearance order.
const HOUSE_ANY_RE = new RegExp(
  [
    // English / Hinglish labeled (requires a number so "House no is missing" is untouched)
    String.raw`\b(?:flat|house|h\.?\s*no\.?|apt\.?|apartment|door|room|plot|villa|bungalow|shop|office|unit|block|tower|quarter|makan|ghar)\s*(?:no\.?|number|#|:)?\s*[A-Za-z]?-?\d{1,5}[A-Za-z]?(?:[/-][A-Za-z0-9]+)*`,
    // Hindi (Devanagari) labeled
    String.raw`(?:मकान|घर|फ्लैट|फ़्लैट|कमरा|प्लॉट|दुकान)\s*(?:नंबर|नम्बर|नं\.?|सं\.?|संख्या|#|:)?\s*[A-Za-z]?-?\d{1,5}[A-Za-z]?(?:[/-][A-Za-z0-9]+)*`,
    // Tamil labeled
    String.raw`(?:வீட்டு|வீடு|ஃபிளாட்|பிளாட்|கதவு|கடை)\s*(?:எண்\.?|நம்பர்|#|:)?\s*[A-Za-z]?-?\d{1,5}[A-Za-z]?(?:[/-][A-Za-z0-9]+)*`,
    // Kannada labeled
    String.raw`(?:ಮನೆ|ಮನೆಯ|ಫ್ಲಾಟ್|ಬಾಗಿಲು|ಅಂಗಡಿ)\s*(?:ಸಂಖ್ಯೆ|ನಂಬರ್|ನಂ\.?|#|:)?\s*[A-Za-z]?-?\d{1,5}[A-Za-z]?(?:[/-][A-Za-z0-9]+)*`,
    // Shorthand unit identifiers like "#42", "No. 12/A", "B-204", "B-307"
    String.raw`(?:#|\bno\.?\s*)\s*[A-Za-z]?-?\d{1,5}[A-Za-z]?(?:[/-][A-Za-z0-9]+)*`,
    String.raw`\b[A-Za-z]-\d{1,4}[A-Za-z]?\b`,
  ].join("|"),
  "giu",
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

const MASKED_TOKEN_RE = /\[(?:HOUSE|PHONE|EMAIL|NAME)\]/;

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

function countDigits(s: string): number {
  let c = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 48 && code <= 57) c++;
  }
  return c;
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
  const candidates = parts.length > 1 ? [trimmed, ...parts] : [trimmed];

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

/**
 * Mask PII in customer text before sending to any LLM.
 * Keeps 6-digit pincodes intact; masks emails, Indian phone/landline numbers,
 * house/flat numbers (all 5 scripts), introduced names, and known customer names + surnames.
 */
export function maskPIIWithMap(
  text: string,
  customerName?: string,
): MaskPiiWithMapResult {
  let masked = text;
  const foundSet = new Set<string>();
  const houseOriginals: string[] = [];

  // 1. Emails
  masked = masked.replace(EMAIL_RE, () => {
    foundSet.add("email");
    return "[EMAIL]";
  });

  // 2. Phone & landline numbers (10..13 digits total so 5/6-digit pincodes survive)
  masked = masked.replace(PHONE_RE, (match) => {
    const digits = countDigits(match);
    if (digits >= 10 && digits <= 13) {
      foundSet.add("phone");
      return "[PHONE]";
    }
    return match;
  });

  // 3. House / flat / shop numbers in strict left-to-right order
  masked = masked.replace(HOUSE_ANY_RE, (match) => {
    const digits = countDigits(match);
    if (digits === 6 && /^\d{6}$/.test(match.trim())) {
      return match;
    }
    foundSet.add("house");
    houseOriginals.push(match);
    return "[HOUSE]";
  });

  // 4. Introduced names ("My name is Kavya Raman", "My name is Nisha Menon")
  masked = maskIntroducedNames(masked, foundSet);

  // 5. Known customer name (plus any attached surname)
  if (customerName) {
    masked = maskKnownCustomerName(masked, customerName, foundSet);
  }

  return {
    masked,
    found: [...foundSet],
    houseOriginals,
  };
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
  let idx = 0;
  return text.replace(/\[HOUSE\]/g, () => {
    const orig = houseOriginals[idx] ?? houseOriginals[houseOriginals.length - 1];
    idx++;
    return orig;
  });
}

/**
 * Restore [HOUSE] tokens across multiple address fields (line1, then landmark) using
 * one shared left-to-right cursor so "Flat 8, Mill Road, near Shop 52" maps each
 * placeholder back to its own original value.
 */
export function unmaskHouseSequence(
  fields: { line1?: string; landmark?: string },
  houseOriginals: string[],
): { line1?: string; landmark?: string } {
  if (houseOriginals.length === 0) return fields;
  let idx = 0;
  const restore = (value: string | undefined): string | undefined => {
    if (!value) return value;
    return value.replace(/\[HOUSE\]/g, () => {
      if (idx >= houseOriginals.length) return "[HOUSE]";
      const orig = houseOriginals[idx];
      idx++;
      return orig;
    });
  };
  return {
    line1: restore(fields.line1),
    landmark: restore(fields.landmark),
  };
}

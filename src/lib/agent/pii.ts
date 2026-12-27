// PII masking: strips phone numbers, emails, house/flat numbers, and provided customer names.
// Explicitly PRESERVES 6-digit Indian pincodes (needed for serviceability checks).

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

// Matches Indian mobile/landline numbers (10-13 digits total with optional +91/91/0 prefix and spaces/hyphens).
// Does NOT match 5-digit or 6-digit pincodes.
const PHONE_RE =
  /(?:(?:\+91|0091)[\s-]?|(?<!\d)91[\s-]|(?<!\d)0)?(?<!\d)[6-9]\d{2,4}[\s-]?\d{2,4}[\s-]?\d{2,5}(?!\d)|(?:\+\d{1,3}[\s-]?)?(?<!\d)\d{3,5}[\s-]\d{5,7}(?!\d)/g;

// Matches house / flat / door / plot / apartment / room / shop / unit / block / floor numbers inside addresses.
// Deliberately requires an actual number token so phrases like "House no is missing" are NOT matched.
const HOUSE_LABELED_RE =
  /\b(?:flat|house|h\.?\s*no\.?|apt\.?|apartment|door|room|plot|villa|bungalow|shop|office|unit|block|tower|quarter|makan|ghar)\s*(?:no\.?|number|#|:)?\s*[A-Za-z]?-?\d+[A-Za-z]?(?:[/-][A-Za-z0-9]+)*/gi;

// Matches standalone shorthand unit identifiers like "#42", "No. 12/A", "B-204" (not ISO dates like 2026-05-04).
const HOUSE_SHORTHAND_RE =
  /(?:(?:#|\bno\.?\s*)\s*[A-Za-z]?-?\d+[A-Za-z]?(?:[/-][A-Za-z0-9]+)*|\b[A-Za-z]-\d{1,4}[A-Za-z]?\b)/gi;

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

/**
 * Mask PII in customer text before sending to any LLM.
 * Keeps 6-digit pincodes intact; masks emails, phone numbers, house/flat numbers,
 * and an optional provided customerName.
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

  // 2. Phone numbers (must have 10..13 digits so 5/6-digit pincodes are never touched)
  masked = masked.replace(PHONE_RE, (match) => {
    const digits = countDigits(match);
    if (digits >= 10 && digits <= 13) {
      foundSet.add("phone");
      return "[PHONE]";
    }
    return match;
  });

  // 3. House / flat numbers (labeled first, then shorthand)
  masked = masked.replace(HOUSE_LABELED_RE, (match) => {
    foundSet.add("house");
    houseOriginals.push(match);
    return "[HOUSE]";
  });

  masked = masked.replace(HOUSE_SHORTHAND_RE, (match) => {
    // Skip if already part of a placeholder or a 6-digit pincode
    const digits = countDigits(match);
    if (digits === 6 && /^\d{6}$/.test(match.trim())) {
      return match;
    }
    foundSet.add("house");
    houseOriginals.push(match);
    return "[HOUSE]";
  });

  // 4. Provided customer name (if any)
  if (customerName && customerName.trim().length >= 2) {
    const trimmed = customerName.trim();
    const parts = trimmed
      .split(/\s+/)
      .filter((p) => p.length >= 2);
    const candidates = parts.length > 1 ? [trimmed, ...parts] : [trimmed];
    for (const candidate of candidates) {
      const escaped = escapeRegExp(candidate);
      const isAscii = /^[\x00-\x7F]+$/.test(candidate);
      const re = isAscii
        ? new RegExp(`\\b${escaped}\\b`, "gi")
        : new RegExp(escaped, "gi");
      if (re.test(masked)) {
        foundSet.add("name");
        masked = masked.replace(re, "[NAME]");
      }
    }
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

/**
 * Restore masked [HOUSE] tokens in extracted address fields (e.g. line1)
 * after the LLM/extractor returns, so TMS receives the customer's real address
 * without the LLM ever seeing the house/flat number.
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

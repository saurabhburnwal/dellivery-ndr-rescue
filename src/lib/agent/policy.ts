import type { Slot } from "./types";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const MAX_REATTEMPT_DAYS_AHEAD = 3;

export interface IstDateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  dayOfWeek: number; // 0 = Sun .. 6 = Sat
  hours: number; // 0..23
  minutes: number; // 0..59
}

export function toIstDateParts(date: Date): IstDateParts {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth() + 1,
    day: ist.getUTCDate(),
    dayOfWeek: ist.getUTCDay(),
    hours: ist.getUTCHours(),
    minutes: ist.getUTCMinutes(),
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Returns YYYY-MM-DD in IST (+05:30). */
export function formatIstDate(date: Date): string {
  const p = toIstDateParts(date);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseIsoDateUtcMs(dateStr: string): number | null {
  const m = ISO_DATE_RE.exec(dateStr.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

/** Add `days` calendar days to an IST YYYY-MM-DD string. */
export function addDaysIst(dateStr: string, days: number): string {
  const ms = parseIsoDateUtcMs(dateStr);
  if (ms === null) {
    throw new Error(`Invalid IST date string: ${dateStr}`);
  }
  const next = new Date(ms + days * MS_PER_DAY);
  return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`;
}

/** Difference in calendar days: toDateStr - fromDateStr. */
export function diffDaysIst(fromDateStr: string, toDateStr: string): number | null {
  const a = parseIsoDateUtcMs(fromDateStr);
  const b = parseIsoDateUtcMs(toDateStr);
  if (a === null || b === null) return null;
  return Math.round((b - a) / MS_PER_DAY);
}

/** 0 = Sunday, 1 = Monday, ..., 6 = Saturday for an IST YYYY-MM-DD date. */
export function dayOfWeekIst(dateStr: string): number {
  const ms = parseIsoDateUtcMs(dateStr);
  if (ms === null) return -1;
  return new Date(ms).getUTCDay();
}

export function isSundayIst(dateStr: string): boolean {
  return dayOfWeekIst(dateStr) === 0;
}

/** Allowed re-attempt dates: today..today+3 in IST, never Sunday. */
export function getAllowedReattemptDates(now: Date): string[] {
  const today = formatIstDate(now);
  const allowed: string[] = [];
  for (let offset = 0; offset <= MAX_REATTEMPT_DAYS_AHEAD; offset++) {
    const candidate = addDaysIst(today, offset);
    if (!isSundayIst(candidate)) {
      allowed.push(candidate);
    }
  }
  return allowed;
}

export type DateValidationReason = "invalid_format" | "past" | "too_far" | "sunday";

export interface DateValidationResult {
  valid: boolean;
  date?: string;
  dayOffset?: number;
  reason?: DateValidationReason;
}

export function validateReattemptDate(dateStr: string, now: Date): DateValidationResult {
  const today = formatIstDate(now);
  const diff = diffDaysIst(today, dateStr);
  if (diff === null) {
    return { valid: false, reason: "invalid_format" };
  }
  if (diff < 0) {
    return { valid: false, date: dateStr, dayOffset: diff, reason: "past" };
  }
  if (diff > MAX_REATTEMPT_DAYS_AHEAD) {
    return { valid: false, date: dateStr, dayOffset: diff, reason: "too_far" };
  }
  if (isSundayIst(dateStr)) {
    return { valid: false, date: dateStr, dayOffset: diff, reason: "sunday" };
  }
  return { valid: true, date: dateStr, dayOffset: diff };
}

const WEEKDAY_MAP: Record<string, number> = {
  sunday: 0,
  sun: 0,
  ravivar: 0,
  raviwar: 0,
  itwar: 0,
  itvaar: 0,
  monday: 1,
  mon: 1,
  somwar: 1,
  somvaar: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  mangalwar: 2,
  mangalvaar: 2,
  wednesday: 3,
  wed: 3,
  budhwar: 3,
  budhvaar: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  guruwar: 4,
  guruvaar: 4,
  veerwar: 4,
  friday: 5,
  fri: 5,
  shukrawar: 5,
  shukravaar: 5,
  saturday: 6,
  sat: 6,
  shaniwar: 6,
  shanivaar: 6,
};

const WEEKDAY_NAMES = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

export function normalizeWeekday(weekday: string): number | null {
  const key = weekday.trim().toLowerCase();
  if (key in WEEKDAY_MAP) return WEEKDAY_MAP[key];
  return null;
}

/**
 * Resolve extracted date / dayOffset / weekday against `now` (IST) and enforce
 * the hard policy: today..today+3 IST, never Sunday.
 */
export function resolveReattemptDate(
  input: { date?: string; dayOffset?: number; weekday?: string },
  now: Date,
): DateValidationResult | null {
  const today = formatIstDate(now);

  if (input.date && ISO_DATE_RE.test(input.date.trim())) {
    return validateReattemptDate(input.date.trim(), now);
  }

  if (typeof input.dayOffset === "number" && Number.isFinite(input.dayOffset)) {
    const offset = Math.trunc(input.dayOffset);
    const candidate = addDaysIst(today, offset);
    return validateReattemptDate(candidate, now);
  }

  if (input.weekday) {
    const targetDow = normalizeWeekday(input.weekday);
    if (targetDow === null) return null;
    if (targetDow === 0) {
      // Any Sunday is rejected by policy.
      const todayDow = dayOfWeekIst(today);
      const offset = (7 - todayDow) % 7;
      return {
        valid: false,
        date: addDaysIst(today, offset),
        dayOffset: offset,
        reason: "sunday",
      };
    }
    const todayDow = dayOfWeekIst(today);
    const offset = (targetDow - todayDow + 7) % 7;
    const candidate = addDaysIst(today, offset);
    return validateReattemptDate(candidate, now);
  }

  return null;
}

export interface ParsedDay {
  dayOffset?: number;
  weekday?: string;
  date?: string;
}

interface SpanMatch<T> {
  start: number;
  end: number;
  value: T;
}

// Detect clauses describing unavailability ("I'm out tomorrow evening", "non-stop meetings today")
// so replaced/negated mentions lose to the wanted clause.
const UNAVAILABLE_CLAUSE_RE =
  /\b(?:i'?m\s+out|am\s+out|out\s+of|not\s+(?:available|home|free|possible|working)|won'?t\s+work|can'?t|cannot|busy|meetings?|travelling|traveling|unavailable|not\s+(?:in\s+the\s+)?(?:morning|afternoon|evening|today|tomorrow))\b|\b(?:nahi|nahin|mat|bahar|busy)\b|नहीं|व्यस्त|बाहर|இல்லை|முடியாது|வெளியே|ಇಲ್ಲ|ಆಗುವುದಿಲ್ಲ|ಹೊರಗೆ/i;

function clauseAround(text: string, start: number, end: number): string {
  const sep = /[,;.!?।]|\b(?:but|instead|however|lekin|magar)\b|लेकिन|ஆனால்|ಆದರೆ/gi;
  let clauseStart = 0;
  let clauseEnd = text.length;
  for (const m of text.matchAll(sep)) {
    const idx = m.index ?? 0;
    const mEnd = idx + m[0].length;
    if (mEnd <= start) {
      clauseStart = mEnd;
    } else if (idx >= end) {
      clauseEnd = idx;
      break;
    }
  }
  return text.slice(clauseStart, clauseEnd);
}

function overlaps(spans: Array<{ start: number; end: number }>, start: number, end: number): boolean {
  return spans.some((s) => start < s.end && end > s.start);
}

function pickLastWanted<T>(text: string, matches: Array<SpanMatch<T>>): T | undefined {
  if (matches.length === 0) return undefined;
  const sorted = [...matches].sort((a, b) => a.start - b.start);
  if (sorted.length === 1) return sorted[0].value;

  const wanted = sorted.filter((m) => !UNAVAILABLE_CLAUSE_RE.test(clauseAround(text, m.start, m.end)));
  const pool = wanted.length > 0 ? wanted : sorted;
  return pool[pool.length - 1].value;
}

function collectPattern<T>(
  text: string,
  re: RegExp,
  covered: Array<{ start: number; end: number }>,
  out: Array<SpanMatch<T>>,
  toValue: (m: RegExpExecArray) => T | undefined,
): void {
  const global = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  let m: RegExpExecArray | null;
  while ((m = global.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (overlaps(covered, start, end)) continue;
    const value = toValue(m);
    if (value !== undefined) {
      covered.push({ start, end });
      out.push({ start, end, value });
    }
  }
}

const INDIC_WEEKDAYS: Array<[RegExp, string]> = [
  [/रविवार|इतवार|ஞாயிற்றுக்கிழமை|ஞாயிற்று|ஞாயிறு|ಭಾನುವಾರ/u, "sunday"],
  [/सोमवार|திங்கட்கிழமை|திங்கள்|ಸೋಮವಾರ/u, "monday"],
  [/मंगलवार|செவ்வாய்க்கிழமை|செவ்வாய்|ಮಂಗಳವಾರ/u, "tuesday"],
  [/बुधवार|புதன்கிழமை|புதன்|ಬುಧವಾರ/u, "wednesday"],
  [/गुरुवार|वीरवार|बृहस्पतिवार|வியாழக்கிழமை|வியாழன்|ಗುರುವಾರ/u, "thursday"],
  [/शुक्रवार|வெள்ளிக்கிழமை|வெள்ளி|ಶುಕ್ರವಾರ/u, "friday"],
  [/शनिवार|சனிக்கிழமை|சனி|ಶನಿವಾರ/u, "saturday"],
];

/**
 * Parse day references in en, hinglish, hi, ta, kn to dayOffset / weekday / ISO date.
 * Handles multi-clause messages ("meetings today, come tomorrow") by picking the last wanted day.
 * In Hinglish/Hindi after a missed delivery, "kal" / "कल" always means tomorrow (+1).
 */
export function parseDayWord(text: string): ParsedDay {
  const covered: Array<{ start: number; end: number }> = [];
  const matches: Array<SpanMatch<ParsedDay>> = [];

  // 1. Explicit ISO YYYY-MM-DD
  collectPattern(text, /\b(20\d{2}-\d{2}-\d{2})\b/, covered, matches, (m) => ({
    date: m[1],
  }));

  // 2. Multi-word / longer phrases FIRST so substrings like "tomorrow" / "நாளை" are not re-matched.
  collectPattern(
    text,
    /\b(?:day\s+after\s+tomorrow|after\s+tomorrow)\b/i,
    covered,
    matches,
    () => ({ dayOffset: 2 }),
  );
  collectPattern(text, /நாளை\s*மறுநாள்/u, covered, matches, () => ({ dayOffset: 2 }));
  collectPattern(text, /परसों|परसो|ನಾಡಿದ್ದು/u, covered, matches, () => ({ dayOffset: 2 }));
  collectPattern(text, /\b(?:parso|parson|parsu)\b/i, covered, matches, () => ({
    dayOffset: 2,
  }));
  collectPattern(text, /\b(?:tarso|tarson)\b|तरसों/iu, covered, matches, () => ({
    dayOffset: 3,
  }));

  // 3. "in N days" / "after N days" / "next week"
  collectPattern(text, /\b(?:in|after)\s+(\d{1,2})\s+days?\b/i, covered, matches, (m) => ({
    dayOffset: Number(m[1]),
  }));
  collectPattern(
    text,
    /\b(?:next\s+week|agle\s+hafte)\b|अगले\s+(?:हफ्ते|सप्ताह)|அடுத்த\s+வாரம்|ಮುಂದಿನ\s+ವಾರ/iu,
    covered,
    matches,
    () => ({ dayOffset: 7 }),
  );

  // 4. Tomorrow (+1)
  collectPattern(
    text,
    /\b(?:tomorrow|tmrw|tmr|tommorow|tomorow|kal)\b|कल|நாளைக்கு|நாளை|ನಾಳೆ/iu,
    covered,
    matches,
    () => ({ dayOffset: 1 }),
  );

  // 5. Today (0)
  collectPattern(
    text,
    /\b(?:today|aaj|aj)\b|आज|இன்று|இன்னைக்கு|ಇಂದು|ಇವತ್ತು/iu,
    covered,
    matches,
    () => ({ dayOffset: 0 }),
  );

  // 6. Weekdays (Indic scripts, then English/Hinglish)
  for (const [re, name] of INDIC_WEEKDAYS) {
    collectPattern(text, re, covered, matches, () => ({ weekday: name }));
  }
  collectPattern(
    text,
    /\b(sunday|sun|ravivar|raviwar|itwar|itvaar|monday|mon|somwar|somvaar|tuesday|tues|tue|mangalwar|mangalvaar|wednesday|wed|budhwar|budhvaar|thursday|thurs|thur|thu|guruwar|guruvaar|veerwar|friday|fri|shukrawar|shukravaar|saturday|sat|shaniwar|shanivaar)\b/i,
    covered,
    matches,
    (m) => {
      const dow = normalizeWeekday(m[1]);
      return dow !== null ? { weekday: WEEKDAY_NAMES[dow] } : undefined;
    },
  );

  return pickLastWanted(text, matches) ?? {};
}

/** Hard policy: morning < 12, afternoon 12..16, evening > 16. */
export function mapHourToSlot(hour24: number, minutes = 0): Slot {
  if (hour24 < 12) return "morning";
  if (hour24 < 16 || (hour24 === 16 && minutes === 0)) return "afternoon";
  return "evening";
}

function adjustClockMinutes(hour24: number, minutes: number, deltaMin: number): Slot {
  const total = Math.max(0, Math.min(23 * 60 + 59, hour24 * 60 + minutes + deltaMin));
  return mapHourToSlot(Math.floor(total / 60), total % 60);
}

function to24HourAmPm(hour12: number, isPm: boolean): number {
  if (isPm && hour12 !== 12) return hour12 + 12;
  if (!isPm && hour12 === 12) return 0;
  return hour12;
}

// For Indian delivery windows without am/pm: 1..8 means 13..20 (pm), 9..11 means morning, 12 means noon.
function deliveryHour(hour: number): number {
  return hour >= 1 && hour <= 8 ? hour + 12 : hour;
}

/**
 * Parse time-of-day words or clock expressions across all 5 languages.
 * Rules: morning <12, afternoon 12..16, evening >16; "after 4 pm" = evening,
 * "before noon" = morning; negated/replaced times pick the last wanted slot.
 */
export function parseTimeSlot(text: string): Slot | undefined {
  const covered: Array<{ start: number; end: number }> = [];
  const matches: Array<SpanMatch<Slot>> = [];

  // 1. Relative clock boundaries ("strictly after 4 pm", "before 12 noon", "after 6")
  collectPattern(
    text,
    /\b(?:strictly\s+)?(after|before)\s+(?:12(?::00)?\s*)?(?:noon|midday)\b/i,
    covered,
    matches,
    (m) => (m[1].toLowerCase() === "before" ? "morning" : "afternoon"),
  );

  collectPattern(
    text,
    /\b(?:strictly\s+)?(after|before)\s+(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)\b/i,
    covered,
    matches,
    (m) => {
      const hour = to24HourAmPm(Number(m[2]), m[4].toLowerCase().startsWith("p"));
      const min = m[3] ? Number(m[3]) : 0;
      const delta = m[1].toLowerCase() === "after" ? 1 : -1;
      return adjustClockMinutes(hour, min, delta);
    },
  );

  collectPattern(
    text,
    /\b(?:strictly\s+)?(after|before)\s+([01]?\d|2[0-3]):([0-5]\d)\b/i,
    covered,
    matches,
    (m) => {
      const delta = m[1].toLowerCase() === "after" ? 1 : -1;
      return adjustClockMinutes(Number(m[2]), Number(m[3]), delta);
    },
  );

  collectPattern(
    text,
    /\b(?:strictly\s+)?(after|before)\s+(1[0-9]|2[0-3]|0?[1-9])\b(?!\s*(?:days?|din|दिन|a\.?m\.?|p\.?m\.?|\d|:))/i,
    covered,
    matches,
    (m) => {
      const hour = deliveryHour(Number(m[2]));
      const delta = m[1].toLowerCase() === "after" ? 1 : -1;
      return adjustClockMinutes(hour, 0, delta);
    },
  );

  // 2. Explicit AM/PM clock time (e.g. "11:59 am", "2 pm", "7pm")
  collectPattern(
    text,
    /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)\b/i,
    covered,
    matches,
    (m) => {
      const hour = to24HourAmPm(Number(m[1]), m[3].toLowerCase().startsWith("p"));
      const min = m[2] ? Number(m[2]) : 0;
      return mapHourToSlot(hour, min);
    },
  );

  // 3. Explicit 24-hour HH:MM (e.g. "16:00", "16:01", "09:15")
  collectPattern(
    text,
    /\b([01]?\d|2[0-3]):([0-5]\d)\b/,
    covered,
    matches,
    (m) => mapHourToSlot(Number(m[1]), Number(m[2])),
  );

  // 4. Colloquial "<hour> baje / o'clock / बजे / மணி / ಗಂಟೆ" without am/pm
  collectPattern(
    text,
    /\b(1[0-9]|2[0-3]|0?[1-9])\s*(?:baje|o'?clock|hrs?|hours?|बजे|மணி|ಗಂಟೆ)/iu,
    covered,
    matches,
    (m) => mapHourToSlot(deliveryHour(Number(m[1])), 0),
  );

  // 5. Bare delivery hour with preposition ("Sunday at 2", "around 5")
  collectPattern(
    text,
    /\b(?:at|around|by)\s+(1[0-9]|2[0-3]|0?[1-9])\b(?!\s*(?:days?|din|दिन|a\.?m\.?|p\.?m\.?|\d|:|noon|midday))/i,
    covered,
    matches,
    (m) => mapHourToSlot(deliveryHour(Number(m[1])), 0),
  );

  // 6. Slot words across all 5 languages (position-aware so last wanted wins)
  collectPattern(
    text,
    /\b(?:evening|eve|shaam|sham|shyam)\b|शाम|सायंकाल|சாயங்காலம்|மாலை|ಸಂಜೆ/iu,
    covered,
    matches,
    () => "evening",
  );
  collectPattern(
    text,
    /\b(?:afternoon|12\s+noon|noon|midday|lunch\s*time|dopahar|dopaher|dophar)\b|दोपहर|மதியம்|பிற்பகல்|ಮಧ್ಯಾಹ್ನ/iu,
    covered,
    matches,
    () => "afternoon",
  );
  collectPattern(
    text,
    /\b(?:morning|subah|subha|savere)\b|सुबह|सवेरे|காலை|ಬೆಳಿಗ್ಗೆ/iu,
    covered,
    matches,
    () => "morning",
  );

  return pickLastWanted(text, matches);
}

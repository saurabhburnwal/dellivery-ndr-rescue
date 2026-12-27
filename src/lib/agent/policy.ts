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

const INDIC_WEEKDAYS: Array<[RegExp, string]> = [
  [/रविवार|ஞாயிறு|ಭಾನುವಾರ/, "sunday"],
  [/सोमवार|திங்கள்|ಸೋಮವಾರ/, "monday"],
  [/मंगलवार|செவ்வாய்|ಮಂಗಳವಾರ/, "tuesday"],
  [/बुधवार|புதன்|ಬುಧವಾರ/, "wednesday"],
  [/गुरुवार|वीरवार|வியாழன்|ಗುರುವಾರ/, "thursday"],
  [/शुक्रवार|வெள்ளி|ಶುಕ್ರವಾರ/, "friday"],
  [/शनिवार|சனி|ಶನಿವಾರ/, "saturday"],
];

/**
 * Parse day references in en, hinglish, hi, ta, kn to dayOffset / weekday / ISO date.
 * Note: In Hinglish/Hindi after a missed delivery, "kal" / "कल" always means tomorrow (+1).
 */
export function parseDayWord(text: string): ParsedDay {
  const lower = text.toLowerCase();

  // Explicit ISO YYYY-MM-DD
  const isoMatch = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(text);
  if (isoMatch) {
    return { date: isoMatch[1] };
  }

  // Multi-word / longer phrases FIRST
  if (/\b(?:day\s+after\s+tomorrow|after\s+tomorrow)\b/.test(lower)) {
    return { dayOffset: 2 };
  }
  if (/நாளை\s*மறுநாள்/.test(text)) {
    return { dayOffset: 2 };
  }
  if (/परसों|परसो/.test(text) || /ನಾಡಿದ್ದು/.test(text)) {
    return { dayOffset: 2 };
  }
  if (/\b(?:parso|parson|parsu)\b/.test(lower)) {
    return { dayOffset: 2 };
  }

  if (/\b(?:tarso|tarson)\b/.test(lower) || /तरसों/.test(text)) {
    return { dayOffset: 3 };
  }

  // "in N days" / "after N days"
  const inDaysMatch = /\b(?:in|after)\s+(\d{1,2})\s+days?\b/.exec(lower);
  if (inDaysMatch) {
    return { dayOffset: Number(inDaysMatch[1]) };
  }
  if (
    /\bnext\s+week\b/.test(lower) ||
    /\bagle\s+hafte\b/.test(lower) ||
    /अगले\s+(?:हफ्ते|सप्ताह)/.test(text) ||
    /அடுத்த\s+வாரம்/.test(text) ||
    /ಮುಂದಿನ\s+ವಾರ/.test(text)
  ) {
    return { dayOffset: 7 };
  }

  // Tomorrow (+1): "kal" in Hinglish / "कल" in Hindi means tomorrow after missed delivery.
  if (
    /\b(?:tomorrow|tmrw|tmr|tommorow|tomorow|kal)\b/.test(lower) ||
    /कल/.test(text) ||
    /நாளை/.test(text) ||
    /ನಾಳೆ/.test(text)
  ) {
    return { dayOffset: 1 };
  }

  // Today (0)
  if (
    /\b(?:today|aaj|aj)\b/.test(lower) ||
    /आज/.test(text) ||
    /இன்று|இன்னைக்கு/.test(text) ||
    /ಇಂದು|ಇವತ್ತು/.test(text)
  ) {
    return { dayOffset: 0 };
  }

  // Weekdays (Indic scripts)
  for (const [re, name] of INDIC_WEEKDAYS) {
    if (re.test(text)) {
      return { weekday: name };
    }
  }

  // Weekdays (English & Hinglish)
  const asciiWeekday =
    /\b(sunday|sun|ravivar|raviwar|itwar|itvaar|monday|mon|somwar|somvaar|tuesday|tues|tue|mangalwar|mangalvaar|wednesday|wed|budhwar|budhvaar|thursday|thurs|thur|thu|guruwar|guruvaar|veerwar|friday|fri|shukrawar|shukravaar|saturday|sat|shaniwar|shanivaar)\b/.exec(
      lower,
    );
  if (asciiWeekday) {
    const dow = normalizeWeekday(asciiWeekday[1]);
    if (dow !== null) {
      return { weekday: WEEKDAY_NAMES[dow] };
    }
  }

  return {};
}

/** Hard policy: morning < 12, afternoon 12..16, evening > 16. */
export function mapHourToSlot(hour24: number, minutes = 0): Slot {
  if (hour24 < 12) return "morning";
  if (hour24 < 16 || (hour24 === 16 && minutes === 0)) return "afternoon";
  return "evening";
}

/**
 * Parse time-of-day words or explicit clock times across en, hinglish, hi, ta, kn.
 * Hard rules: morning <12, afternoon 12-16, evening >16; shaam/sham/evening/சாயங்காலம்/மாலை/ಸಂಜೆ -> evening.
 */
export function parseTimeSlot(text: string): Slot | undefined {
  const lower = text.toLowerCase();

  // 1. Explicit AM/PM clock time (e.g. "10 am", "2:30pm", "5 p.m.")
  const ampmMatch = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)\b/i.exec(text);
  if (ampmMatch) {
    let hour = Number(ampmMatch[1]);
    const min = ampmMatch[2] ? Number(ampmMatch[2]) : 0;
    const isPm = ampmMatch[3].toLowerCase().startsWith("p");
    if (isPm && hour !== 12) hour += 12;
    if (!isPm && hour === 12) hour = 0;
    return mapHourToSlot(hour, min);
  }

  // 2. Explicit 24-hour HH:MM (e.g. "14:00", "17:30", "09:15")
  const hhmmMatch = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(text);
  if (hhmmMatch) {
    const hour = Number(hhmmMatch[1]);
    const min = Number(hhmmMatch[2]);
    return mapHourToSlot(hour, min);
  }

  // 3. Slot words across all 5 languages
  if (
    /\b(?:evening|eve|shaam|sham|shyam)\b/.test(lower) ||
    /शाम|सायंकाल/.test(text) ||
    /சாயங்காலம்|மாலை/.test(text) ||
    /ಸಂಜೆ/.test(text)
  ) {
    return "evening";
  }

  if (
    /\b(?:afternoon|noon|dopahar|dopaher|dophar)\b/.test(lower) ||
    /दोपहर/.test(text) ||
    /மதியம்|பிற்பகல்/.test(text) ||
    /ಮಧ್ಯಾಹ್ನ/.test(text)
  ) {
    return "afternoon";
  }

  if (
    /\b(?:morning|subah|subha|savere)\b/.test(lower) ||
    /सुबह|सवेरे/.test(text) ||
    /காலை/.test(text) ||
    /ಬೆಳಿಗ್ಗೆ/.test(text)
  ) {
    return "morning";
  }

  // 4. Colloquial "<hour> baje / o'clock / बजे / மணி / ಗಂಟೆ" without am/pm
  const bajeMatch =
    /\b(1[0-9]|2[0-3]|0?[1-9])\s*(?:baje|o'?clock|hrs?|hours?|बजे|மணி|ಗಂಟೆ)/i.exec(text);
  if (bajeMatch) {
    let hour = Number(bajeMatch[1]);
    // For Indian delivery hours, 1..4 without am/pm means 13..16 (afternoon), 5..8 means 17..20 (evening), 9..11 means morning.
    if (hour >= 1 && hour <= 8) {
      hour += 12;
    }
    return mapHourToSlot(hour, 0);
  }

  return undefined;
}

import { afternoon, days, evening, morning, weekdays, phrases, unavailable, normalize, spokenHours } from "./lexicon";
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

const slotEndsAt = { morning: 12, afternoon: 17, evening: 21 };

// "Today morning" cannot be booked at six in the evening.
export function slotHasPassed(date: string, slot: keyof typeof slotEndsAt, now: Date): boolean {
  const hour = Number(now.toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }));
  return date === formatIstDate(now) && hour >= slotEndsAt[slot];
}

const weekdayPatterns = weekdays.map(names => phrases(...names));

export function normalizeWeekday(weekday: string): number | null {
  const key = weekday.trim().toLowerCase();
  const index = weekdays.findIndex(names => names.includes(key));
  return index < 0 ? null : index;
}

// "29 Dec" has no year and "29 tareekh" has no month. Take the closest
// calendar date, so a day that has just passed is reported as past.
function nearestDate(today: string, day: string, month?: string): string {
  const [year, thisMonth] = today.split("-").map(Number);
  const choices = month ? [-1, 0, 1].map(n => `${year + n}-${month}-${day}`)
    : [-1, 0, 1].map(n => new Date(Date.UTC(year, thisMonth - 1 + n, 1)).toISOString().slice(0, 8) + day);
  const distance = (date: string) => Math.abs(diffDaysIst(today, date) ?? Infinity);
  return choices.reduce((best, date) => distance(date) < distance(best) ? date : best);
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

  const partial = /^(?:(\d\d)-)?(\d\d)$/.exec(input.date ?? "");
  if (partial) return validateReattemptDate(nearestDate(formatIstDate(now), partial[2], partial[1]), now);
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

// Longer expressions are collected first, so nested words like "tomorrow"
// inside "day after tomorrow" cannot silently override the requested day.
function collect<T>(
  text: string, matches: SpanMatch<T>[], pattern: RegExp,
  read: (match: RegExpExecArray) => T | undefined,
) {
  for (const m of text.matchAll(new RegExp(pattern.source, pattern.flags + "g"))) {
    const start = m.index;
    const end = start + m[0].length;
    if (matches.some(other => start < other.end && end > other.start)) continue;
    const value = read(m);
    if (value !== undefined) matches.push({ start, end, value });
  }
}

function lastWanted<T>(text: string, matches: SpanMatch<T>[]): T | undefined {
  matches.sort((a, b) => a.start - b.start);
  const wanted = matches.filter(m => !unavailable.test(normalize(clauseAround(text, m.start, m.end))));
  return (wanted.at(-1) ?? matches.at(-1))?.value;
}

const monthNames = [
  "jan(?:uary)?|जनवरी|ஜனவரி|ಜನವರಿ", "feb(?:ruary)?|फ़रवरी|फरवरी|பிப்ரவரி|ಫೆಬ್ರವರಿ", "mar(?:ch)?|मार्च|மார்ச்|ಮಾರ್ಚ್",
  "apr(?:il)?|अप्रैल|ஏப்ரல்|ಏಪ್ರಿಲ್", "may|मई|மே|ಮೇ", "june?|जून|ஜூன்|ಜೂನ್", "july?|जुलाई|ஜூலை|ಜುಲೈ",
  "aug(?:ust)?|अगस्त|ஆகஸ்ட்|ಆಗಸ್ಟ್", "sept?(?:ember)?|सितंबर|सितम्बर|செப்டம்பர்|ಸೆಪ್ಟೆಂಬರ್", "oct(?:ober)?|अक्टूबर|அக்டோபர்|ಅಕ್ಟೋಬರ್",
  "nov(?:ember)?|नवंबर|नवम्बर|நவம்பர்|ನವೆಂಬರ್", "dec(?:ember)?|दिसंबर|दिसम्बर|டிசம்பர்|ಡಿಸೆಂಬರ್",
];
// "26 January Marg" is a street.
const wordEnd = String.raw`(?![\p{L}\p{M}])(?!\s+(?:road|rd|marg|street|nagar|colony|chowk|रोड|मार्ग|नगर))`;
const twoDigits = (value: string) => value.padStart(2, "0");

function calendarDates(raw: string, matches: SpanMatch<ParsedDay>[]) {
  // One digit replaces one digit, so positions in the text stay the same.
  const text = raw.replace(/[०-९௦-௯೦-೯]/gu, digit => String((digit.charCodeAt(0) - 0x0966) % 0x80));
  const day = String.raw`(?<![\d:./-])(0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?`;
  monthNames.forEach((names, index) => {
    const month = twoDigits(String(index + 1));
    collect(text, matches, new RegExp(`${day}\\s*(?:of\\s+)?(?:${names})(?:,?\\s*(20\\d\\d))?${wordEnd}`, "iu"),
      m => ({ date: (m[2] ? m[2] + "-" : "") + month + "-" + twoDigits(m[1]) }));
  });
  monthNames.forEach((names, index) => {
    if (index === 4) return; // "I may 5" is not a date.
    const month = twoDigits(String(index + 1));
    collect(text, matches, new RegExp(`(?<![\\p{L}\\p{M}])(?:${names})\\s+${day}(?![\\d:]|\\s*(?:am|pm|baje|बजे))${wordEnd}`, "iu"),
      m => ({ date: month + "-" + twoDigits(m[1]) }));
  });
  collect(text, matches, new RegExp(`${day}\\s*(?:tar(?:ee|i)kh|date|तारीख|தேதி|ತಾರೀಖು|ತಾರೀಕು)${wordEnd}`, "iu"), m => ({ date: twoDigits(m[1]) }));
  // A house number can look the same ("29/12", "7th"), so these need a time of day beside them.
  const daypart = String.raw`(?=\s*,?\s*(?:morning|afternoon|evening|subah|dopahar|shaam|sham|सुबह|दोपहर|शाम|காலை|மதியம்|மாலை|ಬೆಳಿಗ್ಗೆ|ಮಧ್ಯಾಹ್ನ|ಸಂಜೆ)(?![\p{L}\p{M}]))`;
  collect(text, matches, new RegExp(String.raw`(?<![\d:./-])(0?[1-9]|[12]\d|3[01])[/-](0?[1-9]|1[0-2])` + daypart, "iu"),
    m => ({ date: twoDigits(m[2]) + "-" + twoDigits(m[1]) }));
  collect(text, matches, new RegExp(String.raw`(?<![\d:./-])(0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)(?:` + daypart + String.raw`|(?=\s*[.!]?\s*$))`, "iu"),
    m => ({ date: twoDigits(m[1]) }));
}

function dayMentions(text: string) {
  const matches: SpanMatch<ParsedDay>[] = [];
  collect(text, matches, /\b20\d\d-\d\d-\d\d\b/, m => ({ date: m[0] }));
  calendarDates(text, matches);
  collect(text, matches, /\b(?:in|after)\s+(\d{1,2})\s+days?\b/i, m => ({ dayOffset: Number(m[1]) }));
  collect(text, matches, /(\d{1,2})\s*(?:din|दिन|நாள்|ದಿನ)\s*(?:baad|बाद|கழித்து|ನಂತರ)/i,
    m => ({ dayOffset: Number(m[1]) }));
  for (const [dayOffset, pattern] of days) {
    collect(text, matches, pattern, () => ({ dayOffset }));
  }
  weekdayPatterns.forEach((pattern, index) => {
    collect(text, matches, pattern, () => ({ weekday: weekdays[index][0] }));
  });
  return matches;
}

export function parseDayWord(text: string): ParsedDay {
  return lastWanted(text, dayMentions(text)) ?? {};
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

function clockText(raw: string) {
  // An ISO date contains a dash-separated pair which can resemble a time range.
  let text = raw.replace(/\b20\d\d-\d\d-\d\d\b/g, " ");
  for (const digits of ["०१२३४५६७८९", "௦௧௨௩௪௫௬௭௮௯", "೦೧೨೩೪೫೬೭೮೯"]) {
    text = text.replace(new RegExp(`[${digits}]`, "gu"), digit => String(digits.indexOf(digit)));
  }
  for (const [hours, unit] of spokenHours) {
    const expression = new RegExp(`(?<![\\p{L}\\p{M}])(${hours.join("|")})(?=\\s*(?:${unit}))`, "giu");
    text = text.replace(expression, hour => String(hours.indexOf(hour.toLowerCase()) + 1));
  }
  return text;
}

const clock = /\b([01]?\d|2[0-3])(?:[:.]([0-5]\d))?(?:\s*([ap])\.?m\b)?(?!\d)/iu;
const preposition = /\b(before|after|at|around|by|from)\s*$/i;
const clockUnit = /^\s*(?:baje|bje|mani|gante|o'?clock|ish|बजे|மணி(?:க்கு)?|ಗಂಟೆ(?:ಗೆ)?)/iu;
const later = /^\s*(?:ke baad|ke bad|के बाद|மேல்|பிறகு|ನಂತರ|ku mela)/iu;
const earlier = /^\s*(?:ke pehle|se pehle|से पहले|முன்|ಮೊದಲು)/iu;

function clockSlot(text: string, match: RegExpExecArray) {
  const [full, hour, minute, ampm] = match;
  const before = preposition.exec(text.slice(0, match.index))?.[1].toLowerCase();
  const tail = text.slice(match.index + full.length);
  // Kannada "ಗಂಟೆ ನಂತರ" can mean after a clock hour. The plural
  // "ಗಂಟೆಗಳ ನಂತರ" describes elapsed time.
  if (/^\s*(?:days?\b|hours?\b|hrs?\b|min(?:ute)?s?\b|ghant|घंट|மணி\s*நேர|ಗಂಟೆಗಳ|din\b|दिन|நாள்|ದಿನ|[-/]\d)/iu.test(tail)) return;
  const unit = clockUnit.exec(tail)?.[0];
  const after = tail.slice(unit?.length ?? 0);
  const isAfter = before === "after" || later.test(after);
  const isBefore = before === "before" || earlier.test(after);
  // Don't interpret a bare house number as a delivery time.
  if (!before && !minute && !ampm && !unit && !isAfter && !isBefore) return;
  if (ampm && (+hour > 12 || +hour < 1)) return;

  // Explicit "subah 7 baje" takes precedence over the usual 7 pm delivery hour.
  const lead = text.slice(0, match.index).split(/[,;.!?।]|\b(?:but|instead|lekin)\b|लेकिन|ஆனால்|ಆದರೆ/iu).at(-1) ?? "";
  const early = morning.test(lead) && !evening.test(lead) && !afternoon.test(lead);
  // "Shaam 9 baje" and "9 baje shaam ko" both mean nine at night.
  const around = lead + " " + (after.split(/[,;.!?।]/)[0] ?? "");
  const late = evening.test(around) && !morning.test(around) && !afternoon.test(around) && Number(hour) < 12;
  let hour24 = early ? Number(hour) : late ? Number(hour) + 12 : deliveryHour(Number(hour));
  if (ampm) hour24 = to24HourAmPm(+hour, ampm.toLowerCase() === "p");
  else if (minute && hour.length === 2) hour24 = Number(hour);
  // Moving one minute handles "after 4 pm" and "before 12" at the slot boundaries.
  return adjustClockMinutes(hour24, Number(minute ?? 0), isAfter ? 1 : isBefore ? -1 : 0);
}

function timeMentions(text: string) {
  const matches: SpanMatch<Slot>[] = [];
  collect(text, matches, /\b(before|after)\s+(?:12(?::00)?\s*)?(?:noon|midday|lunch)\b/i,
    m => m[1].toLowerCase() === "before" ? "morning" : "afternoon");

  // A range is useful only when both endpoints are in the same slot.
  const range = /\b(\d{1,2})\s*(?:to|and|से|முதல்|ರಿಂದ|[-–])\s*(\d{1,2})\s*([ap]m)?\b(?!-|\s*days)/iu;
  collect(text, matches, range, m => {
    const asHour = (h: string) => m[3] ? to24HourAmPm(Number(h), m[3].toLowerCase() === "pm") : deliveryHour(Number(h));
    const start = asHour(m[1]);
    const end = asHour(m[2]);
    if (start <= end && end <= 23 && mapHourToSlot(start) === mapHourToSlot(end)) return mapHourToSlot(start);
  });

  collect(text, matches, clock, m => clockSlot(text, m));
  collect(text, matches, morning, () => "morning");
  collect(text, matches, afternoon, () => "afternoon");
  collect(text, matches, evening, () => "evening");
  return matches;
}

export function parseTimeSlot(raw: string): Slot | undefined {
  const text = clockText(raw);
  return lastWanted(text, timeMentions(text));
}

// Consent must agree with *every* mention, even if the last one matches.
export function scheduleMentions(text: string) {
  function removeMatches(input: string, matches: SpanMatch<unknown>[]) {
    // Work backwards to preserve the positions of earlier matches.
    for (const { start, end } of matches.sort((a, b) => b.start - a.start)) {
      input = input.slice(0, start) + " " + input.slice(end);
    }
    return input;
  }
  const days = dayMentions(text);
  const clockInput = clockText(removeMatches(text, days));
  const slots = timeMentions(clockInput);
  return {
    days: days.map(m => m.value),
    slots: slots.map(m => m.value),
    remainder: removeMatches(clockInput, slots),
  };
}

export function hasSchedule(input: ParsedDay & { slot?: Slot }): boolean {
  return input.dayOffset !== undefined || Boolean(input.date || input.weekday || input.slot);
}

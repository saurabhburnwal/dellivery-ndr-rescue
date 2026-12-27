import { parseAddress } from "./address";
import * as words from "./lexicon";
import { maskPIIWithMap, unmaskHouseSequence } from "./pii";
import { hasSchedule, resolveReattemptDate, scheduleMentions } from "./policy";
import type { Extraction, TmsAction } from "./types";

export type ConsentBlockReason =
  | "empty" | "question" | "wait" | "hedge" | "negation" | "new_request" | "not_affirmative";

export interface ConsentCheckResult {
  allowed: boolean;
  reason?: ConsentBlockReason;
}

// Opt-out is itself a write. A stop sign, parking instruction or request to wait
// is insufficient. Require a standalone command or an explicit contact target.
export function isExplicitStop(raw: string): boolean {
  const text = words.normalize(raw);
  if (/\b(?:dont|do not|never|not|no need to) (?:want to )?(?:stop|unsubscribe|opt ?out|remove)\b/.test(text)) return false;
  if (/\b(?:how|what|if|why|can i|could i)\b/.test(text)) return false;
  const command = text.replace(/^(?:please|pls|plz|kindly|कृपया|दया करके|தயவுசெய்து|ದಯವಿಟ್ಟು) /u, "")
    .replace(/ (?:please|pls|plz|now)$/u, "");
  if (words.standaloneStop.has(command) || (command.startsWith("stop ") && words.endContact.test(command))) return true;
  if (/\b(?:unsubscribe|opt ?out|opt me out)\b/.test(text) && !words.prepaid.test(text)) return true;
  if (/\b(?:stop|quit|cease) (?:messaging|texting|calling|contacting|notifying)\b/.test(text)) return true;
  if (words.removeContact.test(text) && !words.addressWords.test(text)) return true;
  const stopEnglish = /\b(?:stop|no more|do not|dont|never) (?:send(?:ing)? (?:me )?)?(?:any more |all )?(?:messages?|texts?|contact|sms|whatsapp|calls?|alerts?|notifications?|updates?)\b/;
  if (stopEnglish.test(text)) return true;
  // The negative command must refer to contact, not another verb elsewhere
  // in the message (for example "call me, cancel mat karna").
  const target = words.contact.exec(text);
  if (!target) return false;
  const rest = text.slice(target.index + target[0].length).trim();
  const end = words.endContact.exec(rest);
  if (!end) return false;
  const between = rest.slice(0, end.index).trim();
  return /^(?:bhejna|karna|भेजना|அனுப்புவதை|கொள்வதை|கொள்ள|ಕಳುಹಿಸುವುದನ್ನು|ಮಾಡುವುದನ್ನು)?$/u.test(between);
}

export function isCancelWithdrawal(raw: string): boolean {
  const text = words.normalize(raw);
  return words.keepOrder.test(text) || /\bno\s+(?:cancel|return)\b/i.test(raw)
    || /\b(?:dont|do not|never|not) (?:want (?:to |it )?)?(?:cancel(?:led|ed)?|return(?:ed)?|send (?:it )?back)\b/.test(text)
    || /\b(?:cancel|return|wapas) (?:mat|nahi|nahin|nhi)\b/.test(text);
}

export function isDeclinePrepaid(raw: string): boolean {
  const text = words.normalize(raw);
  return words.cashOnly.test(text)
    || /\b(?:no|not|dont want|do not want|wont|avoid) (?:to )?(?:pay )?(?:prepaid|online|upi|payment link)\b/.test(text)
    || /\b(?:online|prepaid|upi) (?:nahi|nahin|nhi|mat|venam|beda)\b/.test(text)
    || /(?:ऑनलाइन|प्रीपेड|यूपीआई) (?:नहीं|मत)|(?:ஆன்லைன்|ப்ரீபெய்டு|யுபிஐ) (?:வேண்டாம்|இல்லை)|(?:ಆನ್ಲೈನ್|ಪ್ರೀಪೇಯ್ಡ್|ಯುಪಿಐ) (?:ಬೇಡ|ಇಲ್ಲ)/u.test(text);
}

export function isExplicitRefusal(raw: string): boolean {
  if (isCancelWithdrawal(raw) || isDeclinePrepaid(raw)) return false;
  const text = words.normalize(raw);
  return words.refuse.test(text) ||
    /\b(?:dont|do not) want (?:it|this|that|the order|the parcel|to accept|to receive)\b/.test(text);
}

export function isQuestion(raw: string) {
  return /[?？]/.test(raw) || words.question.test(words.normalize(raw));
}

export function isBargaining(raw: string) {
  return words.bargain.test(raw) || /(?:\d+\s*%|\bknock\b.*\boff\b|\d+\s*(?:rs|rupees)?\s*off\b)/i.test(raw);
}

function blocker(raw: string, pending?: TmsAction): ConsentBlockReason | undefined {
  const text = words.normalize(raw);
  if (!text) return "empty";
  if (isQuestion(raw)) return "question";
  if (words.wait.test(text)) return "wait";
  if (words.hedge.test(text) || isBargaining(raw) || /₹|\b(?:rs\.?|rupees)\s*\d/i.test(raw)) return "hedge";
  if (words.isNegative(text) || words.negation.test(text) || /(?:^| )(?:मत|ना|இல்ல)(?: |$)/u.test(text)) return "negation";
  // "the change" can refer to the address just read back, but "change to ..." introduces an edit.
  if (words.change.test(text) && (pending?.type !== "address" || /\b(?:to|instead|again)\b/.test(text))) return "new_request";
}

function conflicts(raw: string, pending?: TmsAction, now?: Date, details?: Partial<Extraction>) {
  const text = words.normalize(raw);
  const { masked, houseOriginals } = maskPIIWithMap(raw);
  const { days, slots } = scheduleMentions(masked);
  if (details && hasSchedule(details)) {
    if (details.slot) slots.push(details.slot);
    if (details.date) days.push({ date: details.date });
    if (details.dayOffset !== undefined) days.push({ dayOffset: details.dayOffset });
    if (details.weekday) days.push({ weekday: details.weekday });
  }
  if (days.length || slots.length) {
    if (pending?.type !== "reattempt") return true;
    if (slots.some(slot => slot !== pending.slot)) return true;
    for (const day of days) {
      const date = now ? resolveReattemptDate(day, now)?.date : day.date;
      if (!date || date !== pending.date) return true;
    }
  }

  const parsed = parseAddress(masked, {
    addressPhase: pending?.type === "address", scheduled: Boolean(days.length || slots.length),
  });
  if (pending?.type === "address" && masked.match(/\b\d{6}\b/g)?.some(pin => pin !== pending.pincode)) return true;
  const address = { ...parsed, ...unmaskHouseSequence(parsed, houseOriginals) };
  for (const key of ["line1", "landmark", "pincode", "city"] as const) {
    for (const value of [address[key], details?.[key]]) {
      if (!value) continue;
      if (pending?.type !== "address" || words.normalize(value) !== words.normalize(pending[key])) return true;
    }
  }
  if (!pending) return false;
  if (words.abuse.test(text) || words.unrelated.test(text)) return true;
  if (pending.type !== "rto" && /\b(?:return|rto|wapas|cancelled)\b|रद्द|वापस|ரத்து|ವಾಪಸ್/u.test(text)) return true;
  if (pending.type !== "address" && (words.addressWords.test(text) || houseOriginals.length)) return true;
  if (pending.type !== "payment_mode" && words.prepaid.test(text)) return true;
  if (pending.type === "payment_mode" && words.cash.test(text)) return true;
  if (pending.type !== "rto" && (isExplicitRefusal(raw) || words.notOrdered.test(text))) return true;
  if (pending.type !== "reattempt" && words.redelivery.test(text)) return true;
  return pending.type === "rto" && (words.deliveryWords.test(text) || isCancelWithdrawal(raw));
}

// The model proposes a yes. Only the original message can authorize the pending action.
export function checkExplicitConsent(
  raw: string, pending?: TmsAction, now?: Date, details?: Partial<Extraction>,
): ConsentCheckResult {
  const reason = blocker(raw, pending);
  if (reason) return { allowed: false, reason };
  if (conflicts(raw, pending, now, details)) return { allowed: false, reason: "new_request" };
  if (!words.affirmative.test(words.normalize(raw))) return { allowed: false, reason: "not_affirmative" };
  return { allowed: true };
}

export function checkRtoInsistence(raw: string): boolean {
  // An explicit "I don't want it" can repeat a refusal, but "don't cancel" withdraws it.
  if (!isExplicitRefusal(raw)) return false;
  const reason = blocker(raw);
  if (reason && reason !== "negation") return false;
  // Only the negation of *wanting the parcel* is part of a refusal.
  // "I never said cancel" must still block even though it contains "cancel".
  const remaining = words.normalize(raw)
    .replace(/^(?:no|nope) /, "")
    .replace(/\b(?:dont|do not) (?:want|need) (?:it|this|that|the parcel|the order)\b/, "")
    .replace(/\b(?:nahi|nahin|nhi) (?:chahiye|lena)\b|नहीं (?:चाहिए|लेना)|வேண்டாம்|வேணாம்|ಬೇಡ/u, "")
    .trim();
  if (remaining && blocker(remaining)) return false;
  return !conflicts(remaining, { type: "rto", reason: "" });
}

export function isClosedBookingChangeRequest(raw: string): boolean {
  const text = words.normalize(raw);
  const { days, slots } = scheduleMentions(raw);
  return Boolean(days.length || slots.length || words.change.test(text) || words.redelivery.test(text)
    || words.prepaid.test(text) || words.addressWords.test(text) || words.refuse.test(text)
    || /\b(?:update|wrong|mistake|instead|actually|cash|galat|galti|wapas)\b|गलत|தவறு|ತಪ್ಪು/u.test(text));
}

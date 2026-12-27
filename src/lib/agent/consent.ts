import { parseAddress, pinDigits } from "./address";
import * as words from "./lexicon";
import { maskPIIWithMap, unmaskHouseSequence } from "./pii";
import { hasSchedule, resolveReattemptDate, scheduleMentions } from "./policy";
import type { Extraction, Phase, TmsAction } from "./types";

export type ConsentBlockReason =
  | "empty" | "question" | "wait" | "hedge" | "negation" | "new_request" | "not_affirmative";

export interface ConsentCheckResult {
  allowed: boolean;
  reason?: ConsentBlockReason;
}

// A request to use a different channel is not a request to end contact.
// Exclude negated verbs before looking for an affirmative alternative.
function alternateContact(text: string) {
  const rest = text
    .replace(/\b(?:whatsapp (?:pe|par) )?(?:messages?|texts?|sms|whatsapp|call|phone) band karo\b/g, "")
    .replace(/\b(?:dont|do not|never|stop|or) (?:send|message|msg|text|call|phone|email|whatsapp)\b/g, "");
  return /\b(?:call|phone|ring|text|message|email|whatsapp) (?:me|us|instead|please|ka?r(?:o|na| ?do| ?dena)|kijiye|kariye)\b/.test(rest)
    || /\b(?:just|instead|please) (?:call|text|phone|whatsapp)\b/.test(rest)
    || /\b(?:send|use) (?:me )?(?:a |an )?(?:text|sms|email|message|whatsapp)\b/.test(rest)
    || /(?:कॉल|फोन|मैसेज|टेक्स्ट) (?:कर दो|कर देना|करो|कीजि|करना(?! बं| बन्)|भेजना(?! बं| बन्)|भेज दो)|(?:கால்|போன்) பண்ணுங்க|(?:ಕರೆ|ಕಾಲ್) ಮಾಡಿ/u.test(rest);
}

// Opt-out is itself a write. A stop sign, parking instruction or request to wait
// is insufficient. Require a standalone command or an explicit contact target.
export function isExplicitStop(raw: string): boolean {
  const text = words.normalize(raw)
    .replace(words.romanMessage, word => word.endsWith("s") ? "messages" : "message")
    .replace(words.romanBandCommand, "band karo");
  if (/\b(?:dont|do not|never|not|no need to) (?:want to )?(?:stop|unsubscribe|opt ?out|remove)\b/.test(text)) return false;
  if (/\b(?:how|what|if|why|can i|could i)\b/.test(text)) return false;
  if (/\bba?ndh? (?:mat|mt|nahi|nhi|na)\b/.test(text) || alternateContact(text)) return false;
  if (/\b(?:today|tonight|tomorrow|for now|aaj|kal)\b|(?:आज|कल|இன்று|நாளை|ಇಂದು|ನಾಳೆ)(?: |$)/u.test(text)
      && !/\b(?:anymore|ever again|from today|aaj se)\b|आज से/u.test(text)) return false;
  const command = text.replace(/^(?:please|pls|plz|kindly|कृपया|दया करके|தயவுசெய்து|ದಯವಿಟ್ಟು) /u, "")
    .replace(/ (?:please|pls|plz|now)$/u, "");
  if (words.standaloneStop.has(command) || (command.startsWith("stop ") && words.endContact.test(command))) return true;
  if (/\b(?:unsubscribe|opt ?out|opt me out)\b/.test(text) && !words.prepaid.test(text)) return true;
  if (/\b(?:stop|quit|cease) (?:messaging|texting|calling|contacting|notifying|pinging|emailing)\b/.test(text)) return true;
  if (words.removeContact.test(text) && !words.addressWords.test(text)) return true;
  const stopEnglish = /\b(?:stop|no more|no further|do not|dont|never) (?:send(?:ing)? (?:me )?)?(?:any more |any further |of these |all |another |a )?(?:messages?|msgs?|texts?|contact|sms|whatsapp|calls?|alerts?|notifications?|updates?)\b/;
  if (stopEnglish.test(text)) return true;
  // The negative command must refer to contact, not another verb elsewhere
  // in the message (for example "call me, cancel mat karna").
  for (const target of text.matchAll(new RegExp(words.contact.source, "giu"))) {
    const rest = text.slice(target.index + target[0].length).trim();
    const end = words.endContact.exec(rest);
    if (!end) continue;
    const between = rest.slice(0, end.index).trim();
    if (/^(?:bhejna|bhejne|karna|krna|karne|भेजना|भेजने|करना|करने|अब|फिर|दोबारा|அனுப்புவதை|கொள்வதை|கொள்ள|ಕಳುಹಿಸುವುದನ್ನು|ಮಾಡುವುದನ್ನು)?$/u.test(between)) return true;
  }
  return false;
}

export function isCancelWithdrawal(raw: string, phase?: Phase): boolean {
  const text = words.normalize(raw);
  if (phase === "confirm_rto" && wantsDelivery(text)) return true;
  if (phase === "clarify_refusal" && words.deniedRefusal.test(text)) return true;
  // "Keep it" can retain a proposed day or address. For a payment
  // change the customer must also name the new mode.
  const keepPlan = words.openingYes.test(text) && !words.cash.test(text)
    && (phase === "confirm_slot" || phase === "confirm_address"
      || (phase === "confirm_prepaid" && words.prepaid.test(text)));
  return (!keepPlan && /\bkeep it\b/.test(text)) || words.keepOrder.test(text) || /\bno\s+(?:cancel|return)\b/i.test(raw)
    || /\b(?:dont|do not|never|not|no longer) (?:(?:want|need) (?:(?:it|this|that|the|my) )?(?:(?:order|parcel|package) )?(?:to (?:be )?)?)?(?:cancel(?:led|ed)?|return(?:ed)?|sen[dt] (?:it )?back)\b/.test(text)
    || /\b(?:cancel|return|wapas) (?:karna |bhejna )?(?:mat|nahi|nahin|nhi|venam|vendam|beda)\b/.test(text)
    || /\b(?:mat|nahi|nahin|nhi) (?:bhejna |bhejo )?(?:cancel|return|wapas)\b/.test(text)
    || /(?:रद्द|कैंसल|कैंसिल|वापस|रिटर्न) (?:करना |भेजना )?(?:मत|नहीं|नही)/u.test(text)
    || /(?:मत|नहीं|नही) (?:भेजना |भेजो )?(?:रद्द|कैंसल|कैंसिल|वापस|रिटर्न)/u.test(text)
    || /(?:ரத்து|ரிட்டர்ன்|கேன்சல்|திருப்பி|திரும்ப|வாபஸ்|return|cancel) (?:செய்ய |பண்ண |அனுப்ப )?(?:வேண்டாம்|வேணாம்)/u.test(text)
    || /(?:ರದ್ದು|ವಾಪಸ್|ಹಿಂತಿರುಗಿಸುವುದು|ಕ್ಯಾನ್ಸಲ್|ರಿಟರ್ನ್|return|cancel) (?:ಮಾಡುವುದು |ಕಳುಹಿಸುವುದು )?ಬೇಡ/u.test(text);
}

// In an explicit conversion the old mode is a source, not a request for cash.
function paymentChoice(text: string) {
  return text.replace(/\b(?:cod|cash(?: on delivery)?) (?:to|se|से|இருந்து|ಇಂದ) (?=prepaid|online|upi|प्रीपेड|ऑनलाइन|ஆன்லை|ப்ரீபெய்டு|ಆನ್ಲೈನ್|ಪ್ರೀಪೇಯ್ಡ್)/u, "");
}

export function isDeclinePrepaid(raw: string): boolean {
  const text = paymentChoice(words.normalize(raw));
  return words.cashOnly.test(text)
    || /\b(?:no|not|dont want|do not want|wont|avoid) (?:to )?(?:pay )?(?:prepaid|online|upi|payment link)\b/.test(text)
    || /\b(?:online|prepaid|upi) (?:nahi|nahin|nhi|mat|venam|beda)\b/.test(text)
    || /(?:ऑनलाइन|प्रीपेड|यूपीआई) (?:नहीं|मत)|(?:ஆன்லைன்|ப்ரீபெய்டு|யுபிஐ) (?:வேண்டாம்|இல்லை)|(?:ಆನ್ಲೈನ್|ಪ್ರೀಪೇಯ್ಡ್|ಯುಪಿಐ) (?:ಬೇಡ|ಇಲ್ಲ)/u.test(text);
}

// A negation of wanting the parcel is part of a refusal. Match the object
// explicitly so that "don't want to return it" remains a withdrawal.
const unwanted = /\b(?:(?:dont|do not|no longer) (?:want|need) (?:it|this|that|(?:the|my) (?:order|parcel|package|delivery)|delivery|to (?:accept|receive))(?: delivered)?|wont accept|not wanted)\b/u;
const unwantedLocal = /(?:^| )(?:(?:nahi|nahin|nhi) (?:chahiye|chaiye|chahye|chahie|lena)|नहीं (?:चाहिए|चाहिये|लेना)|வேண்டாம்|வேணாம்|ಬೇಡ|vendam|venam|beda)(?= |$)/u;
const parcelSubject = new Set([
  "order", "parcel", "package", "mujhe", "hume", "ye", "yeh", "isko", "ऑर्डर", "पार्सल", "मुझे", "हमें", "ये", "यह",
  "ஆர்டர்", "பார்சல்", "பொருள்", "இது", "எனக்கு", "ಆರ್ಡರ್", "ಪಾರ್ಸೆಲ್", "ಇದು", "ನನಗೆ",
]);

function withoutParcelRefusal(text: string) {
  // In postposed negatives the preceding word identifies what is unwanted.
  // Leave a negated verb or an unrelated noun (e.g. confirmation) intact.
  const match = unwantedLocal.exec(text);
  const subject = match && text.slice(0, match.index).trim().split(" ").at(-1);
  if (match && (!subject || words.openingYes.test(subject) || parcelSubject.has(subject))) {
    text = text.replace(unwantedLocal, " ");
  }
  return text.replace(unwanted, " ").trim();
}

const returnWish = /\b(?:want|need|would like|id like) (?:(?:it|(?:the|this|my) (?:order|parcel|package)) )?(?:to )?(?:be )?(?:cancel(?:led|ed)?|return(?:ed)?|sen[dt] (?:it )?back)\b/;
const parcelWish = /\b(?:want|need|would like|id like) (?:it|(?:my|this|the|that) (?:order|parcel|package|shipment|item))\b/;

// Look at the direction of the request before any proposed intent. Remove
// negations of wanting the parcel and wishes whose object is the return.
function wantsDelivery(text: string) {
  if (words.deniedRefusal.test(text)) return true;
  const request = withoutParcelRefusal(paymentChoice(text))
    .replace(/\b(?:dont|do not|never|not|no need to) (?:please )?(?:deliver|bring|give|send|accept|take|receive)\b/g, "")
    .replace(returnWish, "")
    .replace(/\b(?:take it back|decline delivery|cancel (?:the )?delivery|wapas de do)\b|वापस दे दो/gu, "")
    .replace(/(?:\b(?:mat|nahi|nahin|nhi) |मत |नहीं )(?:de do|le aao|दे दो|ले आओ|चाहिए|चाहिये)/gu, "");
  // A conflicting clause about cancellation must never erase a separate
  // positive request to receive the parcel.
  if (parcelWish.test(request) || (words.wish.test(request) && words.parcel.test(request))) return true;
  if (words.link.test(request)) return false;
  if (words.receive.test(request) || words.redelivery.test(request)) return true;
  if (words.dispatch.test(request) && !words.returnDirection.test(request)
      && (words.recipient.test(request) || words.parcel.test(request))) return true;
  if (!words.wish.test(request)) return false;
  // "I want to cancel" and "payment link chahiye" have explicit objects.
  return !words.refuse.test(request) && !words.prepaid.test(request) && !words.cash.test(request) && !words.addressWords.test(request)
    && !words.otherRequest.test(request) && !words.bargain.test(request) && !words.contact.test(request);
}

export function isExplicitRefusal(raw: string): boolean {
  if (isCancelWithdrawal(raw) || isDeclinePrepaid(raw)) return false;
  const text = words.normalize(raw);
  if (words.deniedRefusal.test(text)) return false;
  return words.refuse.test(text) || returnWish.test(text) || unwanted.test(text) || unwantedLocal.test(text)
    || /^(?:please |pls )?return(?: please| pls)?$/.test(text)
    || /\b(?:return (?:the |my |this )?(?:order|parcel|package)|(?:send|take|ship) (?:the |my |this )?(?:order|parcel|package) back)\b/.test(text);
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
  // A denial of ownership can explain a return. Retain all other negatives,
  // including a second clause withdrawing the cancellation.
  const rest = pending?.type === "rto" ? withoutParcelRefusal(text.replace(words.notOrdered, " ")) : text;
  if (words.hasNegation(rest)) return "negation";
  // Approving "the change" or switching to prepaid can refer to the plan itself.
  const paymentSwitch = pending?.type === "payment_mode" && words.prepaid.test(text) && !words.scheduleWords.test(text);
  const edit = pending?.type === "address" ? text.replace(/\bthe change\b(?! to)/, "") : text;
  if (words.change.test(edit) && !paymentSwitch) return "new_request";
}

function conflicts(raw: string, pending?: TmsAction, now?: Date, details?: Partial<Extraction>) {
  const text = words.normalize(raw);
  const { masked, houseOriginals } = maskPIIWithMap(raw);
  const mentions = scheduleMentions(masked);
  let scheduleText = masked;
  const parsed = parseAddress(masked, {
    addressPhase: pending?.type === "address", scheduled: Boolean(mentions.days.length || mentions.slots.length),
  });
  if (pending?.type === "address" && pinDigits(masked).match(/\b\d{6}\b/g)?.some(pin => pin !== pending.pincode)) return true;
  const address = { ...parsed, ...unmaskHouseSequence(parsed, houseOriginals) };
  for (const key of ["line1", "landmark", "pincode", "city"] as const) {
    for (const value of [address[key], details?.[key]]) {
      if (!value) continue;
      if (pending?.type !== "address" || words.normalize(value) !== words.normalize(pending[key])) return true;
    }
    // A weekday can be part of a confirmed street or landmark name. Only
    // exclude the matched field itself, never another mention elsewhere.
    if (parsed[key] && pending?.type === "address") scheduleText = scheduleText.replace(parsed[key], " ");
  }
  const { days, slots } = scheduleText === masked ? mentions : scheduleMentions(scheduleText);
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

  if (!pending) return false;
  if (words.abuse.test(text) || words.unrelated.test(text) || words.contact.test(text)
      || words.exchange.test(text) || words.otherRequest.test(text) || words.deniedRefusal.test(text)) return true;
  if (pending.type !== "rto" && /\b(?:return|returned|rto|wapas|vapas|cancelled|canceled)\b|रद्द|वापस|रिटर्न|ரத்து|வಾಪஸ்|ವಾಪಸ್/u.test(text)) return true;
  if (pending.type !== "address" && (words.addressWords.test(text) || houseOriginals.length)) return true;
  if (pending.type !== "payment_mode" && (words.prepaid.test(text) || words.link.test(text))) return true;
  if (words.cash.test(paymentChoice(text))) return true;
  if (pending.type === "rto" && words.scheduleWords.test(text)) return true;
  if (pending.type !== "reattempt" && wantsDelivery(text)) return true;
  if (pending.type === "reattempt" && words.wish.test(text) && !days.length && !slots.length
      && !words.receive.test(text) && !words.parcel.test(text) && !words.scheduleWords.test(text) && !parcelWish.test(text)) return true;
  if (pending.type !== "rto" && (isExplicitRefusal(raw) || words.notOrdered.test(text))) return true;
  if (pending.type !== "reattempt" && words.redelivery.test(text)) return true;
  return pending.type === "rto" && isCancelWithdrawal(raw);
}

// Only the original message can authorize a write. An unambiguous refusal
// also confirms a pending return, under exactly the same conflict checks.
export function checkExplicitConsent(
  raw: string, pending?: TmsAction, now?: Date, details?: Partial<Extraction>,
): ConsentCheckResult {
  const reason = blocker(raw, pending);
  if (reason) return { allowed: false, reason };
  if (conflicts(raw, pending, now, details)) return { allowed: false, reason: "new_request" };
  const text = words.normalize(raw);
  const allowed = pending?.type === "rto"
    ? words.isShortReturnConfirmation(text) || isExplicitRefusal(raw) || words.disownsOrder.test(text)
    : words.affirmative.test(text);
  return allowed ? { allowed: true } : { allowed: false, reason: "not_affirmative" };
}

export function isClosedBookingChangeRequest(raw: string): boolean {
  const text = words.normalize(raw);
  const { days, slots } = scheduleMentions(raw);
  return Boolean(days.length || slots.length || words.change.test(text) || words.redelivery.test(text)
    || words.prepaid.test(text) || words.addressWords.test(text) || words.refuse.test(text)
    || /\b(?:update|wrong|mistake|instead|actually|cash|galat|galti|wapas)\b|गलत|தவறு|ತಪ್ಪು/u.test(text));
}

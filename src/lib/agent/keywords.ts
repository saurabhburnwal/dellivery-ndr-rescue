import { parseAddress } from "./address";
import {
  isBargaining, isCancelWithdrawal, isDeclinePrepaid, isExplicitRefusal, isExplicitStop, isQuestion,
} from "./consent";
import * as words from "./lexicon";
import { hasSchedule, parseDayWord, parseTimeSlot } from "./policy";
import type { ExtractContext, Extraction, Intent, Lang, LlmUsage } from "./types";

export function detectLanguage(text: string, fallback: Lang = "en"): Lang {
  if (/\p{Script=Devanagari}/u.test(text)) return "hi";
  if (/\p{Script=Tamil}/u.test(text)) return "ta";
  if (/\p{Script=Kannada}/u.test(text)) return "kn";
  const plain = words.normalize(text.replace(/\[(?:HOUSE|PHONE|EMAIL|NAME)\]/g, " "));
  if (!/[a-z]{2}/.test(plain) || /^(?:stop|ok|okay)$/.test(plain)) return fallback;
  if (words.romanTamil.test(plain)) return "ta";
  if (words.romanKannada.test(plain)) return "kn";
  return words.hinglish.test(plain) ? "hinglish" : "en";
}

export const KEYWORD_USAGE: LlmUsage = {
  provider: "keyword", model: "deterministic", inputTokens: 0, outputTokens: 0, costInr: 0,
};

function offTopic(text: string, question: boolean) {
  if (words.unrelated.test(text)) return true;
  if (!question || !words.otherSubjects.test(text)) return false;
  // A travel question can also be a delivery request or a landmark.
  return !/\b(?:parcel|package|order|courier|deliver\w*|slot|payment|pin|stop|near|address|make it)\b|डिलीवरी|पार्सल|டெலிவரி|பார்சல்|ಡೆಲಿವರಿ|ಪಾರ್ಸೆಲ್/iu.test(text);
}

// Only decisive local evidence overrides the proposed intent. In particular,
// frustration can accompany a real request, and asking how to pay is still
// a request for the prepaid offer, never permission to switch immediately.
export function reconcileIntent(model: Extraction, local: Extraction, masked: string): Extraction {
  if (local.intent === "abuse" || local.intent === "off_topic" || local.intent === "refund_or_discount") return local;
  if (local.intent === "want_prepaid") return local;
  if (local.intent === "provide_address" && (local.line1 || local.landmark || local.pincode || local.city)) return local;
  if (model.intent === "abuse" && words.complaint.test(words.normalize(masked))
      && local.intent === "provide_slot") return local;
  return model;
}

// Classify the request separately from a possible yes. If a model calls a
// correction "confirm_yes", the machine can still recover the new request.
export function extractKeywords(
  maskedText: string, ctx: ExtractContext, allowConfirmation = true,
): Extraction & { usage: LlmUsage } {
  const raw = maskedText.trim();
  const text = words.normalize(raw);
  const language = detectLanguage(raw, ctx.lang);
  const result = (intent: Intent, fields: Partial<Extraction> = {}) =>
    ({ intent, language, ...fields, usage: KEYWORD_USAGE });

  if (isExplicitStop(raw)) return result("stop");
  if (words.abuse.test(text)) return result("abuse");
  if (isBargaining(raw)) return result("refund_or_discount");
  const question = isQuestion(raw);
  if (offTopic(text, question)) return result("off_topic");

  // In Roman Hindi, "sun" with a verb auxiliary means listen. It cannot
  // switch a return prompt to a Sunday booking. Retain any real date.
  const dayText = ctx.phase === "confirm_rto"
    ? raw.replace(/\bsun(?=\s+(?:rah[aiye]+|rh[aiye]+|lo|lena|liye|liya)\b)/gi, "") : raw;
  const schedule = { ...parseDayWord(dayText), slot: parseTimeSlot(raw) };
  const scheduled = hasSchedule(schedule);
  if (isCancelWithdrawal(raw, ctx.phase) || isDeclinePrepaid(raw)) {
    return scheduled ? result("provide_slot", schedule) : result("confirm_no");
  }
  if (words.notOrdered.test(text)) return result("not_ordered");

  // "No morning, bring it in the evening" rejects a slot, not the parcel.
  const changingTime = scheduled && (ctx.phase === "collect_slot" || ctx.phase === "confirm_slot");
  if (isExplicitRefusal(raw) && !(changingTime && /ಬೇಡ|வேண்டாம்|வேணாம்/.test(raw))) return result("refuse");

  const collecting = ctx.phase === "collect_address";
  const address = parseAddress(raw, {
    addressPhase: collecting || ctx.phase === "confirm_address",
    missing: ctx.missingAddressFields,
    scheduled,
  });
  const addressDetail = address.city || address.pincode || address.landmark || (address.line1 && (!scheduled || collecting));
  const payment = words.prepaid.test(text);
  if (words.complaint.test(text) && !scheduled && !payment && !addressDetail) return result("abuse");

  const yes = allowConfirmation && words.affirmative.test(text) && !question;
  const no = words.isNegative(text) && !question;
  if (ctx.phase.startsWith("confirm_") && yes && !no) {
    // This is only a candidate. The guard checks the actual plan and the raw
    // text before the state machine may emit any action.
    // The guard checks all raw time mentions outside a repeated address.
    // Do not add a second interpretation of words inside the address as dates.
    return result("confirm_yes", ctx.phase === "confirm_address" && addressDetail ? address : { ...schedule, ...address });
  }
  if (addressDetail || words.addressChange.test(text)) return result("provide_address", address);
  if (payment) return result("want_prepaid");
  if (scheduled) return result("provide_slot", schedule);
  if (!question && !no && (words.redelivery.test(text) ||
      (ctx.phase === "confirm_rto" && words.deliveryWords.test(text)))) return result("provide_slot");
  if (no) return result("confirm_no");
  if (yes && !words.negation.test(text) && !words.hedge.test(text) && !words.wait.test(text)) return result("confirm_yes");
  return result(question ? "question" : "unclear");
}

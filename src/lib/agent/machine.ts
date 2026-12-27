import { keepsOriginalAddress, missingFields, reconcileAddress, cityForPincode } from "./address";
import {
  checkExplicitConsent,
  isCancelWithdrawal,
  isClosedBookingChangeRequest,
  isDeclinePrepaid,
  isExplicitStop,
} from "./consent";
import { detectLanguage, extractKeywords, reconcileIntent } from "./keywords";
import { callbackRequest, differentAddress, hasNegation, normalize, openingYes } from "./lexicon";
import { maskPIIWithMap } from "./pii";
import {
  formatIstDate,
  getAllowedReattemptDates,
  hasSchedule,
  parseDayWord,
  parseTimeSlot,
  resolveReattemptDate,
  validateReattemptDate,
} from "./policy";
import {
  addressDoneText,
  askAddressMissingText,
  askDayOnlyText,
  askSlotOnlyText,
  askSlotText,
  clarifyRefusalText,
  closedBookingChangeText,
  confirmAddressText,
  confirmPrepaidText,
  confirmReattemptText,
  confirmRtoText,
  handoffText,
  invalidDateText,
  noPromiseText,
  openingText,
  optOutConfirmText,
  pincodeChoicesText,
  pincodeNotServedText,
  pincodeRetryText,
  politeCloseAbuseText,
  prepaidDoneText,
  reattemptDoneText,
  simpleConfirmationText,
  redirectOffTopicText,
  reminderText,
  rtoDoneText,
  unclearReaskText,
  writeFailedText,
} from "./templates";
import type {
  AgentDeps,
  AgentState,
  AgentStepResult,
  BrandConfig,
  Extraction,
  ExtractContext,
  Lang,
  NdrContext,
  Outcome,
  Phase,
  TmsAction,
} from "./types";

// Private, serializable state. Older conversations start with no failed PINs.
type ConversationState = AgentState & { pincodeFailures?: number };

const VALID_LANGS = new Set<Lang>(["en", "hinglish", "hi", "ta", "kn"]);
const FINISHED_BOOKING_OUTCOMES = new Set<Outcome>([
  "reattempt",
  "address_update",
  "prepaid",
  "rto",
]);

function resolveInitialLang(ndr: NdrContext, brand?: BrandConfig): Lang {
  if (ndr.preferredLanguage && VALID_LANGS.has(ndr.preferredLanguage)) {
    return ndr.preferredLanguage;
  }
  const brandLang = brand?.languages?.[0];
  if (brandLang && VALID_LANGS.has(brandLang)) {
    return brandLang;
  }
  return "en";
}

function initialPhaseForReason(ndr: NdrContext): {
  phase: Phase;
  refusalClarified: boolean;
} {
  switch (ndr.reasonCode) {
    case "CUSTOMER_NOT_REACHABLE":
    case "FUTURE_DELIVERY_REQUESTED":
      return { phase: "collect_slot", refusalClarified: false };
    case "ADDRESS_ISSUE":
      return { phase: "collect_address", refusalClarified: false };
    case "COD_NOT_READY":
      return { phase: "offer_prepaid", refusalClarified: false };
    case "CUSTOMER_REFUSED":
      // Opening message for CUSTOMER_REFUSED already clarifies once.
      return { phase: "clarify_refusal", refusalClarified: true };
  }
}

function openPhaseFromConfirm(phase: Phase): Phase {
  switch (phase) {
    case "confirm_slot":
      return "collect_slot";
    case "confirm_address":
      return "collect_address";
    case "confirm_prepaid":
      return "offer_prepaid";
    case "confirm_rto":
      return "clarify_refusal";
    default:
      return phase;
  }
}

function isActionAllowed(
  type: TmsAction["type"],
  brand?: BrandConfig,
): boolean {
  if (type === "opt_out") return true;
  if (!brand) return true;
  return brand.allowedActions.includes(type);
}

function outcomeForAction(type: TmsAction["type"]): Outcome {
  switch (type) {
    case "reattempt":
      return "reattempt";
    case "address":
      return "address_update";
    case "payment_mode":
      return "prepaid";
    case "rto":
      return "rto";
    case "opt_out":
      return "opt_out";
  }
}

function doneTextForAction(
  action: TmsAction,
  lang: Lang,
  tone: BrandConfig["tone"],
  today: string,
): string {
  switch (action.type) {
    case "reattempt":
      return reattemptDoneText(lang, action.date, action.slot, tone, today);
    case "address":
      return addressDoneText(lang, action, tone);
    case "payment_mode":
      return prepaidDoneText(lang, tone);
    case "rto":
      return rtoDoneText(lang, tone);
    case "opt_out":
      return optOutConfirmText(lang, tone);
  }
}

function readBackPendingText(
  pending: TmsAction,
  lang: Lang,
  ndr: NdrContext,
  tone: BrandConfig["tone"],
  today: string,
): string {
  switch (pending.type) {
    case "reattempt":
      return confirmReattemptText(lang, pending.date, pending.slot, tone, today);
    case "address":
      return confirmAddressText(lang, pending, tone);
    case "payment_mode":
      return confirmPrepaidText(lang, ndr.codAmount, tone);
    case "rto":
      return confirmRtoText(lang, ndr.awb, ndr.brand, tone);
    case "opt_out":
      return optOutConfirmText(lang, tone);
  }
}

// Keep only the masked text in state. A read-back includes data interpolated by
// the agent (notably the AWB and full address) that must not go to a provider.
function maskReply(text: string, ndr: NdrContext, pending?: TmsAction) {
  if (pending?.type === "address") {
    const { line1, landmark, city, pincode } = pending;
    text = text.replace(`${line1}, ${landmark}, ${city} - ${pincode}`, "[ADDRESS]");
  }
  if (ndr.awb) text = text.replaceAll(ndr.awb, "[AWB]");
  return maskPIIWithMap(text, ndr.firstName).masked;
}

function describeRequest(state: AgentState) {
  const action = state.pending;
  if (action?.type === "reattempt") return `deliver ${action.date} ${action.slot}`;
  if (action?.type === "address") return "save new address";
  if (action?.type === "payment_mode") return "switch COD to prepaid";
  if (action?.type === "rto") return "cancel and return to seller";
  if (state.slotDraft) return `deliver ${state.slotDraft.date ?? "day unknown"} ${state.slotDraft.slot ?? "slot unknown"}`;
}

function extractionContext(state: AgentState, ndr: NdrContext, today: string): ExtractContext {
  const ctx: ExtractContext = { phase: state.phase, lang: state.lang, reasonCode: ndr.reasonCode, today };
  // Keep dialogue out of generic logs and object spreads. The prompt explicitly
  // selects these optional fields, leaving the serialized metadata unchanged.
  const lastAgentMessage = state.reminderSent && state.turns === 0
    ? maskReply(reminderText(state, ndr), ndr)
    : state.lastAgentMessage;
  Object.defineProperties(ctx, {
    lastAgentMessage: { value: lastAgentMessage },
    pendingRequest: { value: describeRequest(state) },
    missingAddressFields: { value: state.phase === "collect_address" ? missingFields(state.collected) : undefined },
  });
  return ctx;
}

function scheduleChoice(masked: string, extraction: Extraction, now: Date, state: AgentState) {
  const localDay = parseDayWord(masked);
  const day = hasSchedule(localDay) ? localDay : extraction;
  const previous = state.phase === "confirm_slot" && state.pending?.type === "reattempt"
    ? state.pending : state.slotDraft;
  const slot = parseTimeSlot(masked) ?? extraction.slot ?? previous?.slot;
  const resolved = resolveReattemptDate(day, now)
    ?? (previous?.date ? validateReattemptDate(previous.date, now) : null);
  return { date: resolved?.date, error: resolved?.reason, slot };
}

export function openingMessage(
  ndr: NdrContext,
  brand?: BrandConfig,
): { state: AgentState; replies: string[] } {
  const lang = resolveInitialLang(ndr, brand);
  const { phase, refusalClarified } = initialPhaseForReason(ndr);
  const message = openingText(ndr, lang, brand);
  const state: AgentState = {
    lastAgentMessage: maskReply(message, ndr),
    phase,
    lang,
    collected: {},
    refusalClarified,
    unclearCount: 0,
    reminderSent: false,
    optedOut: false,
    turns: 0,
  };
  return {
    state,
    replies: [message],
  };
}

export function reminderMessage(state: AgentState, ndr: NdrContext): string {
  return reminderText(state, ndr);
}

export function writeFailedMessage(lang: Lang): string {
  return writeFailedText(lang);
}

export async function agentStep(
  state: AgentState,
  ndr: NdrContext,
  customerText: string,
  deps: AgentDeps,
): Promise<AgentStepResult> {
  if (state.optedOut) return { state, replies: [], actions: [] };
  const now = deps.now();
  const today = formatIstDate(now);
  const tone = deps.brand?.tone ?? "friendly";
  const turns = state.turns + 1;
  const localLang = detectLanguage(customerText, state.lang);

  // An explicit opt-out bypasses extraction, even after a handoff or booking.
  if (isExplicitStop(customerText)) {
    return {
      state: {
        ...state, turns, lang: localLang, phase: "closed", optedOut: true, outcome: "opt_out",
        pending: undefined, slotDraft: undefined, unclearCount: 0, blockedConfirmations: 0,
      },
      replies: [optOutConfirmText(localLang, tone)],
      actions: [{ type: "opt_out" }],
    };
  }
  if (state.phase === "closed" || state.phase === "handed_off") {
    const closed = { ...state, turns, lang: localLang };
    if (state.phase === "closed" && state.outcome && FINISHED_BOOKING_OUTCOMES.has(state.outcome)
        && isClosedBookingChangeRequest(customerText)) {
      return {
        state: { ...closed, phase: "handed_off", outcome: "handoff" },
        replies: [closedBookingChangeText(localLang, tone)],
        actions: [],
      };
    }
    return { state: closed, replies: [], actions: [] };
  }

  const { masked, houseOriginals } = maskPIIWithMap(customerText, ndr.firstName);
  const context = extractionContext(state, ndr, today);
  const model = await deps.extract(masked, context);
  // A model alone cannot opt a customer out.
  const fallback = extractKeywords(masked, context, false);
  const proposal = model.intent === "stop" ? extractKeywords(masked, context) : model;
  let extracted = reconcileIntent(proposal, fallback, masked);
  const lang = VALID_LANGS.has(proposal.language) ? proposal.language : state.lang;
  const dates = getAllowedReattemptDates(now);
  const pending = state.phase.startsWith("confirm_") ? state.pending : undefined;
  const base: ConversationState = {
    ...state, turns, lang, pending: undefined, slotDraft: undefined, unclearCount: 0, blockedConfirmations: 0,
  };

  function reply(phase: Phase, message: string, changes: Partial<AgentState> = {}): AgentStepResult {
    const next = { ...base, phase, ...changes };
    next.lastAgentMessage = maskReply(message, ndr, next.pending);
    return { state: next, replies: [message], actions: [], usage: model.usage };
  }

  function handoff(unclearCount = 0) {
    return reply("handed_off", handoffText(lang, tone), { outcome: "handoff", unclearCount });
  }

  function readBack(action: TmsAction) {
    return readBackPendingText(action, lang, ndr, tone, today);
  }

  function commit(action: TmsAction) {
    if (!isActionAllowed(action.type, deps.brand)) return handoff();
    // IST midnight can invalidate an earlier read-back.
    if (action.type === "reattempt") {
      const check = validateReattemptDate(action.date, now);
      if (!check.valid) {
        return reply("collect_slot", invalidDateText(lang, check.reason ?? "past", dates, tone, today));
      }
    }
    const result = reply("closed", doneTextForAction(action, lang, tone, today), {
      outcome: outcomeForAction(action.type),
    });
    result.actions = [action];
    return result;
  }

  function askForSlot(changes: Partial<AgentState> = {}) {
    return reply("collect_slot", askSlotText(lang, dates, tone, today), changes);
  }

  const keep = { pending, slotDraft: state.slotDraft, blockedConfirmations: state.blockedConfirmations };
  function unclear(message: string) {
    const unclearCount = state.unclearCount + 1;
    if (unclearCount >= 2) return handoff(unclearCount);
    return reply(state.phase, message, { ...keep, unclearCount });
  }

  function repeat(action: TmsAction) {
    // Only count blocked confirmations. Answering a question about the plan
    // or supplying the same field twice should not consume a try.
    const blocked = model.intent === "confirm_yes";
    const count = (state.blockedConfirmations ?? 0) + (blocked ? 1 : 0);
    if (count >= 3) return handoff();
    const message = blocked && count === 2 ? simpleConfirmationText(lang) : readBack(action);
    return reply(state.phase, message, { pending: action, blockedConfirmations: count });
  }

  // Extract the request independently of any yes. Use the same cleaned fields
  // for both the consent comparison and the next read-back.
  const incoming = reconcileAddress(proposal, fallback, masked, houseOriginals);
  const hasAddress = Object.keys(incoming).length > 0;
  const withdrawing = isCancelWithdrawal(customerText, state.phase) || isDeclinePrepaid(customerText);
  // Use the customer's words even when the model mistakes a withdrawal
  // for an interruption or an agreement with the return.
  if (pending?.type === "rto" && withdrawing) extracted = fallback;

  const text = normalize(customerText);
  const collectingAddress = state.phase === "collect_address";
  if (collectingAddress && base.pincodeFailures === 2 && !hasNegation(text)
      && !fallback.pincode && !fallback.line1 && !fallback.landmark) {
    if (callbackRequest.test(text)) return handoff();
    if (differentAddress.test(text)) {
      return reply("collect_address", askAddressMissingText(lang, missingFields({}), tone), { collected: {} });
    }
  }

  // An explicit return to the saved address withdraws any pending edit.
  if ((collectingAddress || pending?.type === "address") && keepsOriginalAddress(customerText, collectingAddress)
      && !fallback.pincode && !houseOriginals.length
      && !["refuse", "not_ordered", "abuse", "off_topic"].includes(fallback.intent)) {
    return askForSlot({ collected: {} });
  }

  const leadingYes = openingYes.test(text);
  const restatement = (pending?.type === "reattempt" && proposal.intent === "provide_slot")
    || (pending?.type === "address" && proposal.intent === "provide_address")
    || (pending?.type === "payment_mode" && proposal.intent === "want_prepaid");
  const interruption = ["abuse", "refund_or_discount", "off_topic", "question"].includes(extracted.intent);
  const candidate = !interruption && (proposal.intent === "confirm_yes" || leadingYes || restatement);
  const { date, weekday, dayOffset, slot } = proposal;
  const details = { date, weekday, dayOffset, slot, ...incoming };
  const consent = pending && !withdrawing && (pending.type === "rto" || candidate)
    ? checkExplicitConsent(customerText, pending, now, details) : undefined;

  // Re-read an ambiguous return once, regardless of the model label. Keep
  // withdrawals, explicit interruptions and new plans on their own paths.
  const ambiguous = fallback.intent === "unclear" || fallback.intent === "question";
  // A wrong contact can trigger "not_ordered" without denying ownership.
  const unresolved = ambiguous || (fallback.intent === "not_ordered" && consent?.reason === "not_affirmative");
  if (pending?.type === "rto" && consent && !consent.allowed && unresolved && !hasAddress && !hasSchedule(details)) {
    return unclear(readBack(pending));
  }

  if (pending && consent && !interruption) {
    if (consent.allowed) return commit(pending);
    if (ambiguous) {
      // The model may have understood a correction in words unknown to the fallback.
      if (hasAddress) {
        extracted = { ...model, intent: "provide_address" };
      } else if (hasSchedule(details)) {
        extracted = { ...model, intent: "provide_slot" };
      } else {
        return repeat(pending);
      }
    } else if (fallback.intent === "provide_slot") {
      // scheduleChoice prefers local mentions and retains any model-only field.
      extracted = { ...extracted, intent: "provide_slot" };
    } else {
      extracted = fallback;
    }
  }

  if (extracted.intent === "abuse") {
    return reply("closed", politeCloseAbuseText(lang, tone), { outcome: "close_politely" });
  }
  if (extracted.intent === "refund_or_discount" || extracted.intent === "off_topic") {
    const phase = openPhaseFromConfirm(state.phase);
    const message = extracted.intent === "off_topic" ? redirectOffTopicText(lang, phase, tone) : noPromiseText(lang, tone);
    return reply(phase, message);
  }

  if (withdrawing) {
    // Never let a model mistake "don't cancel" or "cash only" for consent.
    const schedule = { ...parseDayWord(masked), slot: parseTimeSlot(masked) };
    if (!hasSchedule(schedule)) return askForSlot();
    extracted = { intent: "provide_slot", language: lang, ...schedule };
  }

  if (extracted.intent === "confirm_no" && (pending || state.phase === "offer_prepaid")) {
    if (pending?.type === "address") {
      return reply("collect_address", askAddressMissingText(lang, missingFields({}), tone), { collected: {} });
    }
    return askForSlot();
  }

  if (extracted.intent === "refuse" || extracted.intent === "not_ordered") {
    if (!state.refusalClarified) {
      return reply("clarify_refusal", clarifyRefusalText(lang, ndr, tone), { refusalClarified: true });
    }
    if (!isActionAllowed("rto", deps.brand)) return handoff();
    if (pending?.type === "rto") return repeat(pending);
    const reason = extracted.intent === "not_ordered" ? "Customer reported order was not placed" : "Customer refused delivery";
    const action: TmsAction = { type: "rto", reason };
    return reply("confirm_rto", readBack(action), { pending: action });
  }

  if (extracted.intent === "want_prepaid" || (state.phase === "offer_prepaid" && extracted.intent === "confirm_yes")) {
    if (!isActionAllowed("payment_mode", deps.brand)) return handoff();
    if (pending?.type === "payment_mode") return repeat(pending);
    const action: TmsAction = { type: "payment_mode", mode: "prepaid" };
    return reply("confirm_prepaid", readBack(action), { pending: action });
  }

  if (extracted.intent === "provide_address" ||
      (state.phase === "collect_address" && /\[(?:PHONE|EMAIL)\]/.test(masked))) {
    if (!isActionAllowed("address", deps.brand)) return handoff();
    if (pending?.type === "address" && !hasAddress) {
      // An address change without replacement fields cannot reconfirm the old address.
      return reply("collect_address", askAddressMissingText(lang, missingFields({}), tone), { collected: {} });
    }
    const previous = pending?.type === "address"
      ? { line1: pending.line1, landmark: pending.landmark, city: pending.city, pincode: pending.pincode }
      : state.collected;
    const collected = { ...previous, ...incoming };
    if (incoming.pincode) {
      const pin = incoming.pincode;
      const malformed = !/^\d{6}$/.test(pin);
      const check = malformed ? undefined : await deps.checkPincode(pin);
      if (!check?.serviceable || check.valid === false) {
        delete collected.pincode;
        if (!malformed && !check) return reply("collect_address", pincodeRetryText[lang], { collected });
        base.pincodeFailures = (base.pincodeFailures ?? 0) + 1;
        if (base.pincodeFailures >= 3) return handoff();
        const prompt = base.pincodeFailures === 2
          ? pincodeChoicesText[lang] : pincodeNotServedText(lang, pin, malformed || check?.valid === false, tone);
        return reply("collect_address", prompt, { collected });
      }
      delete base.pincodeFailures;
    }
    const { line1, landmark, pincode } = collected;
    // A new pincode can move the parcel to another city than the failed attempt.
    const city = incoming.city ?? cityForPincode(pincode) ?? collected.city ?? ndr.city;
    if (!line1 || !landmark || !pincode) {
      return reply("collect_address", askAddressMissingText(lang, missingFields(collected), tone), { collected });
    }
    if (pending?.type === "address" && pending.line1 === line1 && pending.landmark === landmark
        && pending.city === city && pending.pincode === pincode) return repeat(pending);
    const action: TmsAction = { type: "address", line1, landmark, city, pincode };
    return reply("confirm_address", readBack(action), { pending: action, collected });
  }

  if (extracted.intent === "provide_slot" ||
      (extracted.intent === "confirm_yes" && (state.phase === "collect_slot" || state.phase === "clarify_refusal"))) {
    if (!isActionAllowed("reattempt", deps.brand)) return handoff();
    const { date, slot, error } = scheduleChoice(masked, extracted, now, state);
    if (error) {
      return reply("collect_slot", invalidDateText(lang, error, dates, tone, today), { slotDraft: { slot } });
    }
    if (date && slot) {
      if (pending?.type === "reattempt" && pending.date === date && pending.slot === slot) return repeat(pending);
      const action: TmsAction = { type: "reattempt", date, slot };
      return reply("confirm_slot", readBack(action), { pending: action });
    }
    if (date) return reply("collect_slot", askSlotOnlyText(lang, date, tone, today), { slotDraft: { date } });
    if (slot) return reply("collect_slot", askDayOnlyText(lang, slot, dates, tone, today), { slotDraft: { slot } });
    return askForSlot();
  }

  if (pending) {
    const reason = checkExplicitConsent(customerText, pending, now).reason;
    if (extracted.intent === "question" || reason === "wait" || reason === "hedge" || reason === "negation") {
      return repeat(pending);
    }
  }
  if (extracted.intent === "question") return reply(state.phase, redirectOffTopicText(lang, state.phase, tone), keep);
  return unclear(unclearReaskText(lang, state.phase, tone));
}

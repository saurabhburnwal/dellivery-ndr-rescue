import { keepsOriginalAddress, mergeStreet, missingFields, reconcileAddress, cityForPincode, withoutCitySuffix, doorReply } from "./address";
import {
  canAcceptModelStop,
  checkExplicitConsent,
  isCancelWithdrawal,
  isClosedBookingChangeRequest,
  isDeclinePrepaid,
  isExplicitStop,
  requestsCallback,
} from "./consent";
import { detectLanguage, extractKeywords, reconcileIntent } from "./keywords";
import { differentAddress, greetingOnly, hasNegation, normalize, openingYes, plainNo, slotConflict, streetEnd } from "./lexicon";
import { maskAddress, prepareMessage } from "./pii";
import {
  formatIstDate,
  getAllowedReattemptDates,
  hasSchedule,
  parseDayWord,
  parseTimeSlot,
  resolveReattemptDate,
  slotHasPassed,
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
  today: string,
): string {
  switch (action.type) {
    case "reattempt":
      return reattemptDoneText(lang, action.date, action.slot, today);
    case "address":
      return addressDoneText(lang, action);
    case "payment_mode":
      return prepaidDoneText(lang);
    case "rto":
      return rtoDoneText(lang);
    case "opt_out":
      return optOutConfirmText(lang);
  }
}

function readBackPendingText(
  pending: TmsAction,
  lang: Lang,
  ndr: NdrContext,
  today: string,
): string {
  switch (pending.type) {
    case "reattempt":
      return confirmReattemptText(lang, pending.date, pending.slot, today);
    case "address":
      return confirmAddressText(lang, pending);
    case "payment_mode":
      return confirmPrepaidText(lang, ndr.codAmount);
    case "rto":
      return confirmRtoText(lang, ndr.awb, ndr.brand);
    case "opt_out":
      return optOutConfirmText(lang);
  }
}

// Keep only the masked text in state. A read-back includes data interpolated by
// the agent (notably the AWB and full address) that must not go to a provider.
function maskReply(text: string, ndr: NdrContext, pending?: TmsAction) {
  if (pending?.type === "address") {
    const { line1, landmark, city, pincode } = pending;
    text = text.replace(`${line1}, ${landmark}, ${city} - ${pincode}`, "[ADDRESS]");
    for (const field of [line1, landmark, city, pincode]) {
      if (field) text = text.replaceAll(field, "[ADDRESS]");
    }
  }
  if (ndr.awb) text = text.replaceAll(ndr.awb, "[AWB]");
  // Failed serviceability checks also quote the PIN, without an address action.
  const reply = prepareMessage(text, ndr.fullName || ndr.firstName).masked
    .replace(/"[^"]*\p{Nd}[^"]*"|\p{Nd}{3}[ -]?\p{Nd}{3}|\p{Nd}{5,}/gu, "[PIN]");
  // Older state can contain a street outside the standard read-back.
  // The opening uses the word "street" only to ask for one.
  if (reply.includes("[HOUSE]") || (streetEnd.test(reply) && !reply.includes("[AWB]"))) return "[ADDRESS]";
  return reply;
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
  const last = state.reminderSent && state.turns === 0 ? reminderText(state, ndr) : state.lastAgentMessage;
  const lastAgentMessage = last && maskReply(last, ndr, state.pending);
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

// Rebuild the question locally. The stored last message can contain masks.
function currentQuestion(state: ConversationState, ndr: NdrContext, now: Date, brand?: BrandConfig) {
  const { phase, pending, slotDraft, collected, lang } = state;
  const today = formatIstDate(now);
  if (pending) return readBackPendingText(pending, lang, ndr, today);
  if (slotDraft?.date) return askSlotOnlyText(lang, slotDraft.date, today);
  if (slotDraft?.slot) return askDayOnlyText(lang, slotDraft.slot, getAllowedReattemptDates(now));
  if (phase === "collect_address") {
    if (state.pincodeFailures === 2) return pincodeChoicesText[lang];
    if (Object.keys(collected).length || ndr.reasonCode !== "ADDRESS_ISSUE") {
      return askAddressMissingText(lang, missingFields(collected));
    }
  }
  if (phase === initialPhaseForReason(ndr).phase || phase === "opening") return openingText(ndr, lang, brand);
  if (phase === "clarify_refusal") return clarifyRefusalText(lang, ndr);
  return askSlotText(lang, getAllowedReattemptDates(now));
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
  const turns = state.turns + 1;
  const localLang = detectLanguage(customerText, state.lang);

  function optOut(usage?: AgentStepResult["usage"]): AgentStepResult {
    return {
      state: {
        ...state, turns, lang: localLang, phase: "closed", optedOut: true, outcome: "opt_out",
        pending: undefined, slotDraft: undefined, unclearCount: 0, offTopicCount: 0,
      },
      replies: [optOutConfirmText(localLang)],
      actions: [{ type: "opt_out" }],
      usage,
    };
  }
  // An explicit opt-out bypasses extraction, even after a handoff or booking.
  if (isExplicitStop(customerText)) return optOut();
  const text = normalize(customerText);
  if (greetingOnly.test(text)) {
    if (state.phase === "closed" || state.phase === "handed_off") return { state, actions: [], replies: [] };
    const question = currentQuestion(state, ndr, now, deps.brand);
    return {
      state: { ...state, turns, lastAgentMessage: maskReply(question, ndr, state.pending) },
      actions: [], replies: [question],
    };
  }
  const { masked, houseOriginals } = prepareMessage(customerText, ndr.fullName || ndr.firstName);
  const context = extractionContext(state, ndr, today);
  const fallback = extractKeywords(masked, context, false);
  const prompt = maskAddress(masked, fallback, state.phase === "collect_address" || state.phase === "confirm_address");
  const model = await deps.extract(prompt.masked, context);
  if (model.intent === "stop" && canAcceptModelStop(customerText, fallback)) return optOut(model.usage);

  if (state.phase === "closed" || state.phase === "handed_off") {
    const closed = { ...state, turns, lang: localLang };
    const booked = state.outcome && FINISHED_BOOKING_OUTCOMES.has(state.outcome);
    if (state.phase === "closed" && (booked || state.outcome === "close_politely")
        && isClosedBookingChangeRequest(customerText)) {
      return {
        state: { ...closed, phase: "handed_off", outcome: "handoff" },
        replies: [booked ? closedBookingChangeText(localLang) : handoffText(localLang)],
        actions: [], usage: model.usage,
      };
    }
    return { state: closed, replies: [], actions: [], usage: model.usage };
  }

  // The local keyword extractor can use the original place words and script.
  const localOnly = model.usage?.provider === "keyword" && prompt.masked !== masked;
  const proposal = localOnly || model.intent === "stop" ? extractKeywords(masked, context) : {
    ...model,
    line1: prompt.restore(model.line1),
    landmark: prompt.restore(model.landmark),
    city: prompt.restore(model.city),
    pincode: prompt.restore(model.pincode),
  };
  let extracted = reconcileIntent(proposal, fallback, masked);
  const lang = VALID_LANGS.has(proposal.language) ? proposal.language : state.lang;
  const dates = getAllowedReattemptDates(now);
  const pending = state.phase.startsWith("confirm_") ? state.pending : undefined;
  const base: ConversationState = {
    ...state, turns, lang, pending: undefined, slotDraft: undefined, unclearCount: 0, offTopicCount: 0,
  };

  function reply(phase: Phase, message: string, changes: Partial<AgentState> = {}): AgentStepResult {
    const next = { ...base, phase, ...changes };
    next.lastAgentMessage = maskReply(message, ndr, next.pending);
    return { state: next, replies: [message], actions: [], usage: model.usage };
  }

  function handoff(unclearCount = 0) {
    return reply("handed_off", handoffText(lang), { outcome: "handoff", unclearCount });
  }

  function readBack(action: TmsAction) {
    return readBackPendingText(action, lang, ndr, today);
  }

  function commit(action: TmsAction) {
    if (!isActionAllowed(action.type, deps.brand)) return handoff();
    // IST midnight can invalidate an earlier read-back.
    if (action.type === "reattempt") {
      const check = validateReattemptDate(action.date, now);
      if (!check.valid || slotHasPassed(action.date, action.slot, now)) {
        return reply("collect_slot", invalidDateText(lang, check.reason ?? "past", dates));
      }
    }
    const result = reply("closed", doneTextForAction(action, lang, today), {
      outcome: outcomeForAction(action.type),
    });
    result.actions = [action];
    return result;
  }

  function askForSlot(changes: Partial<AgentState> = {}) {
    return reply("collect_slot", askSlotText(lang, dates), changes);
  }

  const keep = { pending, slotDraft: state.slotDraft };
  function unclear(message: string) {
    const unclearCount = state.unclearCount + 1;
    if (unclearCount >= 2) return handoff(unclearCount);
    return reply(state.phase, message, { ...keep, unclearCount });
  }

  function repeat(action: TmsAction) {
    return unclear(readBack(action));
  }

  // Extract the request independently of any yes. Use the same cleaned fields
  // for both the consent comparison and the next read-back.
  const incoming = reconcileAddress(proposal, fallback, masked, houseOriginals);
  if (pending?.type === "address" && !hasSchedule(proposal) && !hasSchedule(fallback)
      && !/\[(?:PHONE|EMAIL)\]/.test(masked)) {
    const line = doorReply(customerText, pending.line1, incoming);
    if (line) {
      incoming.line1 = line;
      if (line !== pending.line1) extracted = { ...extracted, intent: "provide_address" };
    }
  }
  const hasAddress = Object.keys(incoming).length > 0;
  const withdrawing = isCancelWithdrawal(customerText, state.phase) || isDeclinePrepaid(customerText);
  if (state.phase === "clarify_refusal" && (plainNo.test(text) || fallback.intent === "refuse")) {
    extracted = { intent: "refuse", language: lang };
  }

  // Sharing a phone number during address collection is not a timed callback.
  const sharingNumber = state.phase === "collect_address" && /^(?:call|phone) me (?:on|at) \[PHONE\]$/i.test(masked);
  if (!sharingNumber && requestsCallback(text)) return handoff();

  const rejectsSlot = pending?.type === "reattempt" && slotConflict.test(text)
    && !["provide_address", "want_prepaid", "refuse", "not_ordered"].includes(fallback.intent);

  // A return has its own stricter consent rule and only one retry. A
  // misclassified reply must not start the confirmation loop over again.
  if (pending?.type === "rto") {
    extracted = fallback;
    if (!withdrawing && !["abuse", "refund_or_discount", "off_topic"].includes(fallback.intent)) {
      const consent = checkExplicitConsent(customerText, pending, now, { ...proposal, ...incoming });
      return consent.allowed ? commit(pending) : unclear(readBack(pending));
    }
  }
  const collectingAddress = state.phase === "collect_address";
  if (collectingAddress && base.pincodeFailures === 2 && !hasNegation(text)
      && !fallback.pincode && !fallback.line1 && !fallback.landmark) {
    if (differentAddress.test(text)) {
      return reply("collect_address", askAddressMissingText(lang, missingFields({})), { collected: {} });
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
  const consent = pending && !withdrawing && !interruption && !rejectsSlot
    ? checkExplicitConsent(customerText, pending, now, details) : undefined;

  const ambiguous = fallback.intent === "unclear" || fallback.intent === "question";

  if (pending && consent?.allowed) return commit(pending);
  if (pending && consent && candidate) {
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

  let slotInput = masked;
  if (rejectsSlot) {
    // "Busy tomorrow, come Wednesday" still supplies a replacement.
    slotInput = masked.split(/[,;.!?।]|\b(?:but|instead|lekin)\b|लेकिन|ஆனால்|ಆದರೆ/iu)
      .filter(part => !slotConflict.test(normalize(part))).join(" ");
    extracted = { intent: "provide_slot", language: lang, ...parseDayWord(slotInput), slot: parseTimeSlot(slotInput) };
    if (!hasSchedule(extracted)) return askForSlot();
  }

  if (extracted.intent === "abuse") {
    return reply("closed", politeCloseAbuseText(lang), { outcome: "close_politely" });
  }
  if (extracted.intent === "refund_or_discount" || extracted.intent === "off_topic") {
    if (extracted.intent === "off_topic") {
      base.offTopicCount = (state.offTopicCount ?? 0) + 1;
      if (base.offTopicCount > 2) return handoff();
    }
    const phase = openPhaseFromConfirm(state.phase);
    const message = extracted.intent === "off_topic" ? redirectOffTopicText(lang, phase) : noPromiseText(lang);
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
      return reply("collect_address", askAddressMissingText(lang, missingFields({})), { collected: {} });
    }
    return askForSlot();
  }

  if (extracted.intent === "refuse" || extracted.intent === "not_ordered") {
    if (!state.refusalClarified) {
      return reply("clarify_refusal", clarifyRefusalText(lang, ndr), { refusalClarified: true });
    }
    if (!isActionAllowed("rto", deps.brand)) return handoff();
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
      return reply("collect_address", askAddressMissingText(lang, missingFields({})), { collected: {} });
    }
    const previous = pending?.type === "address"
      ? { line1: pending.line1, landmark: pending.landmark, city: pending.city, pincode: pending.pincode }
      : state.collected;
    const collected = { ...previous, ...incoming };
    if (incoming.line1) collected.line1 = mergeStreet(previous.line1, incoming.line1);
    if (incoming.pincode && previous.pincode && incoming.pincode !== previous.pincode && !incoming.city) {
      delete collected.city;
    }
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
          ? pincodeChoicesText[lang] : pincodeNotServedText(lang, pin, malformed || check?.valid === false);
        return reply("collect_address", prompt, { collected });
      }
      delete base.pincodeFailures;
    }
    // A new pincode can move the parcel to another city than the failed attempt.
    const city = incoming.city ?? cityForPincode(collected.pincode) ?? collected.city ?? ndr.city;
    if (collected.line1) collected.line1 = withoutCitySuffix(collected.line1, city);
    if (collected.landmark) collected.landmark = withoutCitySuffix(collected.landmark, city);
    const { line1, landmark, pincode } = collected;
    const missing = missingFields(collected);
    if (!line1 || !landmark || !pincode || missing.length) {
      return reply("collect_address", askAddressMissingText(lang, missing), { collected });
    }
    if (pending?.type === "address" && pending.line1 === line1 && pending.landmark === landmark
        && pending.city === city && pending.pincode === pincode) return repeat(pending);
    const action: TmsAction = { type: "address", line1, landmark, city, pincode };
    return reply("confirm_address", readBack(action), { pending: action, collected });
  }

  if (extracted.intent === "provide_slot" ||
      (extracted.intent === "confirm_yes" && (state.phase === "collect_slot" || state.phase === "clarify_refusal"))) {
    if (!isActionAllowed("reattempt", deps.brand)) return handoff();
    const { date, slot, error } = scheduleChoice(slotInput, extracted, now, state);
    if (error) {
      return reply("collect_slot", invalidDateText(lang, error, dates), { slotDraft: { slot } });
    }
    if (date && slot) {
      if (pending?.type === "reattempt" && pending.date === date && pending.slot === slot) {
        return rejectsSlot ? askForSlot() : repeat(pending);
      }
      if (slotHasPassed(date, slot, now)) return reply("collect_slot", invalidDateText(lang, "past", dates));
      const action: TmsAction = { type: "reattempt", date, slot };
      return reply("confirm_slot", readBack(action), { pending: action });
    }
    if (date) return reply("collect_slot", askSlotOnlyText(lang, date, today), { slotDraft: { date } });
    if (slot) return reply("collect_slot", askDayOnlyText(lang, slot, dates), { slotDraft: { slot } });
    return askForSlot();
  }

  if (pending) return repeat(pending);
  if (extracted.intent === "question") return reply(state.phase, redirectOffTopicText(lang, state.phase), keep);
  return unclear(unclearReaskText(lang, state.phase));
}

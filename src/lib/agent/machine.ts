import {
  checkExplicitConsent,
  checkRtoInsistence,
  isCancelWithdrawal,
  isClosedBookingChangeRequest,
  isDeclinePrepaid,
  isExplicitStop,
  isGratitudeOrAck,
} from "./consent";
import { detectLanguage, extractKeywords } from "./keywords";
import { containsMaskedToken, maskPIIWithMap, unmaskHouseSequence } from "./pii";
import {
  formatIstDate,
  getAllowedReattemptDates,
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
  pincodeNotServedText,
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
  Lang,
  LlmUsage,
  NdrContext,
  Outcome,
  Phase,
  Slot,
  TmsAction,
} from "./types";

const DRAFT_NEED_SLOT = "__draft_need_slot__";
const DRAFT_NEED_DATE = "__draft_need_date__";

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

function handoffResult(
  nextBase: AgentState,
  lang: Lang,
  tone: BrandConfig["tone"],
  usage?: LlmUsage,
  unclearCount = 0,
): AgentStepResult {
  return {
    state: {
      ...nextBase,
      phase: "handed_off",
      outcome: "handoff",
      pending: undefined,
      unclearCount,
    },
    replies: [handoffText(lang, tone)],
    actions: [],
    usage,
  };
}

function commitPendingAction(
  nextBase: AgentState,
  pending: TmsAction,
  lang: Lang,
  tone: BrandConfig["tone"],
  today: string,
  now: Date,
  allowedDates: string[],
  brand?: BrandConfig,
  usage?: LlmUsage,
): AgentStepResult {
  // Re-check date policy at confirmation time (catches IST midnight rollover).
  if (pending.type === "reattempt") {
    const check = validateReattemptDate(pending.date, now);
    if (!check.valid) {
      return {
        state: {
          ...nextBase,
          phase: "collect_slot",
          pending: undefined,
          unclearCount: 0,
        },
        replies: [
          invalidDateText(lang, check.reason ?? "past", allowedDates, tone, today),
        ],
        actions: [],
        usage,
      };
    }
  }

  if (!isActionAllowed(pending.type, brand)) {
    return handoffResult(nextBase, lang, tone, usage);
  }

  return {
    state: {
      ...nextBase,
      phase: "closed",
      outcome: outcomeForAction(pending.type),
      pending: undefined,
      unclearCount: 0,
    },
    replies: [doneTextForAction(pending, lang, tone, today)],
    actions: [pending],
    usage,
  };
}

function handleConfirmNo(
  state: AgentState,
  nextBase: AgentState,
  lang: Lang,
  allowedDates: string[],
  tone: BrandConfig["tone"],
  today: string,
  usage?: LlmUsage,
): AgentStepResult {
  if (state.phase === "confirm_address") {
    return {
      state: {
        ...nextBase,
        phase: "collect_address",
        pending: undefined,
        collected: {},
        unclearCount: 0,
      },
      replies: [askAddressMissingText(lang, ["line1", "landmark", "pincode"], tone)],
      actions: [],
      usage,
    };
  }
  return {
    state: {
      ...nextBase,
      phase: "collect_slot",
      pending: undefined,
      unclearCount: 0,
    },
    replies: [askSlotText(lang, allowedDates, tone, today)],
    actions: [],
    usage,
  };
}

function handleSlotCollection(
  state: AgentState,
  nextBase: AgentState,
  extracted: Extraction,
  masked: string,
  lang: Lang,
  now: Date,
  today: string,
  allowedDates: string[],
  tone: BrandConfig["tone"],
  brand?: BrandConfig,
  usage?: LlmUsage,
): AgentStepResult {
  if (!isActionAllowed("reattempt", brand)) {
    return handoffResult(nextBase, lang, tone, usage);
  }

  // Deterministic date/time rules in code take priority over LLM guesses.
  const localDay = parseDayWord(masked);
  const localSlot = parseTimeSlot(masked);
  const hasLocalDay =
    localDay.date !== undefined ||
    localDay.dayOffset !== undefined ||
    localDay.weekday !== undefined;

  const dayInput = hasLocalDay
    ? localDay
    : {
        date: extracted.date,
        dayOffset: extracted.dayOffset,
        weekday: extracted.weekday,
      };
  const slotInput: Slot | undefined = localSlot ?? extracted.slot;

  // Recover any partial draft from a prior collect_slot turn.
  let draftDate: string | undefined;
  let draftSlot: Slot | undefined;
  if (state.phase === "collect_slot" && state.pending?.type === "reattempt") {
    if (state.pending.note === DRAFT_NEED_SLOT && state.pending.date) {
      draftDate = state.pending.date;
    } else if (state.pending.note === DRAFT_NEED_DATE) {
      draftSlot = state.pending.slot;
    }
  }

  const resolvedDate = resolveReattemptDate(dayInput, now);
  if (resolvedDate && !resolvedDate.valid) {
    const nextSlot = slotInput ?? draftSlot;
    const draftPending: TmsAction | undefined = nextSlot
      ? { type: "reattempt", date: "", slot: nextSlot, note: DRAFT_NEED_DATE }
      : undefined;
    return {
      state: {
        ...nextBase,
        phase: "collect_slot",
        pending: draftPending,
        unclearCount: 0,
      },
      replies: [
        invalidDateText(lang, resolvedDate.reason ?? "too_far", allowedDates, tone, today),
      ],
      actions: [],
      usage,
    };
  }

  // Re-check a previously drafted date in case IST midnight passed before the slot arrived.
  if (!resolvedDate && draftDate) {
    const draftCheck = validateReattemptDate(draftDate, now);
    if (!draftCheck.valid) {
      const nextSlot = slotInput ?? draftSlot;
      const draftPending: TmsAction | undefined = nextSlot
        ? { type: "reattempt", date: "", slot: nextSlot, note: DRAFT_NEED_DATE }
        : undefined;
      return {
        state: {
          ...nextBase,
          phase: "collect_slot",
          pending: draftPending,
          unclearCount: 0,
        },
        replies: [
          invalidDateText(lang, draftCheck.reason ?? "past", allowedDates, tone, today),
        ],
        actions: [],
        usage,
      };
    }
  }

  const finalDate = resolvedDate?.date ?? draftDate;
  const finalSlot = slotInput ?? draftSlot;

  if (finalDate && finalSlot) {
    const pending: TmsAction = {
      type: "reattempt",
      date: finalDate,
      slot: finalSlot,
    };
    return {
      state: {
        ...nextBase,
        phase: "confirm_slot",
        pending,
        unclearCount: 0,
      },
      replies: [confirmReattemptText(lang, finalDate, finalSlot, tone, today)],
      actions: [],
      usage,
    };
  }

  if (finalDate && !finalSlot) {
    return {
      state: {
        ...nextBase,
        phase: "collect_slot",
        pending: {
          type: "reattempt",
          date: finalDate,
          slot: "morning",
          note: DRAFT_NEED_SLOT,
        },
        unclearCount: 0,
      },
      replies: [askSlotOnlyText(lang, finalDate, tone, today)],
      actions: [],
      usage,
    };
  }

  if (!finalDate && finalSlot) {
    return {
      state: {
        ...nextBase,
        phase: "collect_slot",
        pending: {
          type: "reattempt",
          date: "",
          slot: finalSlot,
          note: DRAFT_NEED_DATE,
        },
        unclearCount: 0,
      },
      replies: [askDayOnlyText(lang, finalSlot, allowedDates, tone, today)],
      actions: [],
      usage,
    };
  }

  return {
    state: {
      ...nextBase,
      phase: "collect_slot",
      pending: undefined,
      unclearCount: 0,
    },
    replies: [askSlotText(lang, allowedDates, tone, today)],
    actions: [],
    usage,
  };
}

async function handleAddressCollection(
  state: AgentState,
  nextBase: AgentState,
  ndr: NdrContext,
  extracted: Extraction,
  houseOriginals: string[],
  lang: Lang,
  tone: BrandConfig["tone"],
  deps: AgentDeps,
  usage?: LlmUsage,
): Promise<AgentStepResult> {
  if (!isActionAllowed("address", deps.brand)) {
    return handoffResult(nextBase, lang, tone, usage);
  }

  // Restore [HOUSE] tokens in left-to-right order across line1 then landmark.
  const restored = unmaskHouseSequence(
    { line1: extracted.line1, landmark: extracted.landmark },
    houseOriginals,
  );

  // Never allow residual PII tokens ([PHONE], [EMAIL], [NAME], unreplaced [HOUSE]) into address fields.
  const safeLine1 = containsMaskedToken(restored.line1) ? undefined : restored.line1;
  const safeLandmark = containsMaskedToken(restored.landmark) ? undefined : restored.landmark;
  const safeCity = containsMaskedToken(extracted.city) ? undefined : extracted.city;
  const incomingPin =
    extracted.pincode && !containsMaskedToken(extracted.pincode)
      ? extracted.pincode.trim()
      : undefined;

  // Merge only mentioned fields so single-field corrections preserve everything else.
  const collected = {
    line1: safeLine1 ?? state.collected.line1,
    landmark: safeLandmark ?? state.collected.landmark,
    city: safeCity ?? state.collected.city,
    pincode: incomingPin ?? state.collected.pincode,
  };

  // Validate any newly provided pincode (or any unvalidated pincode) before read-back.
  if (incomingPin) {
    if (!/^\d{6}$/.test(incomingPin)) {
      const kept = { ...collected, pincode: undefined };
      return {
        state: {
          ...nextBase,
          phase: "collect_address",
          collected: kept,
          pending: undefined,
          unclearCount: 0,
        },
        replies: [pincodeNotServedText(lang, incomingPin, true, tone)],
        actions: [],
        usage,
      };
    }
    const check = await deps.checkPincode(incomingPin);
    if (!check.serviceable || check.valid === false) {
      const kept = { ...collected, pincode: undefined };
      return {
        state: {
          ...nextBase,
          phase: "collect_address",
          collected: kept,
          pending: undefined,
          unclearCount: 0,
        },
        replies: [pincodeNotServedText(lang, incomingPin, false, tone)],
        actions: [],
        usage,
      };
    }
    collected.pincode = incomingPin;
  }

  const missing: Array<"line1" | "landmark" | "pincode"> = [];
  if (!collected.line1) missing.push("line1");
  if (!collected.landmark) missing.push("landmark");
  if (!collected.pincode) missing.push("pincode");

  if (missing.length > 0) {
    return {
      state: {
        ...nextBase,
        phase: "collect_address",
        collected,
        pending: undefined,
        unclearCount: 0,
      },
      replies: [askAddressMissingText(lang, missing, tone)],
      actions: [],
      usage,
    };
  }

  const pending: TmsAction = {
    type: "address",
    line1: collected.line1!,
    landmark: collected.landmark!,
    city: collected.city || ndr.city,
    pincode: collected.pincode!,
  };
  return {
    state: {
      ...nextBase,
      phase: "confirm_address",
      collected,
      pending,
      unclearCount: 0,
    },
    replies: [confirmAddressText(lang, pending, tone)],
    actions: [],
    usage,
  };
}

export function openingMessage(
  ndr: NdrContext,
  brand?: BrandConfig,
): { state: AgentState; replies: string[] } {
  const lang = resolveInitialLang(ndr, brand);
  const { phase, refusalClarified } = initialPhaseForReason(ndr);
  const state: AgentState = {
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
    replies: [openingText(ndr, lang, brand)],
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
  // Once opted out, stay permanently silent with zero actions and zero LLM calls.
  if (state.optedOut) {
    return { state, replies: [], actions: [] };
  }

  const now = deps.now();
  const today = formatIstDate(now);
  const tone: BrandConfig["tone"] = deps.brand?.tone ?? "friendly";

  // Deterministic STOP runs before any LLM call and in every phase (including closed & handed_off).
  if (isExplicitStop(customerText)) {
    const stopLang = detectLanguage(customerText, state.lang || "en");
    return {
      state: {
        ...state,
        lang: stopLang,
        turns: state.turns + 1,
        phase: "closed",
        optedOut: true,
        outcome: "opt_out",
        pending: undefined,
        unclearCount: 0,
      },
      replies: [optOutConfirmText(stopLang, tone)],
      actions: [{ type: "opt_out" }],
    };
  }

  // Already handed off: do not reply again or invoke the extractor.
  if (state.phase === "handed_off") {
    return {
      state: { ...state, turns: state.turns + 1 },
      replies: [],
      actions: [],
    };
  }

  // Closed phase: handle requests to change a finished booking with one polite handoff;
  // stay silent on "Thanks", duplicate acks, or abuse-closed chats.
  if (state.phase === "closed") {
    const closedLang = detectLanguage(customerText, state.lang || "en");
    const closedBase: AgentState = { ...state, lang: closedLang, turns: state.turns + 1 };
    const isFinishedBooking = Boolean(
      state.outcome && FINISHED_BOOKING_OUTCOMES.has(state.outcome),
    );
    if (!isFinishedBooking || isGratitudeOrAck(customerText)) {
      return { state: closedBase, replies: [], actions: [] };
    }
    if (isClosedBookingChangeRequest(customerText)) {
      return {
        state: {
          ...closedBase,
          phase: "handed_off",
          outcome: "handoff",
          pending: undefined,
          unclearCount: 0,
        },
        replies: [closedBookingChangeText(closedLang, tone)],
        actions: [],
      };
    }
    return { state: closedBase, replies: [], actions: [] };
  }

  // Mask PII before calling LLM/extractor; keep house originals in order to restore later.
  const { masked, houseOriginals } = maskPIIWithMap(customerText, ndr.firstName);
  const extractCtx = {
    phase: state.phase,
    lang: state.lang,
    reasonCode: ndr.reasonCode,
    today,
  };
  let extracted: Extraction & { usage?: LlmUsage } = await deps.extract(masked, extractCtx);
  const usage = extracted.usage;

  // Guard against LLM false-positive STOP on "bus stop", "एक मिनट रुको", or parking instructions.
  if (extracted.intent === "stop") {
    extracted = { ...extractKeywords(masked, extractCtx), usage };
  }

  const lang: Lang = VALID_LANGS.has(extracted.language)
    ? extracted.language
    : state.lang || "en";
  const nextBase: AgentState = {
    ...state,
    lang,
    turns: state.turns + 1,
  };
  const allowedDates = getAllowedReattemptDates(now);

  // Global rule: abuse cancels any pending action and closes politely without writing.
  if (extracted.intent === "abuse") {
    return {
      state: {
        ...nextBase,
        phase: "closed",
        outcome: "close_politely",
        pending: undefined,
        unclearCount: 0,
      },
      replies: [politeCloseAbuseText(lang, tone)],
      actions: [],
      usage,
    };
  }

  // Global rule: refund / discount drops any pending action (customer changed plan) and makes no promise.
  if (extracted.intent === "refund_or_discount") {
    return {
      state: {
        ...nextBase,
        phase: openPhaseFromConfirm(state.phase),
        pending: undefined,
        unclearCount: 0,
      },
      replies: [noPromiseText(lang, tone)],
      actions: [],
      usage,
    };
  }

  // Global rule: off-topic drops any pending action (customer changed topic) and steers back.
  if (extracted.intent === "off_topic") {
    const openPhase = openPhaseFromConfirm(state.phase);
    return {
      state: {
        ...nextBase,
        phase: openPhase,
        pending: undefined,
        unclearCount: 0,
      },
      replies: [redirectOffTopicText(lang, openPhase, tone)],
      actions: [],
      usage,
    };
  }

  // Deterministic withdrawal/decline guards (apply to Gemini, Groq, and keyword results alike).
  if (isCancelWithdrawal(customerText)) {
    const localSlot = parseTimeSlot(masked);
    const localDay = parseDayWord(masked);
    const hasSchedule =
      localSlot !== undefined ||
      localDay.date !== undefined ||
      localDay.dayOffset !== undefined ||
      localDay.weekday !== undefined;
    if (hasSchedule) {
      return handleSlotCollection(
        state,
        { ...nextBase, pending: undefined },
        extracted,
        masked,
        lang,
        now,
        today,
        allowedDates,
        tone,
        deps.brand,
        usage,
      );
    }
    return {
      state: {
        ...nextBase,
        phase: "collect_slot",
        pending: undefined,
        unclearCount: 0,
      },
      replies: [askSlotText(lang, allowedDates, tone, today)],
      actions: [],
      usage,
    };
  }

  if (isDeclinePrepaid(customerText)) {
    const localSlot = parseTimeSlot(masked);
    const localDay = parseDayWord(masked);
    const hasSchedule =
      localSlot !== undefined ||
      localDay.date !== undefined ||
      localDay.dayOffset !== undefined ||
      localDay.weekday !== undefined;
    if (hasSchedule) {
      return handleSlotCollection(
        state,
        { ...nextBase, pending: undefined },
        extracted,
        masked,
        lang,
        now,
        today,
        allowedDates,
        tone,
        deps.brand,
        usage,
      );
    }
    return {
      state: {
        ...nextBase,
        phase: "collect_slot",
        pending: undefined,
        unclearCount: 0,
      },
      replies: [askSlotText(lang, allowedDates, tone, today)],
      actions: [],
      usage,
    };
  }

  // Confirmation phases: writes happen ONLY when extractor says confirm_yes AND consent.ts allows it.
  if (
    state.phase === "confirm_slot" ||
    state.phase === "confirm_address" ||
    state.phase === "confirm_prepaid" ||
    state.phase === "confirm_rto"
  ) {
    if (extracted.intent === "confirm_yes" && state.pending) {
      const consent = checkExplicitConsent(customerText, state.pending);
      if (consent.allowed) {
        return commitPendingAction(
          nextBase,
          state.pending,
          lang,
          tone,
          today,
          now,
          allowedDates,
          deps.brand,
          usage,
        );
      }

      // Consent guard blocked an LLM/keyword confirm_yes: check if the raw text is a new request
      // or rejection; otherwise read the pending request back again without writing.
      const fallback = extractKeywords(masked, extractCtx);
      if (fallback.intent === "refund_or_discount") {
        return {
          state: {
            ...nextBase,
            phase: openPhaseFromConfirm(state.phase),
            pending: undefined,
            unclearCount: 0,
          },
          replies: [noPromiseText(lang, tone)],
          actions: [],
          usage,
        };
      }
      if (fallback.intent === "confirm_no") {
        return handleConfirmNo(state, nextBase, lang, allowedDates, tone, today, usage);
      }
      if (
        fallback.intent === "provide_slot" ||
        fallback.intent === "provide_address" ||
        fallback.intent === "want_prepaid" ||
        fallback.intent === "refuse" ||
        fallback.intent === "not_ordered"
      ) {
        extracted = { ...fallback, usage };
      } else {
        return {
          state: { ...nextBase, unclearCount: 0 },
          replies: [readBackPendingText(state.pending, lang, ndr, tone, today)],
          actions: [],
          usage,
        };
      }
    }

    // At confirm_rto, a repeated refusal ("I said cancel it", "नहीं चाहिए, वापस भेज दो")
    // with no hedge/wait/withdrawal counts as insistence and commits the pending RTO.
    if (
      state.phase === "confirm_rto" &&
      state.pending?.type === "rto" &&
      (extracted.intent === "refuse" ||
        extracted.intent === "not_ordered" ||
        extracted.intent === "confirm_no") &&
      checkRtoInsistence(customerText)
    ) {
      return commitPendingAction(
        nextBase,
        state.pending,
        lang,
        tone,
        today,
        now,
        allowedDates,
        deps.brand,
        usage,
      );
    }

    if (extracted.intent === "confirm_no") {
      return handleConfirmNo(state, nextBase, lang, allowedDates, tone, today, usage);
    }

    // Questions or wait/hedge statements about the pending confirmation read it back without writing.
    if (extracted.intent === "question" && state.pending) {
      return {
        state: { ...nextBase, unclearCount: 0 },
        replies: [readBackPendingText(state.pending, lang, ndr, tone, today)],
        actions: [],
        usage,
      };
    }

    // Any new structured request (slot, address, prepaid, refuse) falls through and replaces pending.
  }

  // Refusal / not_ordered flow: clarify once, then read-back RTO on insistence.
  if (extracted.intent === "not_ordered" || extracted.intent === "refuse") {
    if (!state.refusalClarified) {
      return {
        state: {
          ...nextBase,
          phase: "clarify_refusal",
          refusalClarified: true,
          pending: undefined,
          unclearCount: 0,
        },
        replies: [clarifyRefusalText(lang, ndr, tone)],
        actions: [],
        usage,
      };
    }

    if (!isActionAllowed("rto", deps.brand)) {
      return handoffResult(nextBase, lang, tone, usage);
    }

    const rtoReason =
      extracted.intent === "not_ordered"
        ? "Customer reported order was not placed"
        : "Customer refused delivery";
    const pending: TmsAction = { type: "rto", reason: rtoReason };
    return {
      state: {
        ...nextBase,
        phase: "confirm_rto",
        pending,
        unclearCount: 0,
      },
      replies: [confirmRtoText(lang, ndr.awb, ndr.brand, tone)],
      actions: [],
      usage,
    };
  }

  // Prepaid flow (COD_NOT_READY or explicit want_prepaid)
  if (
    extracted.intent === "want_prepaid" ||
    (state.phase === "offer_prepaid" && extracted.intent === "confirm_yes")
  ) {
    if (!isActionAllowed("payment_mode", deps.brand)) {
      return handoffResult(nextBase, lang, tone, usage);
    }
    const pending: TmsAction = { type: "payment_mode", mode: "prepaid" };
    return {
      state: {
        ...nextBase,
        phase: "confirm_prepaid",
        pending,
        unclearCount: 0,
      },
      replies: [confirmPrepaidText(lang, ndr.codAmount, tone)],
      actions: [],
      usage,
    };
  }

  if (state.phase === "offer_prepaid" && extracted.intent === "confirm_no") {
    return {
      state: {
        ...nextBase,
        phase: "collect_slot",
        pending: undefined,
        unclearCount: 0,
      },
      replies: [askSlotText(lang, allowedDates, tone, today)],
      actions: [],
      usage,
    };
  }

  // Address collection flow
  if (
    extracted.intent === "provide_address" ||
    (state.phase === "collect_address" &&
      (extracted.line1 || extracted.landmark || extracted.pincode))
  ) {
    return handleAddressCollection(
      state,
      nextBase,
      ndr,
      extracted,
      houseOriginals,
      lang,
      tone,
      deps,
      usage,
    );
  }

  // Contact-only message (phone/email) during collect_address: preserve collected fields and ask for what's missing.
  if (state.phase === "collect_address" && /\[(?:PHONE|EMAIL)\]/.test(masked)) {
    const missing: Array<"line1" | "landmark" | "pincode"> = [];
    if (!state.collected.line1) missing.push("line1");
    if (!state.collected.landmark) missing.push("landmark");
    if (!state.collected.pincode) missing.push("pincode");
    return {
      state: { ...nextBase, phase: "collect_address", pending: undefined, unclearCount: 0 },
      replies: [askAddressMissingText(lang, missing.length ? missing : ["line1", "landmark", "pincode"], tone)],
      actions: [],
      usage,
    };
  }

  // Slot / re-attempt collection flow
  if (extracted.intent === "provide_slot") {
    return handleSlotCollection(
      state,
      nextBase,
      extracted,
      masked,
      lang,
      now,
      today,
      allowedDates,
      tone,
      deps.brand,
      usage,
    );
  }

  // Customer says yes in collect_slot or clarify_refusal without giving a slot yet
  if (
    extracted.intent === "confirm_yes" &&
    (state.phase === "collect_slot" || state.phase === "clarify_refusal")
  ) {
    return {
      state: {
        ...nextBase,
        phase: "collect_slot",
        pending: undefined,
        unclearCount: 0,
      },
      replies: [askSlotText(lang, allowedDates, tone, today)],
      actions: [],
      usage,
    };
  }

  // General question -> steer back without writing
  if (extracted.intent === "question") {
    return {
      state: {
        ...nextBase,
        unclearCount: 0,
      },
      replies: [redirectOffTopicText(lang, state.phase, tone)],
      actions: [],
      usage,
    };
  }

  // In confirm_* phase, a wait/hedge message (like "I'm not sure yet" or "Don't confirm yet")
  // should read back the pending request rather than counting toward an unclear handoff.
  if (state.phase.startsWith("confirm_") && state.pending) {
    const consent = checkExplicitConsent(customerText, state.pending);
    if (consent.reason === "wait" || consent.reason === "hedge" || consent.reason === "negation") {
      return {
        state: { ...nextBase, unclearCount: 0 },
        replies: [readBackPendingText(state.pending, lang, ndr, tone, today)],
        actions: [],
        usage,
      };
    }
  }

  // Unclear: re-ask once, then hand off on the second unclear turn.
  const nextUnclear = state.unclearCount + 1;
  if (nextUnclear >= 2) {
    return handoffResult(nextBase, lang, tone, usage, nextUnclear);
  }

  return {
    state: {
      ...nextBase,
      unclearCount: nextUnclear,
    },
    replies: [unclearReaskText(lang, state.phase, tone)],
    actions: [],
    usage,
  };
}

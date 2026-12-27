import { maskPIIWithMap, unmaskHouseNumbers } from "./pii";
import {
  formatIstDate,
  getAllowedReattemptDates,
  parseDayWord,
  parseTimeSlot,
  resolveReattemptDate,
} from "./policy";
import {
  addressDoneText,
  askAddressMissingText,
  askDayOnlyText,
  askSlotOnlyText,
  askSlotText,
  clarifyRefusalText,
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
  Lang,
  NdrContext,
  Outcome,
  Phase,
  Slot,
  TmsAction,
} from "./types";

const DRAFT_NEED_SLOT = "__draft_need_slot__";
const DRAFT_NEED_DATE = "__draft_need_date__";

const VALID_LANGS = new Set<Lang>(["en", "hinglish", "hi", "ta", "kn"]);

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
      // The opening message for CUSTOMER_REFUSED itself clarifies once.
      return { phase: "clarify_refusal", refusalClarified: true };
  }
}

function isActionAllowed(
  type: TmsAction["type"],
  brand?: BrandConfig,
): boolean {
  // STOP opt-out is always honored regardless of brand config.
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
  // Once opted out, never reply or emit any action again.
  if (state.optedOut) {
    return { state, replies: [], actions: [] };
  }

  const now = deps.now();
  const today = formatIstDate(now);
  const tone: BrandConfig["tone"] = deps.brand?.tone ?? "friendly";

  // Mask PII before calling LLM/extractor; keep house originals to restore into address.line1.
  const { masked, houseOriginals } = maskPIIWithMap(customerText, ndr.firstName);

  const extracted = await deps.extract(masked, {
    phase: state.phase,
    lang: state.lang,
    reasonCode: ndr.reasonCode,
    today,
  });

  const usage = extracted.usage;
  const lang: Lang = VALID_LANGS.has(extracted.language)
    ? extracted.language
    : state.lang || "en";
  const nextBase: AgentState = {
    ...state,
    lang,
    turns: state.turns + 1,
  };

  // Global rule: STOP at any phase (even after closed/handed_off) emits one opt_out + one confirmation.
  if (extracted.intent === "stop") {
    return {
      state: {
        ...nextBase,
        phase: "closed",
        optedOut: true,
        outcome: "opt_out",
        pending: undefined,
        unclearCount: 0,
      },
      replies: [optOutConfirmText(lang, tone)],
      actions: [{ type: "opt_out" }],
      usage,
    };
  }

  // If already closed or handed off, do not engage further or write again.
  if (state.phase === "closed" || state.phase === "handed_off") {
    return { state: nextBase, replies: [], actions: [], usage };
  }

  // Global rule: abuse => polite close, no write.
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

  // Global rule: refund / discount => never promise, steer back, keep current phase.
  if (extracted.intent === "refund_or_discount") {
    return {
      state: {
        ...nextBase,
        unclearCount: 0,
      },
      replies: [noPromiseText(lang, tone)],
      actions: [],
      usage,
    };
  }

  // Global rule: off_topic => steer back, keep current phase.
  if (extracted.intent === "off_topic") {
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

  const allowedDates = getAllowedReattemptDates(now);

  // Confirmation phases: writes ONLY after explicit confirm_yes to a read-back.
  if (
    state.phase === "confirm_slot" ||
    state.phase === "confirm_address" ||
    state.phase === "confirm_prepaid" ||
    state.phase === "confirm_rto"
  ) {
    if (extracted.intent === "confirm_yes" && state.pending) {
      const pending = state.pending;
      if (!isActionAllowed(pending.type, deps.brand)) {
        return {
          state: {
            ...nextBase,
            phase: "handed_off",
            outcome: "handoff",
            pending: undefined,
            unclearCount: 0,
          },
          replies: [handoffText(lang, tone)],
          actions: [],
          usage,
        };
      }

      let doneReply: string;
      switch (pending.type) {
        case "reattempt":
          doneReply = reattemptDoneText(lang, pending.date, pending.slot, tone);
          break;
        case "address":
          doneReply = addressDoneText(lang, pending, tone);
          break;
        case "payment_mode":
          doneReply = prepaidDoneText(lang, tone);
          break;
        case "rto":
          doneReply = rtoDoneText(lang, tone);
          break;
        case "opt_out":
          doneReply = optOutConfirmText(lang, tone);
          break;
      }

      return {
        state: {
          ...nextBase,
          phase: "closed",
          outcome: outcomeForAction(pending.type),
          pending: undefined,
          unclearCount: 0,
        },
        replies: [doneReply],
        actions: [pending],
        usage,
      };
    }

    if (extracted.intent === "confirm_no") {
      if (state.phase === "confirm_address") {
        return {
          state: {
            ...nextBase,
            phase: "collect_address",
            pending: undefined,
            collected: {},
            unclearCount: 0,
          },
          replies: [
            askAddressMissingText(lang, ["line1", "landmark", "pincode"], tone),
          ],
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
        replies: [askSlotText(lang, allowedDates, tone)],
        actions: [],
        usage,
      };
    }
    // If customer provided a new intent (e.g. new slot/address/refuse) during confirm, fall through below.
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
      return {
        state: {
          ...nextBase,
          phase: "handed_off",
          outcome: "handoff",
          pending: undefined,
          unclearCount: 0,
        },
        replies: [handoffText(lang, tone)],
        actions: [],
        usage,
      };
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
      return {
        state: {
          ...nextBase,
          phase: "handed_off",
          outcome: "handoff",
          pending: undefined,
          unclearCount: 0,
        },
        replies: [handoffText(lang, tone)],
        actions: [],
        usage,
      };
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
      replies: [askSlotText(lang, allowedDates, tone)],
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
    if (!isActionAllowed("address", deps.brand)) {
      return {
        state: {
          ...nextBase,
          phase: "handed_off",
          outcome: "handoff",
          pending: undefined,
          unclearCount: 0,
        },
        replies: [handoffText(lang, tone)],
        actions: [],
        usage,
      };
    }

    const unmaskedLine1 = unmaskHouseNumbers(extracted.line1, houseOriginals);
    const unmaskedLandmark = unmaskHouseNumbers(extracted.landmark, houseOriginals);

    const collected = {
      line1: unmaskedLine1 ?? state.collected.line1,
      landmark: unmaskedLandmark ?? state.collected.landmark,
      city: extracted.city ?? state.collected.city,
      pincode: extracted.pincode ?? state.collected.pincode,
    };

    // Validate pincode BEFORE read-back: must be 6 digits and serviceable via deps.checkPincode.
    if (collected.pincode) {
      const pin = collected.pincode.trim();
      if (!/^\d{6}$/.test(pin)) {
        const kept = { ...collected, pincode: undefined };
        return {
          state: {
            ...nextBase,
            phase: "collect_address",
            collected: kept,
            pending: undefined,
            unclearCount: 0,
          },
          replies: [pincodeNotServedText(lang, pin, true, tone)],
          actions: [],
          usage,
        };
      }
      const check = await deps.checkPincode(pin);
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
          replies: [pincodeNotServedText(lang, pin, false, tone)],
          actions: [],
          usage,
        };
      }
      collected.pincode = pin;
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

  // Slot / re-attempt collection flow
  if (extracted.intent === "provide_slot") {
    if (!isActionAllowed("reattempt", deps.brand)) {
      return {
        state: {
          ...nextBase,
          phase: "handed_off",
          outcome: "handoff",
          pending: undefined,
          unclearCount: 0,
        },
        replies: [handoffText(lang, tone)],
        actions: [],
        usage,
      };
    }

    // Hard rules in code: supplement with deterministic parser so policy is always enforced.
    const fallbackDay = parseDayWord(masked);
    const fallbackSlot = parseTimeSlot(masked);

    const dayInput = {
      date: extracted.date ?? fallbackDay.date,
      dayOffset: extracted.dayOffset ?? fallbackDay.dayOffset,
      weekday: extracted.weekday ?? fallbackDay.weekday,
    };
    const slotInput: Slot | undefined = extracted.slot ?? fallbackSlot;

    // Recover any partial draft from previous collect_slot turn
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
          invalidDateText(
            lang,
            resolvedDate.reason ?? "too_far",
            allowedDates,
            tone,
          ),
        ],
        actions: [],
        usage,
      };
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
        replies: [confirmReattemptText(lang, finalDate, finalSlot, tone)],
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
        replies: [askSlotOnlyText(lang, finalDate, tone)],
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
        replies: [askDayOnlyText(lang, finalSlot, allowedDates, tone)],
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
      replies: [askSlotText(lang, allowedDates, tone)],
      actions: [],
      usage,
    };
  }

  // Customer confirms they still want delivery in collect_slot or clarify_refusal without giving a slot yet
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
      replies: [askSlotText(lang, allowedDates, tone)],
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

  // Unclear: re-ask once, then hand off on the second unclear turn.
  const nextUnclear = state.unclearCount + 1;
  if (nextUnclear >= 2) {
    return {
      state: {
        ...nextBase,
        phase: "handed_off",
        outcome: "handoff",
        pending: undefined,
        unclearCount: nextUnclear,
      },
      replies: [handoffText(lang, tone)],
      actions: [],
      usage,
    };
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

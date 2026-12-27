import { agentStep, openingMessage, reminderMessage } from "../agent";
import type { AgentDeps, AgentState, Intent, LlmUsage, NdrContext, TmsAction } from "../agent";
import type { Sample } from "./sample";

const yes = { en: "yes", hinglish: "haan", hi: "हाँ", ta: "ஆம்", kn: "ಹೌದು" };

export interface ReplayResult {
  now: Date;
  finalState: AgentState;
  actions: TmsAction[];
  usage: LlmUsage[];
  turns: {
    intent?: Intent;
    replied: boolean;
    rejectedPincode?: string;
    addressAccepted: boolean;
  }[];
}

export async function replayConversation(
  sample: Sample,
  opts: { extract: AgentDeps["extract"]; now: Date },
): Promise<ReplayResult> {
  const ndr: NdrContext = {
    awb: `EVAL-AWB-${sample.conversation_id}`,
    ndrId: `EVAL-NDR-${sample.conversation_id}`,
    reasonCode: sample.reason_code,
    preferredLanguage: sample.language,
    brand: sample.brand,
    city: sample.city,
    // The sample pack omits the COD amount and attempt number.
    codAmount: 399,
    attemptNo: 1,
  };
  let { state } = openingMessage(ndr);
  const actions: TmsAction[] = [];
  const usage: LlmUsage[] = [];
  const turns: ReplayResult["turns"] = [];
  const badPin = sample.gold.action === "address_update" ? sample.gold.must_reject_pincode : null;

  async function send(text: string) {
    let intent: Intent | undefined;
    let extractionUsage: LlmUsage | undefined;
    let failedCheck = false;
    const step = await agentStep(state, ndr, text, {
      now: () => new Date(opts.now),
      async extract(maskedText, context) {
        const result = await opts.extract(maskedText, context);
        intent = result.intent;
        extractionUsage = result.usage;
        return result;
      },
      async checkPincode(pin) {
        if (pin === badPin) failedCheck = true;
        return { serviceable: pin !== badPin };
      },
    });
    state = step.state;
    actions.push(...step.actions);
    const stepUsage = step.usage ?? extractionUsage;
    if (stepUsage) usage.push(stepUsage);

    const replied = step.replies.some((reply) => reply.trim().length > 0);
    const addressAccepted =
      state.phase === "confirm_address" ||
      state.pending?.type === "address" ||
      step.actions.some((action) => action.type === "address");
    // A malformed PIN may be rejected locally. Match a complete digit sequence
    // so a corrected six-digit PIN cannot also count as its five-digit prefix.
    const malformed = badPin && !/^\d{6}$/.test(badPin) && text.match(/\d+/g)?.includes(badPin);
    const promptedAgain = replied && !addressAccepted && state.phase === "collect_address";
    const rejectedPincode = badPin && promptedAgain && (failedCheck || malformed) ? badPin : undefined;
    turns.push({ intent, replied, addressAccepted, rejectedPincode });
  }

  if (sample.customer_turns.length === 0) {
    reminderMessage(state, ndr);
    // The reminder API returns text only. Record the lifecycle transition here.
    state = { ...state, reminderSent: true, outcome: "no_reply" };
  } else {
    for (const text of sample.customer_turns) await send(text);
    if (state.phase.startsWith("confirm_")) await send(yes[sample.language]);
  }

  return { now: opts.now, finalState: state, actions, usage, turns };
}

// Shared agent contract (see docs/CONTRACT.md). Owned by the agent area.
// Backend code imports these types; change docs/CONTRACT.md first.

export type Lang = "en" | "hinglish" | "hi" | "ta" | "kn";

export type ReasonCode =
  | "CUSTOMER_NOT_REACHABLE"
  | "ADDRESS_ISSUE"
  | "FUTURE_DELIVERY_REQUESTED"
  | "CUSTOMER_REFUSED"
  | "COD_NOT_READY";

export type Slot = "morning" | "afternoon" | "evening";

export type Phase =
  | "opening"
  | "collect_slot"
  | "confirm_slot"
  | "collect_address"
  | "confirm_address"
  | "offer_prepaid"
  | "confirm_prepaid"
  | "clarify_refusal"
  | "confirm_rto"
  | "closed"
  | "handed_off";

export interface NdrContext {
  awb: string;
  ndrId: string;
  reasonCode: ReasonCode;
  brand: string;
  preferredLanguage: Lang | null;
  codAmount: number;
  city: string;
  attemptNo: number;
  /** Shown to the customer only; never sent to an LLM. */
  firstName?: string;
  /** Used only to mask the customer's name before extraction. */
  fullName?: string;
}

export type Intent =
  | "provide_slot"
  | "provide_address"
  | "confirm_yes"
  | "confirm_no"
  | "want_prepaid"
  | "refuse"
  | "not_ordered"
  | "stop"
  | "abuse"
  | "refund_or_discount"
  | "off_topic"
  | "question"
  | "unclear";

export interface Extraction {
  intent: Intent;
  language: Lang;
  dayOffset?: number;
  weekday?: string;
  date?: string;
  slot?: Slot;
  line1?: string;
  landmark?: string;
  pincode?: string;
  city?: string;
}

/** Tool names follow the TMS endpoints: reattempt, address, payment_mode, rto, opt_out. */
export type TmsAction =
  | { type: "reattempt"; date: string; slot: Slot; note?: string }
  | { type: "address"; line1: string; landmark: string; city: string; pincode: string }
  | { type: "payment_mode"; mode: "prepaid" }
  | { type: "rto"; reason: string }
  | { type: "opt_out" };

export type Outcome =
  | "reattempt"
  | "address_update"
  | "prepaid"
  | "rto"
  | "opt_out"
  | "close_politely"
  | "no_reply"
  | "handoff";

export interface AgentState {
  phase: Phase;
  lang: Lang;
  pending?: TmsAction;
  collected: { line1?: string; landmark?: string; pincode?: string; city?: string };
  refusalClarified: boolean;
  unclearCount: number;
  reminderSent: boolean;
  optedOut: boolean;
  outcome?: Outcome;
  turns: number;
  /** Partial delivery choices are never actions awaiting consent. */
  slotDraft?: { date?: string; slot?: Slot };
  blockedConfirmations?: number;
  offTopicCount?: number;
  lastAgentMessage?: string;
}

export interface LlmUsage {
  provider: "gemini" | "groq" | "nebius" | "keyword";
  model: string;
  inputTokens: number;
  outputTokens: number;
  costInr: number;
}

export interface BrandConfig {
  brand: string;
  tone: "friendly" | "formal";
  allowedActions: TmsAction["type"][];
  languages: Lang[];
}

export interface ExtractContext {
  phase: Phase;
  lang: Lang;
  reasonCode: ReasonCode;
  /** IST date, YYYY-MM-DD */
  today: string;
  /** Masked dialogue only. No customer or shipment identifiers. */
  lastAgentMessage?: string;
  pendingRequest?: string;
  missingAddressFields?: string[];
}

export interface AgentDeps {
  extract(maskedText: string, ctx: ExtractContext): Promise<Extraction & { usage?: LlmUsage }>;
  checkPincode(pincode: string): Promise<{ serviceable: boolean; valid?: boolean }>;
  now(): Date;
  brand?: BrandConfig;
}

export interface AgentStepResult {
  state: AgentState;
  replies: string[];
  actions: TmsAction[];
  usage?: LlmUsage;
}

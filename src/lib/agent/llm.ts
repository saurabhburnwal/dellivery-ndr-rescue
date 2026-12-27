import { GoogleGenAI } from "@google/genai";
import Groq from "groq-sdk";
import { z } from "zod";
import { extractKeywords } from "./keywords";
import type { AgentDeps, ExtractContext, Extraction, LlmUsage } from "./types";

// Estimated pricing constants (INR per 1M tokens, ~₹85/USD)
const USD_TO_INR = 85;
const GEMINI_INPUT_INR_PER_1M = 0.1 * USD_TO_INR;
const GEMINI_OUTPUT_INR_PER_1M = 0.4 * USD_TO_INR;
const GROQ_INPUT_INR_PER_1M = 0.59 * USD_TO_INR;
const GROQ_OUTPUT_INR_PER_1M = 0.79 * USD_TO_INR;

const DEFAULT_GEMINI_MODEL = "gemini-flash-latest";
const DEFAULT_GROQ_MODEL = "llama-3.3-70b-versatile";
export const LLM_TIMEOUT_MS = 6000;

const LangSchema = z.enum(["en", "hinglish", "hi", "ta", "kn"]);
const SlotSchema = z.enum(["morning", "afternoon", "evening"]);
const IntentSchema = z.enum([
  "provide_slot",
  "provide_address",
  "confirm_yes",
  "confirm_no",
  "want_prepaid",
  "refuse",
  "not_ordered",
  "stop",
  "abuse",
  "refund_or_discount",
  "off_topic",
  "question",
  "unclear",
]);

const optionalString = z
  .string()
  .nullable()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

const optionalNumber = z
  .number()
  .nullable()
  .optional()
  .transform((v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined));

const optionalSlot = SlotSchema.nullable()
  .optional()
  .transform((v) => v ?? undefined);

export const ExtractionSchema = z.object({
  intent: IntentSchema,
  language: LangSchema,
  dayOffset: optionalNumber,
  weekday: optionalString,
  date: optionalString,
  slot: optionalSlot,
  line1: optionalString,
  landmark: optionalString,
  pincode: optionalString,
  city: optionalString,
});

function estimateCostInr(
  provider: "gemini" | "groq",
  inputTokens: number,
  outputTokens: number,
): number {
  const inRate = provider === "gemini" ? GEMINI_INPUT_INR_PER_1M : GROQ_INPUT_INR_PER_1M;
  const outRate = provider === "gemini" ? GEMINI_OUTPUT_INR_PER_1M : GROQ_OUTPUT_INR_PER_1M;
  const cost = (inputTokens * inRate + outputTokens * outRate) / 1_000_000;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

function buildPrompt(maskedText: string, ctx: ExtractContext): string {
  return [
    "You are an intent & entity extractor for an Indian failed-delivery support chat.",
    "Return ONLY a strict JSON object matching this schema:",
    `{
  "intent": "provide_slot" | "provide_address" | "confirm_yes" | "confirm_no" | "want_prepaid" | "refuse" | "not_ordered" | "stop" | "abuse" | "refund_or_discount" | "off_topic" | "question" | "unclear",
  "language": "en" | "hinglish" | "hi" | "ta" | "kn",
  "dayOffset": number | null,
  "weekday": string | null,
  "date": "YYYY-MM-DD" | null,
  "slot": "morning" | "afternoon" | "evening" | null,
  "line1": string | null,
  "landmark": string | null,
  "pincode": string | null,
  "city": string | null
}`,
    "Rules:",
    "- Detect language: en, hinglish (Hindi in Roman script), hi (Devanagari), ta (Tamil), kn (Kannada). Keep currentLang for purely numeric/universal tokens.",
    "- In Hinglish/Hindi after a missed delivery: 'kal'/'कल' = dayOffset 1, 'parso'/'परसों' = dayOffset 2, 'aaj'/'आज' = dayOffset 0.",
    "- Map time to slot: morning (<12, or 'before noon'), afternoon (12-16), evening (>16, or 'after 4 pm', shaam/மாலை/ಸಂಜೆ). If a time is negated or replaced, use the last wanted time.",
    "- 'free' / 'फ्री' meaning available ('I am free tomorrow evening') is provide_slot, NOT refund_or_discount.",
    "- Only return 'confirm_yes' for an unambiguous yes with no negation, hedge, wait, question, or new request.",
    "- 'Don't cancel' withdraws cancellation (confirm_no or provide_slot). 'No prepaid, cash only' declines prepaid (confirm_no).",
    "- Keep [HOUSE] placeholders intact in line1/landmark. Never put [PHONE], [EMAIL], [NAME], or scheduling words into line1.",
    "- Only use 'stop' for opting out of messages. Never for 'bus stop', 'non-stop', 'wait a minute', parking instructions, or abuse.",
    "",
    `Context: phase=${ctx.phase}, reasonCode=${ctx.reasonCode}, currentLang=${ctx.lang}, todayIST=${ctx.today}`,
    `Customer message (PII masked): ${JSON.stringify(maskedText)}`,
  ].join("\n");
}

function parseJsonResponse(raw: string): Extraction | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  if (!cleaned) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return null;
  }
  const result = ExtractionSchema.safeParse(parsed);
  if (!result.success) return null;
  return result.data;
}

/**
 * Runs an async SDK call with an AbortController and hard timeout.
 * Always attaches a catch handler to the underlying work promise so a late
 * rejection after timeout can never become an unhandledRejection.
 */
async function withAbortTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  ms: number,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const work = Promise.resolve().then(() => fn(controller.signal));
  // Swallow late rejection if timeout rejects first.
  work.catch(() => undefined);

  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`LLM timeout after ${ms}ms`));
    }, ms);
  });

  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function callGemini(
  apiKey: string,
  model: string,
  prompt: string,
): Promise<(Extraction & { usage: LlmUsage }) | null> {
  const ai = new GoogleGenAI({ apiKey });
  const response = await withAbortTimeout(
    (signal) =>
      ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          temperature: 0,
          abortSignal: signal,
        },
      }),
    LLM_TIMEOUT_MS,
  );

  const text = response.text ?? "";
  const extraction = parseJsonResponse(text);
  if (!extraction) return null;

  const inputTokens = response.usageMetadata?.promptTokenCount ?? 0;
  const outputTokens = response.usageMetadata?.candidatesTokenCount ?? 0;
  return {
    ...extraction,
    usage: {
      provider: "gemini",
      model,
      inputTokens,
      outputTokens,
      costInr: estimateCostInr("gemini", inputTokens, outputTokens),
    },
  };
}

async function callGroq(
  apiKey: string,
  model: string,
  prompt: string,
): Promise<(Extraction & { usage: LlmUsage }) | null> {
  const groq = new Groq({ apiKey });
  const completion = await withAbortTimeout(
    (signal) =>
      groq.chat.completions.create(
        {
          model,
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content: "Extract structured JSON only. Follow the user schema strictly.",
            },
            { role: "user", content: prompt },
          ],
        },
        { signal },
      ),
    LLM_TIMEOUT_MS,
  );

  const text = completion.choices[0]?.message?.content ?? "";
  const extraction = parseJsonResponse(text);
  if (!extraction) return null;

  const inputTokens = completion.usage?.prompt_tokens ?? 0;
  const outputTokens = completion.usage?.completion_tokens ?? 0;
  return {
    ...extraction,
    usage: {
      provider: "groq",
      model,
      inputTokens,
      outputTokens,
      costInr: estimateCostInr("groq", inputTokens, outputTokens),
    },
  };
}

/**
 * Creates an extractor that tries Gemini -> Groq -> deterministic keyword fallback.
 * Receives ONLY masked customer text plus safe context (phase, lang, reasonCode, today IST).
 */
export function createLlmExtractor(env: {
  geminiKey?: string;
  groqKey?: string;
}): AgentDeps["extract"] {
  const geminiKey = env.geminiKey?.trim();
  const groqKey = env.groqKey?.trim();
  const geminiModel = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const groqModel = process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;

  return async (maskedText: string, ctx: ExtractContext) => {
    const prompt = buildPrompt(maskedText, ctx);

    if (geminiKey) {
      try {
        const res = await callGemini(geminiKey, geminiModel, prompt);
        if (res) return res;
      } catch {
        // Fall through to Groq
      }
    }

    if (groqKey) {
      try {
        const res = await callGroq(groqKey, groqModel, prompt);
        if (res) return res;
      } catch {
        // Fall through to deterministic keywords
      }
    }

    return extractKeywords(maskedText, ctx);
  };
}

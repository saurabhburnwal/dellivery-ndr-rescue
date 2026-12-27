import type { Lang } from "@/lib/agent/types";
import { twimlHangup, twimlPath, twimlSay } from "./twilio";

const goodbye: Record<Lang, string> = {
  en: "Thank you for your time. Goodbye!",
  hinglish: "Aapke samay ke liye dhanyavaad. Namaste!",
  hi: "आपके समय के लिए धन्यवाद। नमस्ते!",
  ta: "உங்கள் நேரத்திற்கு நன்றி. வணக்கம்!",
  kn: "ನಿಮ್ಮ ಸಮಯಕ್ಕಾಗಿ ಧನ್ಯವಾದಗಳು. ನಮಸ್ಕಾರ!",
};

const maxTurns = 6;
const finalStatuses = new Set(["resolved", "rto", "opted_out", "handed_off", "closed", "no_reply"]);

export interface GatherParams {
  conversationId: string;
  SpeechResult?: string;
  /** One-based turn from the action URL. */
  turn?: number | string;
  /** Current conversation status, if known before processing the webhook. */
  status?: string;
}

export interface GatherDeps {
  handle(conversationId: string, text: string, channel: "twilio"): Promise<{
    messages: { text: string }[];
    /** Include the resulting status to end immediately after a final reply. */
    status?: string;
    finished?: boolean;
  }>;
  langOf(conversationId: string): Promise<Lang>;
  ttsUrl(text: string, lang: Lang): string;
}

export async function handleGather(params: GatherParams, deps: GatherDeps): Promise<string> {
  const { conversationId, status } = params;
  const text = params.SpeechResult?.trim();
  const turn = Number(params.turn ?? 1);
  if (!text || !Number.isInteger(turn) || turn < 1 || turn > maxTurns ||
      (status && finalStatuses.has(status))) {
    const lang = await deps.langOf(conversationId);
    return twimlHangup(deps.ttsUrl(goodbye[lang], lang));
  }

  const result = await deps.handle(conversationId, text, "twilio");
  // The customer may have switched languages during this turn.
  const lang = await deps.langOf(conversationId);
  const reply = result.messages.map(({ text }) => text.trim()).filter(Boolean).join(" ");
  if (!reply) return twimlHangup();
  if (result.finished || (result.status && finalStatuses.has(result.status))) {
    return twimlHangup(deps.ttsUrl(reply, lang));
  }
  if (turn === maxTurns) {
    return twimlHangup(deps.ttsUrl(`${reply} ${goodbye[lang]}`, lang));
  }
  return twimlSay(lang, deps.ttsUrl(reply, lang), twimlPath(conversationId, turn + 1));
}

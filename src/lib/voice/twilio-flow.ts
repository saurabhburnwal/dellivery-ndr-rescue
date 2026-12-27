import type { Lang } from "@/lib/agent/types";
import { twimlHangup, twimlPath, twimlSay, twimlWait } from "./twilio";

const goodbye: Record<Lang, string> = {
  en: "Thank you for your time. Goodbye!",
  hinglish: "Aapke samay ke liye dhanyavaad. Namaste!",
  hi: "आपके समय के लिए धन्यवाद। नमस्ते!",
  ta: "உங்கள் நேரத்திற்கு நன்றி. வணக்கம்!",
  kn: "ನಿಮ್ಮ ಸಮಯಕ್ಕಾಗಿ ಧನ್ಯವಾದಗಳು. ನಮಸ್ಕಾರ!",
};

const askAgain: Record<Lang, string> = {
  en: "Sorry, we couldn't hear you. Please say your answer now.",
  hinglish: "Maaf kijiye, aapki awaaz nahi aayi. Ab apna jawab boliye.",
  hi: "माफ़ कीजिए, हमें आपकी आवाज़ सुनाई नहीं दी। अब अपना जवाब बोलिए।",
  ta: "மன்னிக்கவும், உங்கள் குரல் கேட்கவில்லை. இப்போது உங்கள் பதிலைச் சொல்லுங்கள்.",
  kn: "ಕ್ಷಮಿಸಿ, ನಿಮ್ಮ ಧ್ವನಿ ಕೇಳಿಸಲಿಲ್ಲ. ಈಗ ನಿಮ್ಮ ಉತ್ತರ ಹೇಳಿ.",
};

const oneMoment: Record<Lang, string> = {
  en: "One moment, please.",
  hinglish: "Bas ek pal, please.",
  hi: "कृपया एक पल रुकिए।",
  ta: "தயவுசெய்து ஒரு நிமிடம் காத்திருங்கள்.",
  kn: "ದಯವಿಟ್ಟು ಒಂದು ಕ್ಷಣ ಕಾಯಿರಿ.",
};

const followUp: Record<Lang, string> = {
  en: "Our team will follow up by message. Thank you.",
  hinglish: "Hamari team aapko message karegi. Dhanyavaad.",
  hi: "हमारी टीम आपको संदेश भेजेगी। धन्यवाद।",
  ta: "எங்கள் குழு உங்களுக்கு குறுஞ்செய்தி அனுப்பும். நன்றி.",
  kn: "ನಮ್ಮ ತಂಡ ನಿಮಗೆ ಸಂದೇಶ ಕಳುಹಿಸುತ್ತದೆ. ಧನ್ಯವಾದಗಳು.",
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

interface TurnResult {
  messages: { text: string }[];
  /** Include the resulting status to end immediately after a final reply. */
  status?: string;
  finished?: boolean;
}

export interface GatherDeps {
  handle(conversationId: string, text: string, channel: "twilio"): Promise<TurnResult>;
  /** Null if speech was disabled while the turn was running. */
  langOf(conversationId: string, resultStatus?: string): Promise<Lang | null>;
  ttsUrl(text: string, lang: Lang): string;
  /** Makes the next callback absolute and signs it. */
  link(path: string): string;
}

export function validTurn(turn: number) {
  return Number.isInteger(turn) && turn >= 1 && turn <= maxTurns;
}

export async function handleGather(params: GatherParams, deps: GatherDeps): Promise<string> {
  const { conversationId, status } = params;
  const text = params.SpeechResult?.trim();
  const turn = Number(params.turn ?? 1);
  if (!text || !validTurn(turn) || (status && finalStatuses.has(status))) {
    const lang = await deps.langOf(conversationId);
    // The first silence gets one more chance. Another one ends the call.
    if (lang && !text && turn === 1 && !(status && finalStatuses.has(status))) {
      return twimlSay(lang, deps.ttsUrl(askAgain[lang], lang), deps.link(twimlPath(conversationId, 2)));
    }
    return twimlHangup(lang ? deps.ttsUrl(goodbye[lang], lang) : undefined);
  }

  const result = await deps.handle(conversationId, text, "twilio");
  // The customer may have switched languages during this turn.
  const lang = await deps.langOf(conversationId, result.status);
  return lang ? turnReply(conversationId, turn, result, lang, deps) : twimlHangup();
}

export function turnReply(
  conversationId: string, turn: number, result: TurnResult, lang: Lang, { ttsUrl, link }: Pick<GatherDeps, "ttsUrl" | "link">,
) {
  const reply = result.messages.map(({ text }) => text.trim()).filter(Boolean).join(" ");
  if (!reply) return twimlHangup();
  if (result.finished || (result.status && finalStatuses.has(result.status))) {
    return twimlHangup(ttsUrl(reply, lang));
  }
  if (turn === maxTurns) {
    return twimlHangup(ttsUrl(`${reply} ${goodbye[lang]}`, lang));
  }
  return twimlSay(lang, ttsUrl(reply, lang), link(twimlPath(conversationId, turn + 1)));
}

export function waitForReply(
  url: string, startedAt: number, first: boolean, lang: Lang, ttsUrl: GatherDeps["ttsUrl"],
) {
  const remaining = Math.ceil((startedAt + 60_000 - Date.now()) / 1000);
  if (remaining <= 0) return twimlHangup(ttsUrl(followUp[lang], lang));

  // Trial limit is 10 hops. 4 + 4 × 14 = 60 seconds in at most 5 redirects.
  // 2 Gather actions + 2 waits covering the 10s slot extractor + 5 for a slow booking = 9.
  const pause = Math.min(remaining, first ? 4 : 14);
  return twimlWait(url, pause, first ? ttsUrl(oneMoment[lang], lang) : undefined);
}

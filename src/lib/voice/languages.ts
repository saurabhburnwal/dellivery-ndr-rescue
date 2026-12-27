import type { Lang } from "@/lib/agent/types";
import { VoiceUnavailableError } from "./provider";

export const languageCodes = {
  en: "en-IN",
  hinglish: "hi-IN",
  hi: "hi-IN",
  ta: "ta-IN",
  kn: "kn-IN",
} as const satisfies Record<Lang, string>;

export function fromLanguageCode(code: string | null | undefined, transcript: string, hint?: Lang): Lang {
  if (hint === "hinglish") {
    // Transliteration may omit the detected language or tag Latin text as English.
    if (/[\u0900-\u0dff]/.test(transcript)) throw new VoiceUnavailableError();
    return "hinglish";
  }
  if (!code) return hint ?? "en";
  switch (code.toLowerCase().split("-")[0]) {
    case "hi":
      // Mixed Devanagari and English words are still native-script Hindi.
      return /[a-z]/i.test(transcript) && !/[\u0900-\u097f]/.test(transcript)
        ? "hinglish"
        : "hi";
    case "ta":
      return "ta";
    case "kn":
      return "kn";
    default:
      return "en";
  }
}

import type { Lang } from "@/lib/agent/types";

export const languageCodes = {
  en: "en-IN",
  hinglish: "hi-IN",
  hi: "hi-IN",
  ta: "ta-IN",
  kn: "kn-IN",
} as const satisfies Record<Lang, string>;

export function fromSarvamLanguage(code: string | null, transcript: string): Lang {
  switch (code?.toLowerCase().split("-")[0]) {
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

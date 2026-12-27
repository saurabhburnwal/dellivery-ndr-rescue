import type { Lang } from "@/lib/agent/types";

export const nativeNames: Record<Lang, string> = {
  en: "English", hinglish: "Hinglish", hi: "हिन्दी", ta: "தமிழ்", kn: "ಕನ್ನಡ",
};
export const languages: Record<Lang, string> = {
  en: "English", hinglish: "Hinglish", hi: "Hindi", ta: "Tamil", kn: "Kannada",
};
export const languageCodes = Object.keys(languages) as Lang[];
export const languageTag = (lang: Lang) => lang === "hinglish" ? "hi-Latn" : lang;
export function languageLabel(lang: Lang) {
  return nativeNames[lang] === languages[lang] ? languages[lang] : languages[lang] + " / " + nativeNames[lang];
}

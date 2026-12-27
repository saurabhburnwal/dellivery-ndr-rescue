import { landmarkAfter, landmarkBefore, streetEnd } from "./agent/lexicon";

// A house placeholder can still be followed by the real street and landmark.
// All address read-backs include the six-digit pincode, in every language.
export function hasAddressDetails(text: string) {
  return text.includes("[HOUSE]") || /(?<![\p{L}\p{Nd}])\p{Nd}{6,}/u.test(text)
    || streetEnd.test(text) || landmarkBefore.test(text) || landmarkAfter.test(text);
}

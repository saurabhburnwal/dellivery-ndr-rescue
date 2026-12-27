import { addressChange, affirmative, landmarkAfter, landmarkBefore, negative, normalize, question, streetEnd } from "./lexicon";
import { containsMaskedToken } from "./pii";
import type { AgentState } from "./types";

type AddressParts = AgentState["collected"];
const required = ["line1", "landmark", "pincode"] as const;

export function missingFields(parts: AddressParts) {
  return required.filter(field => !parts[field]);
}

const unit = /\[HOUSE\]|\b(?:flat|house|door|plot|office|room|kiosk|shop|unit|no\.?)\s*#?\s*[a-z]?\d/iu;
const pinLabel = /(?:\bpin(?:\s*code)?|पिन(?:कोड)?|பின்(?:கோடு)?|ಪಿನ್(?:‌?\s*ಕೋಡ್)?)\s*(?:is|:|-)?\s*$/iu;
const numberAtStart = /^(?:[\p{L}\p{M}]{1,3}\s*)?\d{1,4}[a-z]?\s+/iu;

function clean(value: string) {
  return value.replace(/^[\s,.:;।-]+|[\s,.:;।-]+$/g, "").replace(/\s+/g, " ");
}

function street(value: string) {
  let body = clean(value)
    .replace(/^(?:yes|yep|ok|okay|haan|जी|हाँ|சரி|ಹೌದು|no|sorry|actually|wait)[,\s]+/iu, "")
    .replace(/^(?:(?:my|new|full|correct)\s+)?(?:address|पता|முகவரி|வಿಳಾಸ)\s*(?:is|:)?\s*/iu, "")
    .replace(/^(?:please |pls )?(?:use|make it|change (?:it )?to|it is|it's)\s+/i, "");

  body = body.replace(/^(?:नया पता|ಹೊಸ ವಿಳಾಸ|புது அட்ரஸ்|புதிய முகவரி)\s*/u, "");

  // Labeled units and street numbers often follow a long explanation of the move.
  const anchor = body.search(/\[HOUSE\]|\b(?:kiosk|room|shop|office|unit)\s+\d|(?:^|\s)[a-z]?\d{1,4}[a-z]?(?=[,\s])/i);
  if (anchor > 0 && !numberAtStart.test(body) && !streetEnd.test(body.slice(0, anchor))) {
    body = body.slice(anchor).trim();
  }
  return clean(body.replace(/\s+(?:please|pls|hai|है|कर दो|kar do|karna|வந்துட்டோம்)(?:\s+address)?$/iu, ""));
}

// With a postposition ("school ke paas"), the landmark ends at the marker.
// A comma or street suffix separates it from the house and street.
function splitBeforeLandmark(value: string) {
  const comma = value.lastIndexOf(",");
  if (comma >= 0) return [value.slice(0, comma), value.slice(comma + 1)];
  const boundary = streetEnd.exec(value);
  if (boundary && (unit.test(value) || /\d/.test(value))) {
    const end = boundary.index + boundary[0].length;
    return [value.slice(0, end), value.slice(end).replace(/^\s*(?:hai|है|வந்துட்டோம்)\s+/iu, "")];
  }
  return ["", value];
}

interface AddressOptions {
  addressPhase: boolean;
  missing?: string[];
  scheduled: boolean;
}

export function parseAddress(text: string, { addressPhase, missing, scheduled }: AddressOptions): AddressParts {
  const parts: AddressParts = {};
  const pin = [...text.matchAll(/\b\d{6}\b/g)].at(-1) ?? /\b\d{4,7}\b(?!-\d)/.exec(text);
  let body = text;
  if (pin) {
    const before = text.slice(0, pin.index);
    const labelled = pinLabel.test(before);
    if (pin[0].length === 6 || labelled || addressPhase || /,\s*$/.test(before)) {
      parts.pincode = pin[0];
      // Ignore PIN corrections and accompanying apologies as street candidates.
      body = clean(before.replace(pinLabel, ""));
      const after = text.slice(pin.index + pin[0].length);
      if (unit.test(after) || landmarkBefore.test(after) || streetEnd.test(after)) {
        body = clean(body + " " + after);
      }
    }
  }
  // Require a label so names such as "City Hospital" remain landmarks.
  const city = /(?:\bcity|शहर|நகரம்|ನಗರ)\s*(?:is\b|:|=)\s*([^,;.!?।]+)/iu.exec(body);
  if (city) {
    parts.city = clean(city[1]);
    body = clean(body.replace(city[0], ""));
  }
  if (!body || (containsMaskedToken(body) && !unit.test(body))) return parts;

  const prefix = landmarkBefore.exec(body);
  const suffix = landmarkAfter.exec(body);
  let line = body;
  let landmark = "";
  if (prefix) {
    line = body.slice(0, prefix.index);
    landmark = body.slice(prefix.index + prefix[0].length).replace(/^[\s:.,]*(?:is\s+)?/i, "");
  } else if (suffix) {
    [line, landmark] = splitBeforeLandmark(body.slice(0, suffix.index));
  }
  if (landmark) {
    parts.landmark = clean(landmark.replace(/\s+(?:hai|है|இருக்கு|ಇದೆ|please)$/iu, ""));
  }

  const candidate = street(line);
  if (!candidate || containsMaskedToken(candidate.replaceAll("[HOUSE]", ""))) return parts;
  if (unit.test(candidate) || streetEnd.test(candidate) || (!scheduled && numberAtStart.test(candidate))) {
    parts.line1 = candidate;
  } else if (addressPhase && !scheduled && !parts.landmark && !addressChange.test(body)) {
    // Only infer a free-form answer where the question identifies the field.
    const words = normalize(candidate);
    if (words.length < 3 || affirmative.test(words) || negative.test(words) || question.test(words)) return parts;
    if (missing?.length === 1 && !parts.pincode) {
      if (missing[0] === "landmark") parts.landmark = candidate;
      if (missing[0] === "line1") parts.line1 = candidate;
    }
  }
  return parts;
}

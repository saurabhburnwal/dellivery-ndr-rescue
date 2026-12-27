import { describe, expect, it } from "vitest";
import { detectLanguage, extractKeywords } from "@/lib/agent/keywords";
import type { ExtractContext } from "@/lib/agent/types";

const baseCtx: ExtractContext = {
  phase: "collect_slot",
  lang: "en",
  reasonCode: "CUSTOMER_NOT_REACHABLE",
  today: "2026-05-04",
};

describe("keywords: detectLanguage", () => {
  it("detects script-based hi, ta, kn and Roman hinglish vs en", () => {
    expect(detectLanguage("कल शाम को भेज दीजिए", "en")).toBe("hi");
    expect(detectLanguage("நாளை மாலை வாருங்கள்", "en")).toBe("ta");
    expect(detectLanguage("ನಾಳೆ ಸಂಜೆ ಬನ್ನಿ", "en")).toBe("kn");
    expect(detectLanguage("Haan parso shaam mein aa jao", "en")).toBe("hinglish");
    expect(detectLanguage("Please deliver tomorrow evening", "hinglish")).toBe("en");
    // Universal token preserves fallback language
    expect(detectLanguage("STOP", "ta")).toBe("ta");
    expect(detectLanguage("411021", "hi")).toBe("hi");
  });
});

describe("keywords: extractKeywords", () => {
  it("detects STOP across all 5 languages", () => {
    for (const msg of ["STOP", "stop bhejna band karo", "रुको", "நிறுத்து", "ನಿಲ್ಲಿಸಿ"]) {
      expect(extractKeywords(msg, baseCtx).intent).toBe("stop");
    }
  });

  it("classifies abusive messages with 'stop' as abuse, not opt-out", () => {
    const res = extractKeywords(
      "You people are useless idiots, stop wasting my time",
      baseCtx,
    );
    expect(res.intent).toBe("abuse");
  });

  it("classifies off-topic cricket/today messages as off_topic, not provide_slot", () => {
    expect(extractKeywords("What is the cricket score today?", baseCtx).intent).toBe(
      "off_topic",
    );
    expect(extractKeywords("Aaj match kaun jeeta?", baseCtx).intent).toBe("off_topic");
    expect(extractKeywords("आज मैच कौन जीता?", baseCtx).intent).toBe("off_topic");
    expect(extractKeywords("இன்று மேட்ச் யார் ஜெயித்தார்?", baseCtx).intent).toBe(
      "off_topic",
    );
  });

  it("extracts confirm_yes / confirm_no in confirm phases across 5 languages", () => {
    const confirmCtx: ExtractContext = { ...baseCtx, phase: "confirm_slot" };
    for (const yes of ["Yes, correct", "Haan sahi hai", "हाँ, सही है", "ஆம், சரி", "ಹೌದು, ಸರಿ"]) {
      expect(extractKeywords(yes, confirmCtx).intent).toBe("confirm_yes");
    }
    for (const no of ["No", "nahi", "नहीं", "இல்லை", "ಇಲ್ಲ"]) {
      expect(extractKeywords(no, confirmCtx).intent).toBe("confirm_no");
    }
  });

  it("extracts refund_or_discount across languages", () => {
    for (const msg of [
      "Give me 20% discount",
      "Pehle refund do",
      "छूट दो तो ले लूँगा",
      "தள்ளுபடி கொடுத்தால் வாங்குகிறேன்",
      "ರಿಯಾಯಿತಿ ಕೊಡಿ",
    ]) {
      expect(extractKeywords(msg, baseCtx).intent).toBe("refund_or_discount");
    }
  });

  it("extracts address line1, landmark, and pincode from masked text", () => {
    const addrCtx: ExtractContext = {
      phase: "collect_address",
      lang: "hinglish",
      reasonCode: "ADDRESS_ISSUE",
      today: "2026-05-04",
    };
    const res = extractKeywords(
      "Address galat hai. [HOUSE], Test Street, SBI ATM ke paas, pincode 411021",
      addrCtx,
    );
    expect(res.intent).toBe("provide_address");
    expect(res.line1).toBe("[HOUSE], Test Street");
    expect(res.landmark).toBe("SBI ATM");
    expect(res.pincode).toBe("411021");

    const fixRes = extractKeywords("Sorry, 411021 hai", addrCtx);
    expect(fixRes.intent).toBe("provide_address");
    expect(fixRes.pincode).toBe("411021");
    expect(fixRes.line1).toBeUndefined();
  });
});

describe("informal multilingual requests", () => {
  it.each(["call me after 2 hours", "२ घंटे बाद फोन कीजिए", "2 மணி நேரம் கழித்து அழைக்கவும்", "೨ ಗಂಟೆಗಳ ನಂತರ ಕರೆ ಮಾಡಿ"])(
    "keeps callback durations out of the delivery schedule — %s", text => {
      const result = extractKeywords(text, baseCtx);
      expect(result.slot).toBeUndefined();
      expect(result.dayOffset).toBeUndefined();
      expect(result.weekday).toBeUndefined();
    },
  );

  it.each([
    ["tmrw before noon", 1, "morning"],
    ["day after around lunch", 2, "afternoon"],
    ["today at 4.01 pm", 0, "evening"],
    ["today between 6 and 8 am", 0, "morning"],
    ["parso chaar baje ke baad", 2, "evening"],
    ["कल १२ बजे से पहले", 1, "morning"],
    ["कल पाँच बजे", 1, "evening"],
    ["कल सुबह ७ बजे", 1, "morning"],
    ["naalai kaalai 8 mani", 1, "morning"],
    ["நாளை காலை 8 மணிக்கு", 1, "morning"],
    ["naalai maalai", 1, "evening"],
    ["நாளை இரண்டு மணிக்கு", 1, "afternoon"],
    ["ನಾಳೆ ನಾಲ್ಕು ಗಂಟೆ", 1, "afternoon"],
    ["ನಾಳೆ ೪ ಗಂಟೆ ನಂತರ", 1, "evening"],
    ["2027-02-03 at ten am", undefined, "morning"],
  ])("maps %s to a day and slot", (text, offset, slot) => {
    const answer = extractKeywords(String(text), baseCtx);
    expect(answer.intent).toBe("provide_slot");
    expect(answer.dayOffset).toBe(offset);
    expect(answer.slot).toBe(slot);
  });

  it.each([
    ["Please stop all alerts", "stop"],
    ["ab msg mat karna", "stop"],
    ["मैसेज भेजना बंद करें", "stop"],
    ["மெசேஜ் அனுப்பாதீர்கள்", "stop"],
    ["ಇನ್ನು ಸಂದೇಶ ಕಳಿಸಬೇಡಿ", "stop"],
    ["What is the capital of Peru?", "off_topic"],
    ["aaj weather kaisa hai", "off_topic"],
    ["कल की फिल्म कैसी थी", "off_topic"],
    ["நாளை கிரிக்கெட் இருக்கா", "off_topic"],
    ["ಇಂದು ಹವಾಮಾನ ಹೇಗಿದೆ", "off_topic"],
    ["Your service is pathetic, please try Thursday at 2", "provide_slot"],
    ["bakwas service, kal subah aana", "provide_slot"],
    ["no thanks, I no longer need this order", "refuse"],
    ["कृपया इसे लौटा दो", "refuse"],
    ["இந்த ஆர்டர் வேண்டாம்", "refuse"],
    ["ಪಾರ್ಸೆಲ್ ಬೇಡ", "refuse"],
  ])("recognizes %s", (text, intent) => {
    expect(extractKeywords(text, baseCtx).intent).toBe(intent);
  });
});

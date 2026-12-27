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

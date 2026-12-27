import { describe, expect, it } from "vitest";
import { checkBudget, nextUsage } from "@/lib/voice/budget";

describe("per-conversation voice budget", () => {
  it("accepts exactly 12 syntheses independently of other conversations and STT", () => {
    for (let i = 0; i < 12; i++) expect(checkBudget("calls", "tts", 1)).toBe(true);
    expect(checkBudget("calls", "tts", 1)).toBe(false);
    expect(checkBudget("calls", "stt", 1)).toBe(true);
    expect(checkBudget("other", "tts", 1)).toBe(true);
  });

  it("counts 2000 cumulative characters and never spends a rejected request", () => {
    expect(checkBudget("chars", "tts", 1900)).toBe(true);
    expect(checkBudget("chars", "tts", 101)).toBe(false);
    expect(checkBudget("chars", "tts", 100)).toBe(true);
    expect(checkBudget("chars", "tts", 1)).toBe(false);
  });

  it("accepts exactly 180 seconds, including fractional clips", () => {
    expect(checkBudget("audio", "stt", 179.5)).toBe(true);
    expect(checkBudget("audio", "stt", 1)).toBe(false);
    expect(checkBudget("audio", "stt", 0.5)).toBe(true);
    expect(checkBudget("audio", "stt", 0.01)).toBe(false);
    expect(checkBudget("audio", "tts", 1)).toBe(true);
  });

  it("calculates usage without mutating the input or permitting invalid credits", () => {
    const used = { ttsCalls: 1, ttsCharacters: 10, sttSeconds: 5 };
    expect(nextUsage(used, "tts", 20)).toEqual({ ...used, ttsCalls: 2, ttsCharacters: 30 });
    expect(nextUsage(used, "stt", 3)).toEqual({ ...used, sttSeconds: 8 });
    expect(used).toEqual({ ttsCalls: 1, ttsCharacters: 10, sttSeconds: 5 });
    for (const invalid of [0, -1, NaN, Infinity]) {
      expect(nextUsage(used, "tts", invalid)).toBeNull();
      expect(nextUsage(used, "stt", invalid)).toBeNull();
    }
    expect(nextUsage(used, "tts", 0.5)).toBeNull();
  });
});

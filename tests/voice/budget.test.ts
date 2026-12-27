import { describe, expect, it } from "vitest";
import { checkBudget } from "@/lib/voice/budget";
import { voiceDatabase } from "./database";

voiceDatabase("calls", "other", "chars", "audio");

describe("per-conversation voice budget", () => {
  it("reserves exactly 12 concurrent syntheses independently of other conversations and STT", async () => {
    const attempts = await Promise.all(Array.from({ length: 16 }, () => checkBudget("calls", "tts", 1)));
    expect(attempts.filter(Boolean)).toHaveLength(12);
    expect(await checkBudget("calls", "tts", 1)).toBe(false);
    expect(await checkBudget("calls", "stt", 1)).toBe(true);
    expect(await checkBudget("other", "tts", 1)).toBe(true);
  });

  it("counts 2000 cumulative characters and never spends a rejected request", async () => {
    expect(await checkBudget("chars", "tts", 1900)).toBe(true);
    expect(await checkBudget("chars", "tts", 101)).toBe(false);
    expect(await checkBudget("chars", "tts", 100)).toBe(true);
    expect(await checkBudget("chars", "tts", 1)).toBe(false);
  });

  it("accepts exactly 180 seconds, including fractional clips", async () => {
    expect(await checkBudget("audio", "stt", 179.5)).toBe(true);
    expect(await checkBudget("audio", "stt", 1)).toBe(false);
    expect(await checkBudget("audio", "stt", 0.5)).toBe(true);
    expect(await checkBudget("audio", "stt", 0.01)).toBe(false);
    expect(await checkBudget("audio", "tts", 1)).toBe(true);
  });

  it("rejects invalid credits and missing conversations", async () => {
    for (const invalid of [0, -1, NaN, Infinity]) {
      expect(await checkBudget("calls", "tts", invalid)).toBe(false);
      expect(await checkBudget("calls", "stt", invalid)).toBe(false);
    }
    expect(await checkBudget("calls", "tts", 0.5)).toBe(false);
    expect(await checkBudget("missing", "tts", 1)).toBe(false);
  });
});

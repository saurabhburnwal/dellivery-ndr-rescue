import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtractContext } from "@/lib/agent/types";

const geminiGenerateMock = vi.fn();
const groqCreateMock = vi.fn();

vi.mock("@google/genai", () => ({
  GoogleGenAI: vi.fn().mockImplementation(function GoogleGenAIMock() {
    return { models: { generateContent: geminiGenerateMock } };
  }),
}));

vi.mock("groq-sdk", () => ({
  default: vi.fn().mockImplementation(function GroqMock() {
    return { chat: { completions: { create: groqCreateMock } } };
  }),
}));

import { createLlmExtractor, LLM_TIMEOUT_MS } from "@/lib/agent/llm";

const ctx: ExtractContext = {
  phase: "collect_slot",
  lang: "en",
  reasonCode: "CUSTOMER_NOT_REACHABLE",
  today: "2026-12-28",
};

afterEach(() => {
  vi.useRealTimers();
  geminiGenerateMock.mockReset();
  groqCreateMock.mockReset();
});

describe("llm: Gemini -> Groq -> keyword fallback with 6s AbortSignal timeout", () => {
  it("uses 6000ms timeout and passes AbortSignal to Gemini", async () => {
    expect(LLM_TIMEOUT_MS).toBe(6000);
    geminiGenerateMock.mockResolvedValueOnce({
      text: JSON.stringify({ intent: "provide_slot", language: "en", dayOffset: 1, slot: "evening" }),
      usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 10 },
    });

    const extract = createLlmExtractor({ geminiKey: "g-key", groqKey: "q-key" });
    const res = await extract("tomorrow evening", ctx);

    expect(res.intent).toBe("provide_slot");
    expect(res.usage?.provider).toBe("gemini");
    expect(geminiGenerateMock).toHaveBeenCalledTimes(1);
    const callArg = geminiGenerateMock.mock.calls[0][0];
    expect(callArg.config.abortSignal).toBeInstanceOf(AbortSignal);
    expect(groqCreateMock).not.toHaveBeenCalled();
  });

  it("falls back from Gemini to Groq with signal, then to keywords on failure", async () => {
    geminiGenerateMock.mockRejectedValueOnce(new Error("Gemini 503"));
    groqCreateMock.mockResolvedValueOnce({
      choices: [{ message: { content: JSON.stringify({ intent: "want_prepaid", language: "en" }) } }],
      usage: { prompt_tokens: 30, completion_tokens: 12 },
    });

    const extract = createLlmExtractor({ geminiKey: "g-key", groqKey: "q-key" });
    const res = await extract("pay online", ctx);

    expect(res.intent).toBe("want_prepaid");
    expect(res.usage?.provider).toBe("groq");
    expect(groqCreateMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);

    // When both fail, falls back cleanly to keyword extractor.
    geminiGenerateMock.mockRejectedValueOnce(new Error("Gemini down"));
    groqCreateMock.mockRejectedValueOnce(new Error("Groq down"));
    const fallback = await extract("kal shaam ko bhej do", ctx);
    expect(fallback.intent).toBe("provide_slot");
    expect(fallback.slot).toBe("evening");
    expect(fallback.usage?.provider).toBe("keyword");
  });

  it("aborts hung calls at 6s without unhandled rejections and falls back", async () => {
    vi.useFakeTimers();
    const unhandled: unknown[] = [];
    const onUnhandled = (err: unknown) => unhandled.push(err);
    process.on("unhandledRejection", onUnhandled);

    let geminiSignal: AbortSignal | undefined;
    let groqSignal: AbortSignal | undefined;

    // Simulate hung SDK calls that later reject after abort.
    geminiGenerateMock.mockImplementationOnce((params: { config?: { abortSignal?: AbortSignal } }) => {
      geminiSignal = params.config?.abortSignal;
      return new Promise((_, reject) => {
        geminiSignal?.addEventListener("abort", () => {
          setTimeout(() => reject(new Error("late gemini abort")), 10);
        });
      });
    });

    groqCreateMock.mockImplementationOnce((_body: unknown, opts?: { signal?: AbortSignal }) => {
      groqSignal = opts?.signal;
      return new Promise((_, reject) => {
        groqSignal?.addEventListener("abort", () => {
          setTimeout(() => reject(new Error("late groq abort")), 10);
        });
      });
    });

    try {
      const extract = createLlmExtractor({ geminiKey: "g-key", groqKey: "q-key" });
      const pending = extract("tomorrow morning", ctx);

      await vi.advanceTimersByTimeAsync(6050);
      await vi.advanceTimersByTimeAsync(6050);

      const res = await pending;
      expect(geminiSignal?.aborted).toBe(true);
      expect(groqSignal?.aborted).toBe(true);
      expect(res.intent).toBe("provide_slot");
      expect(res.slot).toBe("morning");
      expect(res.usage?.provider).toBe("keyword");
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});

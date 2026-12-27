import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtractContext } from "@/lib/agent/types";
import { agentStep, openingMessage } from "@/lib/agent/machine";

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

describe("structured model extraction", () => {
  it("uses the same enum constraints in Gemini JSON Schema as in the local validator", async () => {
    geminiGenerateMock.mockResolvedValueOnce({
      text: JSON.stringify({ intent: "provide_slot", language: "ta", dayOffset: 2, date: "2026-12-31", slot: null }),
    });
    const extract = createLlmExtractor({ geminiKey: "fake" });
    const result = await extract("naalai marunaal", ctx);
    const { config } = geminiGenerateMock.mock.calls[0][0];
    expect(config).toMatchObject({
      temperature: 0,
      responseMimeType: "application/json",
      responseJsonSchema: {
        type: "object", required: ["intent", "language"], additionalProperties: false,
        properties: {
          dayOffset: { type: "integer" },
          intent: { enum: expect.arrayContaining(["confirm_yes", "unclear", "provide_slot"]) },
          language: { enum: ["en", "hinglish", "hi", "ta", "kn"] },
          slot: { enum: ["morning", "afternoon", "evening"] },
        },
      },
    });
    expect(result).toMatchObject({ intent: "provide_slot", language: "ta", dayOffset: 2 });
    expect(result.date).toBeUndefined();
    expect(result.slot).toBeUndefined();
  });

  it.each([
    { intent: "book", language: "en" },
    { intent: "confirm_yes", language: "xx" },
    { intent: "confirm_yes", language: "hi", slot: "night" },
    { intent: "provide_slot", language: "en", dayOffset: 1.75 },
  ])("does not turn invalid model data into consent: %j", async answer => {
    geminiGenerateMock.mockResolvedValueOnce({ text: JSON.stringify(answer) });
    const extract = createLlmExtractor({ geminiKey: "fake", groqKey: "fake" });
    const result = await extract("yes", { ...ctx, phase: "confirm_slot" });
    expect(result.intent).toBe("unclear");
    expect(result.usage?.provider).toBe("gemini");
    expect(groqCreateMock).not.toHaveBeenCalled();
  });

  it("sends the same masked dialogue to Groq in JSON mode after malformed Gemini output", async () => {
    geminiGenerateMock.mockResolvedValueOnce({ text: "{broken" });
    groqCreateMock.mockResolvedValueOnce({
      choices: [{ message: { content: '{"intent":"provide_address","language":"en","landmark":" Library ","line1":null}' } }],
    });
    const extract = createLlmExtractor({ geminiKey: "fake", groqKey: "fake" });
    const result = await extract("Library", {
      ...ctx, phase: "collect_address", missingAddressFields: ["landmark"],
      lastAgentMessage: "Which landmark is close by?",
    });
    const body = groqCreateMock.mock.calls[0][0];
    expect(body).toMatchObject({ response_format: { type: "json_object" }, temperature: 0 });
    expect(body.messages[1].content).toBe(geminiGenerateMock.mock.calls[0][0].contents);
    expect(body.messages[1].content).toContain("Which landmark is close by?");
    expect(result).toMatchObject({ intent: "provide_address", landmark: "Library" });
    expect(result.line1).toBeUndefined();
  });

  it("replaces the opening with the reminder and resolves offsets against the injected IST clock", async () => {
    const ndr = {
      awb: "CHECK148", ndrId: "n", reasonCode: "CUSTOMER_NOT_REACHABLE", brand: "Example",
      preferredLanguage: "en", city: "Goa", attemptNo: 1, codAmount: 20,
    } as const;
    const deps = {
      extract: createLlmExtractor({ geminiKey: "fake" }),
      checkPincode: async () => ({ serviceable: true }),
      now: () => new Date("2026-12-30T19:00:00Z"), // Already Dec 31 in IST
    };
    geminiGenerateMock.mockResolvedValueOnce({
      text: '{"intent":"provide_slot","language":"en","dayOffset":1,"slot":"morning"}',
    }).mockResolvedValueOnce({ text: '{"intent":"confirm_yes","language":"en"}' });
    const { state } = openingMessage(ndr);
    const first = await agentStep({ ...state, reminderSent: true }, ndr, "next day before lunch", deps);
    const second = await agentStep(first.state, ndr, "yes that morning", deps);
    expect(second.actions).toEqual([{ type: "reattempt", date: "2027-01-01", slot: "morning" }]);
    const prompts = geminiGenerateMock.mock.calls.map(([params]) => params.contents);
    expect(prompts[0]).toContain("Quick reminder");
    expect(prompts[1]).toContain("deliver 2027-01-01 morning");
    expect(prompts[1]).not.toContain("Quick reminder");
    expect(prompts.join("")).not.toContain(ndr.awb);
  });

  it("passes the masked opening and read-back without customer identifiers", async () => {
    const ndr = {
      awb: "PRIVATE-239", ndrId: "n", reasonCode: "ADDRESS_ISSUE", brand: "Test", preferredLanguage: "en",
      firstName: "Maya", city: "Pune", codAmount: 5, attemptNo: 1,
    } as const;
    const deps = {
      extract: createLlmExtractor({ geminiKey: "fake" }),
      checkPincode: async () => ({ serviceable: true }),
      now: () => new Date("2026-12-28T02:00:00Z"),
    };
    geminiGenerateMock.mockResolvedValueOnce({ text: JSON.stringify({
      intent: "provide_address", language: "en", line1: "[HOUSE] First Road", landmark: "Museum", pincode: "411001",
    }) }).mockResolvedValueOnce({ text: '{"intent":"confirm_yes","language":"en"}' });
    const opened = openingMessage(ndr);
    const read = await agentStep(opened.state, ndr, "Maya, Flat 839 First Road, near Museum 411001, 9876543210", deps);
    const done = await agentStep(read.state, ndr, "OK please save it", deps);
    expect(done.actions[0]).toMatchObject({ type: "address", line1: "Flat 839 First Road" });
    const [first, second] = geminiGenerateMock.mock.calls.map(([params]) => params.contents);
    expect(first).toContain("Hi [NAME]");
    expect(first).toContain("[PHONE]");
    expect(second).toContain("confirm_address");
    expect(second).toContain("save new address");
    expect(second).toContain("Reply Yes to save it.");
    expect(second).not.toContain("First Road");
    expect(first + second).not.toMatch(/Maya|PRIVATE-239|839|9876543210/);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleGenAI } from "@google/genai";
import Groq from "groq-sdk";
import { getEnv } from "@/lib/env";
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

beforeEach(() => {
  vi.stubEnv("GEMINI_MODEL", "test-gemini");
  vi.stubEnv("GROQ_MODEL", "test-groq");
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  geminiGenerateMock.mockReset();
  groqCreateMock.mockReset();
});

describe("llm: Gemini -> Groq -> keyword fallback", () => {
  it("uses a 4s timeout and passes AbortSignal to Gemini", async () => {
    expect(LLM_TIMEOUT_MS).toBe(4000);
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
    geminiGenerateMock.mockRejectedValueOnce({ status: 503 });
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

  it("aborts hung calls at 4s without unhandled rejections and falls back", async () => {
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

      await vi.advanceTimersByTimeAsync(3999);
      expect(groqCreateMock).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(groqCreateMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(4050);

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

const keys = { geminiKey: "private-gemini-key", groqKey: "private-groq-key" };
const text = '{"intent":"question","language":"en"}';
const groqAnswer = { choices: [{ message: { content: text } }] };

describe("ordered model lists", () => {
  it("uses both defaults for empty lists and advances on 5xx or non-JSON without SDK retries", async () => {
    vi.stubEnv("GEMINI_MODEL", " , , ");
    vi.stubEnv("GROQ_MODEL", "");
    expect(getEnv()).toMatchObject({
      GEMINI_MODEL: "gemini-3.5-flash-lite,gemini-3.1-flash-lite",
      GROQ_MODEL: "qwen/qwen3.8-27b,openai/gpt-oss-20b",
    });
    geminiGenerateMock.mockRejectedValueOnce({ status: 502 }).mockResolvedValueOnce({ text: "bad" });
    groqCreateMock.mockResolvedValueOnce({ choices: [] }).mockResolvedValueOnce(groqAnswer);
    const result = await createLlmExtractor(keys)("where is it?", ctx);

    expect(geminiGenerateMock.mock.calls.map(([arg]) => arg.model)).toEqual([
      "gemini-3.5-flash-lite", "gemini-3.1-flash-lite",
    ]);
    expect(geminiGenerateMock.mock.invocationCallOrder[1]).toBeLessThan(groqCreateMock.mock.invocationCallOrder[0]);
    expect(groqCreateMock.mock.calls.map(([arg]) => arg.model)).toEqual([
      "qwen/qwen3.8-27b", "openai/gpt-oss-20b",
    ]);
    expect(result.usage?.model).toBe("openai/gpt-oss-20b");
    expect(GoogleGenAI).toHaveBeenCalledWith(expect.objectContaining({
      httpOptions: expect.objectContaining({ retryOptions: { attempts: 1 } }),
    }));
    expect(Groq).toHaveBeenCalledWith(expect.objectContaining({ maxRetries: 0 }));
  });

  it("trims IDs, drops blanks, skips 429 and 404 immediately, and logs only safe metadata", async () => {
    vi.useFakeTimers();
    vi.stubEnv("GEMINI_MODEL", " limited , ,gone, ");
    vi.stubEnv("GROQ_MODEL", " , bad-json,  good ,unused ");
    expect(getEnv()).toMatchObject({ GEMINI_MODEL: "limited,gone", GROQ_MODEL: "bad-json,good,unused" });
    const customer = "Maya 9876543210";
    geminiGenerateMock
      .mockRejectedValueOnce({ status: 429, message: customer + keys.geminiKey })
      .mockRejectedValueOnce({ status: 404, error: { message: "private body" } });
    groqCreateMock.mockResolvedValueOnce({ choices: [{ message: { content: customer } }] })
      .mockResolvedValueOnce(groqAnswer);

    const result = await createLlmExtractor(keys)(customer, ctx);
    expect(result.usage?.model).toBe("good");
    expect(groqCreateMock).toHaveBeenCalledTimes(2);
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ['[llm] provider=gemini model="limited" status=429'],
      ['[llm] provider=gemini model="gone" status=404'],
      ['[llm] provider=groq model="bad-json" status=200 invalid-json'],
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives the third call only the remaining 2s and stops before the fourth", async () => {
    vi.useFakeTimers();
    vi.stubEnv("GEMINI_MODEL", "one,two");
    vi.stubEnv("GROQ_MODEL", "three,four");
    const hung = () => new Promise(() => {});
    geminiGenerateMock.mockImplementation(hung);
    groqCreateMock.mockImplementation(hung);
    const pending = createLlmExtractor(keys)("tomorrow morning", ctx);
    await vi.advanceTimersByTimeAsync(4000);
    expect(geminiGenerateMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(4000);
    const signal = groqCreateMock.mock.calls[0][1].signal;
    await vi.advanceTimersByTimeAsync(1999);
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal.aborted).toBe(true);
    expect((await pending).usage?.provider).toBe("keyword");
    expect(groqCreateMock).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledTimes(3);
    expect(console.warn).toHaveBeenLastCalledWith('[llm] provider=groq model="three" status=timeout');
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("per-provider model cooldowns", () => {
  it("shares skips across turns, uses keywords immediately when all are skipped and expires a 404 at 10m", async () => {
    vi.useFakeTimers();
    vi.stubEnv("GEMINI_MODEL", "shared");
    vi.stubEnv("GROQ_MODEL", "shared");
    geminiGenerateMock.mockRejectedValueOnce({ status: 404 }).mockResolvedValueOnce({ text });
    groqCreateMock.mockRejectedValueOnce({ status: 429, headers: new Headers({ "Retry-After": "3" }) })
      .mockResolvedValue(groqAnswer);

    const turn = () => createLlmExtractor(keys)("tomorrow morning", ctx);
    expect((await turn()).usage?.provider).toBe("keyword");
    await vi.advanceTimersByTimeAsync(2999);
    expect(await turn()).toMatchObject({ slot: "morning", usage: { provider: "keyword" } });
    expect(geminiGenerateMock).toHaveBeenCalledTimes(1);
    expect(groqCreateMock).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect((await turn()).usage?.provider).toBe("groq");
    await vi.advanceTimersByTimeAsync(596_999);
    expect((await turn()).usage?.provider).toBe("groq");
    await vi.advanceTimersByTimeAsync(1);
    expect((await turn()).usage?.provider).toBe("gemini");
  });

  it.each([
    { model: "fallback", error: {}, ms: 20_000 },
    { model: "capped", error: { headers: { "retry-after": "120" } }, ms: 60_000 },
    { model: "info", error: { errorDetails: [{ retryDelay: "2s" }] }, ms: 2000 },
    { model: "serialized", error: { message: JSON.stringify({ error: { details: [
      { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "1.5s" },
    ] } }) }, ms: 1500 },
  ])("skips only $model for $ms ms after 429", async ({ model, error, ms }) => {
    vi.useFakeTimers();
    vi.stubEnv("GEMINI_MODEL", model + ",backup");
    geminiGenerateMock.mockRejectedValueOnce({ status: 429, ...error }).mockResolvedValue({ text });
    const extract = createLlmExtractor(keys);
    expect((await extract("any news?", ctx)).usage?.model).toBe("backup");
    await vi.advanceTimersByTimeAsync(ms - 1);
    expect((await extract("any news?", ctx)).usage?.model).toBe("backup");
    await vi.advanceTimersByTimeAsync(1);
    expect((await extract("any news?", ctx)).usage?.model).toBe(model);
    expect(groqCreateMock).not.toHaveBeenCalled();
  });

  it("retains an HTTP-date Retry-After when Gemini drops the response headers", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T00:00:00Z"));
    vi.stubEnv("GEMINI_MODEL", "header-date");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, {
      status: 429, headers: { "Retry-After": new Date(Date.now() + 5000).toUTCString() },
    })));
    geminiGenerateMock.mockImplementationOnce(async () => {
      const options = vi.mocked(GoogleGenAI).mock.calls[0][0]?.httpOptions;
      await options?.fetch?.("https://example.invalid");
      throw Object.assign(new Error("rate limited"), { status: 429 });
    }).mockResolvedValueOnce({ text });
    const extract = createLlmExtractor({ geminiKey: "fake" });
    await extract("where?", ctx);
    await vi.advanceTimersByTimeAsync(4999);
    expect((await extract("where?", ctx)).usage?.provider).toBe("keyword");
    await vi.advanceTimersByTimeAsync(1);
    expect((await extract("where?", ctx)).usage?.provider).toBe("gemini");
  });
});

describe("model pricing in INR", () => {
  it.each([
    ["gemini-3.5-flash-lite", 0.30, 2.50],
    ["gemini-3.1-flash-lite", 0.25, 1.50],
    ["qwen/qwen3.8-27b", 0.59, 0.79],
    ["openai/gpt-oss-20b", 0.59, 0.79],
    ["custom", 0.59, 2.50],
  ] as const)("prices %s including any Gemini thinking tokens", async (model, input, output) => {
    vi.stubEnv("GEMINI_MODEL", model);
    vi.stubEnv("GROQ_MODEL", model);
    geminiGenerateMock.mockResolvedValueOnce({
      text, usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 150, thoughtsTokenCount: 50 },
    });
    groqCreateMock.mockResolvedValueOnce({
      ...groqAnswer, usage: { prompt_tokens: 1000, completion_tokens: 200 },
    });
    const extract = createLlmExtractor(model.startsWith("gemini") ? { geminiKey: "g" } : { groqKey: "q" });
    const { usage } = await extract("where?", ctx);
    expect(usage).toMatchObject({ model, inputTokens: 1000, outputTokens: 200 });
    expect(usage?.costInr).toBeCloseTo((1000 * input + 200 * output) * 85 / 1_000_000, 6);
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

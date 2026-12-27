import twilio from "twilio";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isValidTwilioRequest, placeCall, twimlHangup, twimlSay,
} from "@/lib/voice/twilio";
import { handleGather, type GatherDeps } from "@/lib/voice/twilio-flow";

// Keep the SDK's actual XML serializer and webhook validator. Stub only the dialer.
const create = vi.fn();
vi.mock("twilio", async (importOriginal) => {
  const { default: sdk } = await importOriginal<{ default: typeof twilio }>();
  return { default: Object.assign(vi.fn(() => ({ calls: { create } })), sdk) };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("Twilio", () => {
  it("places an outbound call with the encoded conversation in its initial webhook", async () => {
    vi.stubEnv("TWILIO_ACCOUNT_SID", "ACtest");
    vi.stubEnv("TWILIO_AUTH_TOKEN", "test-token");
    vi.stubEnv("TWILIO_FROM_NUMBER", "+15555550100");
    create.mockResolvedValueOnce({ sid: "CAexample", status: "queued" });
    const call = await placeCall({
      baseUrl: "https://rescue.example/", to: "+15555550101", conversationId: "a&b",
    });
    expect(twilio).toHaveBeenCalledWith("ACtest", "test-token");
    expect(create).toHaveBeenCalledWith({
      from: "+15555550100", to: "+15555550101", method: "POST",
      url: "https://rescue.example/api/voice/twilio/twiml?conversationId=a%26b",
    });
    expect(call).toEqual({ sid: "CAexample" });
  });

  it("validates the public URL and POST fields and fails closed for missing credentials", () => {
    const url = "https://rescue.example/api/voice/twilio/twiml?conversationId=c&turn=1";
    const params = { SpeechResult: "Yes", CallSid: "CAtest" };
    vi.stubEnv("TWILIO_AUTH_TOKEN", "test-token");
    const signature = twilio.getExpectedTwilioSignature("test-token", url, params);
    const req = new Request(url, { headers: { "X-Twilio-Signature": signature } });
    expect(isValidTwilioRequest(req, url, params)).toBe(true);
    expect(isValidTwilioRequest(req, url + "2", params)).toBe(false);
    expect(isValidTwilioRequest(req, url, { ...params, SpeechResult: "No" })).toBe(false);
    expect(isValidTwilioRequest(new Request(url), url, params)).toBe(false);
    vi.stubEnv("TWILIO_AUTH_TOKEN", undefined);
    expect(isValidTwilioRequest(req, url, params)).toBe(false);
  });
});

describe("TwiML", () => {
  it.each([
    ["en", "en-IN"], ["hinglish", "hi-IN"], ["hi", "hi-IN"], ["ta", "ta-IN"], ["kn", "kn-IN"],
  ] as const)("plays the audio then gathers speech in %s and escapes both URLs", (lang, code) => {
    const xml = twimlSay(lang, "https://x.example/?a=1&b=<x>", '/next?a=1&b="two"');
    expect(xml).toContain("<Play>https://x.example/?a=1&amp;b=&lt;x&gt;</Play><Gather ");
    expect(xml).toContain('input="speech"');
    expect(xml).toContain(`language="${code}"`);
    expect(xml).toContain('speechTimeout="auto"');
    expect(xml).toContain('action="/next?a=1&amp;b=&quot;two&quot;"');
    expect(xml).toContain('actionOnEmptyResult="true"');
  });

  it("plays the closing audio before hanging up", () => {
    expect(twimlHangup("/bye?x=1&z=2")).toContain("<Play>/bye?x=1&amp;z=2</Play><Hangup/>");
  });
});

function dependencies(reply: Awaited<ReturnType<GatherDeps["handle"]>>) {
  return {
    handle: vi.fn<GatherDeps["handle"]>().mockResolvedValue(reply),
    langOf: vi.fn<GatherDeps["langOf"]>().mockResolvedValue("ta"),
    ttsUrl: vi.fn<GatherDeps["ttsUrl"]>().mockReturnValue("https://rescue.example/audio"),
  };
}

describe("gather flow", () => {
  const params = { conversationId: "c&1", SpeechResult: "  Tomorrow  " };

  it("uses the updated language and carries the next turn in the callback", async () => {
    const deps = dependencies({ messages: [{ text: "சரி." }, { text: "எப்போது?" }] });
    const xml = await handleGather({ ...params, turn: "2" }, deps);
    expect(deps.handle).toHaveBeenCalledWith("c&1", "Tomorrow", "twilio");
    expect(deps.handle).toHaveBeenCalledBefore(deps.langOf);
    expect(deps.ttsUrl).toHaveBeenCalledWith("சரி. எப்போது?", "ta");
    expect(xml).toContain('language="ta-IN"');
    expect(xml).toContain('action="/api/voice/twilio/twiml?conversationId=c%261&amp;turn=3"');
    expect(xml).not.toContain("<Hangup");
  });

  it.each(["resolved", "rto", "closed", "opted_out", "handed_off", "no_reply"])(
    "plays the agent's final message once on %s", async (status) => {
      const deps = dependencies({ messages: [{ text: "நன்றி!" }], status });
      const xml = await handleGather(params, deps);
      expect(deps.ttsUrl).toHaveBeenCalledExactlyOnceWith("நன்றி!", "ta");
      expect(xml).toContain("<Hangup/>");
      expect(xml).not.toContain("<Gather");
    },
  );

  it("processes the sixth reply and closes politely even without a status", async () => {
    const deps = dependencies({ messages: [{ text: "சரி." }] });
    const xml = await handleGather({ ...params, turn: 6 }, deps);
    expect(deps.handle).toHaveBeenCalledTimes(1);
    expect(deps.ttsUrl).toHaveBeenCalledWith(expect.stringContaining("நன்றி"), "ta");
    expect(xml).toContain("<Hangup/>");
    expect(xml).not.toContain("<Gather");
  });

  it("ends an empty reply without another gather", async () => {
    const deps = dependencies({ messages: [] });
    expect(await handleGather(params, deps)).toContain("<Hangup/>");
  });

  it.each([{ turn: 7 }, { turn: "bad" }, { status: "closed" }, { SpeechResult: " " }])(
    "skips the handler for %o", async (overrides) => {
      const deps = dependencies({ messages: [] });
      expect(await handleGather({ ...params, ...overrides }, deps)).toContain("<Hangup/>");
      expect(deps.handle).not.toHaveBeenCalled();
    },
  );
});

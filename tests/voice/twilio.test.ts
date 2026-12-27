import { NextRequest } from "next/server";
import { POST as start } from "@/app/api/voice/twilio/start/route";
import { POST as twiml } from "@/app/api/voice/twilio/twiml/route";
import { POST as gather } from "@/app/api/voice/twilio/gather/route";
import { POST as status } from "@/app/api/voice/twilio/status/route";
import { login, sessionCookie } from "@/lib/auth";
import { encrypt } from "@/lib/crypto";
import { conversations, messages, voiceCalls } from "@/lib/db/schema";
import { setTakeover } from "@/lib/orchestrator";
import * as calls from "@/lib/voice/calls";
import { voiceDatabase } from "./database";
import optedOut from "../fixtures/tms/opt_out_ok.json";
import twilio from "twilio";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    vi.stubEnv("DEMO_CALL_TO", "+15555550101");
    create.mockResolvedValueOnce({ sid: "CAexample", status: "queued" });
    const call = await placeCall({
      baseUrl: "https://rescue.example/", callId: 7, conversationId: "a&b",
    });
    expect(twilio).toHaveBeenCalledWith("ACtest", "test-token");
    expect(create).toHaveBeenCalledWith({
      from: "+15555550100", to: "+15555550101", method: "POST",
      url: "https://rescue.example/api/voice/twilio/twiml?conversationId=a%26b&callId=7",
      statusCallback: "https://rescue.example/api/voice/twilio/status?conversationId=a%26b&callId=7",
      statusCallbackMethod: "POST", statusCallbackEvent: ["ringing", "answered", "completed"], timeout: 45,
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
    expect(xml).toContain('action="/api/voice/twilio/gather?conversationId=c%261&amp;turn=3"');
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

describe("Twilio HTTP callbacks", () => {
  const db = voiceDatabase("demo");
  const base = "https://rescue.example";
  const token = "temporary-token";
  const sid = "CA-outbound";

  beforeEach(async () => {
    vi.stubEnv("PUBLIC_BASE_URL", base);
    vi.stubEnv("TMS_BASE_URL", "https://tms.test");
    vi.stubEnv("SESSION_SECRET", "temporary-signing-secret");
    vi.stubEnv("OPS_USERS", "one@test.dev:first");
    vi.stubEnv("TWILIO_ACCOUNT_SID", "ACtest");
    vi.stubEnv("TWILIO_AUTH_TOKEN", token);
    vi.stubEnv("TWILIO_FROM_NUMBER", "+15555550100");
    vi.stubEnv("DEMO_CALL_TO", "+15555550101");
    await db.update(conversations).set({ tmsKeyEnc: encrypt("temporary-key") });
    await db.insert(messages).values({ conversationId: "demo", role: "agent", channel: "web", text: "Hello" });
  });

  afterEach(() => vi.unstubAllGlobals());

  async function dial() {
    create.mockResolvedValueOnce({ sid });
    const session = await login("one@test.dev", "first");
    const response = await start(new NextRequest(`${base}/api/voice/twilio/start`, {
      method: "POST", headers: { cookie: `${sessionCookie}=${session}` },
      body: JSON.stringify({ conversationId: "demo", to: "+15555550999" }),
    }));
    expect(await response.json()).toEqual({ sid });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ to: "+15555550101" }));
    return create.mock.calls[0][0];
  }

  function signed(url: string, params: Record<string, string>) {
    return new Request(url.replace(base, "https://internal.test"), {
      method: "POST", body: new URLSearchParams(params),
      headers: { "X-Twilio-Signature": twilio.getExpectedTwilioSignature(token, url, params) },
    });
  }

  it("rejects unsigned callbacks before making any state change", async () => {
    for (const route of [twiml, gather, status]) {
      expect((await route(new Request(base, { method: "POST" }))).status).toBe(403);
    }
    expect(await db.select().from(voiceCalls)).toHaveLength(0);
  });

  it("does not speak a stale greeting after takeover and release", async () => {
    const { url } = await dial();
    const greeting = vi.spyOn(calls, "greeting").mockImplementationOnce(async id => {
      await setTakeover(id, true);
      await setTakeover(id, false);
      return "Stale greeting";
    });
    try {
      const body = await (await twiml(signed(url, { CallSid: sid }))).text();
      expect(greeting).toHaveBeenCalledOnce();
      expect(body).toContain("<Hangup/>");
      expect(body).not.toContain("<Play>");
    } finally {
      greeting.mockRestore();
    }
  });

  it("signs audio, gathers a real STOP turn, plays one confirmation and hangs up", async () => {
    const { url } = await dial();
    const opening = await twiml(signed(url, { CallSid: sid }));
    const body = await opening.text();
    expect(body).toContain("https://rescue.example/api/voice/tts?");
    expect(body).toContain("&amp;sig=");
    expect(body).toContain('action="/api/voice/twilio/gather?conversationId=demo&amp;turn=1"');
    const [row] = await db.select().from(conversations);
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ ...optedOut.body, awb: row.awb }));
    vi.stubGlobal("fetch", fetchMock);
    const turn = `${base}/api/voice/twilio/gather?conversationId=demo&turn=1`;
    const result = await gather(signed(turn, { CallSid: sid, SpeechResult: "STOP" }));
    const xml = await result.text();
    expect(xml).toContain("</Play><Hangup/>");
    expect(xml).not.toContain("<Gather");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await db.select().from(conversations)).toMatchObject([{ status: "opted_out" }]);
    expect(await db.select().from(voiceCalls)).toMatchObject([{ status: "ended", twilioSid: sid }]);
    expect((await db.select().from(messages).orderBy(messages.id)).slice(1)).toMatchObject([
      { role: "customer", text: "STOP", channel: "twilio" }, { role: "agent", channel: "twilio" },
    ]);
  });

  it("ignores a different SID, records status updates and cannot reopen an ended call", async () => {
    const { statusCallback } = await dial();
    const update = (CallStatus: string, CallSid = sid) => status(signed(statusCallback, { CallStatus, CallSid }));
    await update("completed", "other");
    expect(await db.select().from(voiceCalls)).toMatchObject([{ status: "ringing" }]);
    expect((await update("in-progress")).status).toBe(204);
    expect(await db.select().from(voiceCalls)).toMatchObject([{ status: "active" }]);
    await update("completed");
    await update("in-progress");
    expect(await db.select().from(voiceCalls)).toMatchObject([{ status: "completed", endedAt: expect.any(Date) }]);
  });
});

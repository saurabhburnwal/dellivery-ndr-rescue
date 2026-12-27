import { after, NextRequest } from "next/server";
import { POST as start } from "@/app/api/voice/twilio/start/route";
import { POST as twiml } from "@/app/api/voice/twilio/twiml/route";
import { POST as gather } from "@/app/api/voice/twilio/gather/route";
import { POST as wait } from "@/app/api/voice/twilio/wait/route";
import { POST as status } from "@/app/api/voice/twilio/status/route";
import * as agent from "@/lib/agent";
import { login, sessionCookie } from "@/lib/auth";
import { encrypt } from "@/lib/crypto";
import { conversations, messages, tmsWrites, voiceCalls } from "@/lib/db/schema";
import { handleChatMessage, setTakeover } from "@/lib/orchestrator";
import * as calls from "@/lib/voice/calls";
import { readTtsToken } from "@/lib/voice/tts-url";
import { voiceDatabase } from "./database";
import optedOut from "../fixtures/tms/opt_out_ok.json";
import booked from "../fixtures/tms/reattempt_ok.json";
import twilio from "twilio";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isValidTwilioRequest, placeCall, twimlHangup, twimlSay,
} from "@/lib/voice/twilio";
import { handleGather, type GatherDeps } from "@/lib/voice/twilio-flow";

vi.mock("next/server", async importOriginal => ({
  ...await importOriginal<typeof import("next/server")>(), after: vi.fn(),
}));

// Keep the SDK's actual XML serializer and webhook validator. Stub only the dialer.
const create = vi.fn();
vi.mock("twilio", async (importOriginal) => {
  const { default: sdk } = await importOriginal<{ default: typeof twilio }>();
  return { default: Object.assign(vi.fn(() => ({ calls: { create } })), sdk) };
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("Twilio", () => {
  it("places an outbound call with the encoded conversation in its initial webhook", async () => {
    vi.stubEnv("TWILIO_ACCOUNT_SID", "ACtest");
    vi.stubEnv("TWILIO_AUTH_TOKEN", "test-token");
    vi.stubEnv("TWILIO_FROM_NUMBER", "+15555550100");
    vi.stubEnv("DEMO_CALL_TO", "+15555550101");
    vi.stubEnv("SESSION_SECRET", "twilio link test secret");
    create.mockResolvedValueOnce({ sid: "CAexample", status: "queued" });
    const call = await placeCall({
      baseUrl: "https://rescue.example/", callId: 7, conversationId: "a&b",
    });
    expect(twilio).toHaveBeenCalledWith("ACtest", "test-token");
    expect(create).toHaveBeenCalledWith({
      from: "+15555550100", to: "+15555550101",
      url: expect.stringMatching(/^https:\/\/rescue\.example\/api\/voice\/twilio\/twiml\?conversationId=a%26b&callId=7&sig=[\w-]{43}$/),
      statusCallback: expect.stringMatching(/^https:\/\/rescue\.example\/api\/voice\/twilio\/status\?conversationId=a%26b&callId=7&sig=[\w-]{43}$/),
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
    expect(xml).toMatch(/<Gather [^>]+><Play>https:\/\/x\.example\/\?a=1&amp;b=&lt;x&gt;<\/Play><\/Gather>/);
    expect(xml).toContain('timeout="10"');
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
    link: (path: string) => path,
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

  it.each([{ turn: 7 }, { turn: "bad" }, { status: "closed" }, { SpeechResult: " ", turn: 2 }])(
    "skips the handler for %o", async (overrides) => {
      const deps = dependencies({ messages: [] });
      expect(await handleGather({ ...params, ...overrides }, deps)).toContain("<Hangup/>");
      expect(deps.handle).not.toHaveBeenCalled();
    },
  );
});

it("asks once more after the first silence", async () => {
  const deps = dependencies({ messages: [] });
  const xml = await handleGather({ conversationId: "c", SpeechResult: "", turn: 1 }, deps);
  expect(deps.handle).not.toHaveBeenCalled();
  expect(xml).toContain("turn=2");
  expect(xml).not.toContain("<Hangup");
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
    vi.stubEnv("GEMINI_API_KEY", undefined);
    vi.stubEnv("GROQ_API_KEY", undefined);
    vi.stubGlobal("fetch", vi.fn());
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

  function link(xml: string, pattern: RegExp) {
    const match = xml.match(pattern);
    expect(match).toBeTruthy();
    return new URL(match![1].replaceAll("&amp;", "&"), base);
  }

  function audio(xml: string) {
    const url = link(xml, /<Play>([^<]+)<\/Play>/);
    expect([...url.searchParams.keys()]).toEqual(["t"]);
    const input = readTtsToken(url.searchParams.get("t"));
    expect(input?.conversationId).toBe("demo");
    return input!;
  }

  function expectSameReply(first: string, retry: string) {
    // Fresh encryption changes only the token. Compare its contents and the rest of the XML.
    expect(audio(retry)).toEqual(audio(first));
    const withoutToken = (xml: string) => xml.replace(/\?t=[\w-]+<\/Play>/, "</Play>");
    expect(withoutToken(retry)).toBe(withoutToken(first));
  }

  const action = (xml: string) => link(xml, /action="([^"]+)"/).href;
  const redirect = (xml: string) => link(xml, /<Redirect method="POST">([^<]+)<\/Redirect>/).href;
  const speak = (url: string, SpeechResult: string) => gather(signed(url, { CallSid: sid, SpeechResult }));

  async function openCall() {
    vi.useFakeTimers({ now: new Date("2026-12-27T06:00:00Z"),
      toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const { url, statusCallback } = await dial();
    const opening = await twiml(signed(url, { CallSid: sid }));
    return { first: action(await opening.text()), statusCallback };
  }

  async function poll(xml: string) {
    const delay = Number(xml.match(/<Pause length="(\d+)"\/>/)?.[1]);
    expect(delay).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(delay * 1000);
    const response = await wait(signed(redirect(xml), { CallSid: sid, SpeechResult: "Ignore this" }));
    expect(response.status).toBe(200);
    return response.text();
  }

  async function slowBooking(lang: agent.Lang = "en") {
    const { first } = await openCall();
    const slot = await (await speak(first, "Tomorrow evening")).text();
    return confirmBooking(action(slot), lang);
  }

  async function confirmBooking(second: string, lang: agent.Lang) {
    const [row] = await db.select().from(conversations);
    expect(row.status).toBe("awaiting_confirmation");
    await db.update(conversations).set({ lang, agentState: { ...row.agentState, lang } });
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const write = vi.fn(async () => {
      started.resolve();
      await finish.promise;
      return Response.json({ ...booked.body, awb: row.awb });
    });
    vi.stubGlobal("fetch", write);
    const start = Date.now();
    const response = speak(second, "Yes");
    await started.promise;
    await vi.advanceTimersByTimeAsync(2_999);
    const hold = await (await response).text();
    expect(hold).toContain('</Play><Pause length="4"/><Redirect');
    expect(hold).not.toContain("<Gather");
    expect(new URL(redirect(hold)).pathname).toBe("/api/voice/twilio/wait");
    expect(redirect(hold)).not.toContain("Yes");
    expect(after).toHaveBeenCalledOnce();
    async function complete() {
      finish.resolve();
      await vi.mocked(after).mock.calls[0][0];
    }
    return { hold, complete, write, start, second };
  }

  it("answers a fast turn immediately and replays a retry without processing it again", async () => {
    const { first } = await openCall();
    const step = vi.spyOn(agent, "agentStep");
    const response = await speak(first, "Tomorrow evening");
    const xml = await response.text();
    expect(response.headers.get("content-type")).toBe("text/xml");
    expect(action(xml)).toContain("turn=2");
    expect(xml).not.toContain("<Redirect");
    expectSameReply(xml, await (await speak(first, "Tomorrow evening")).text());
    expect(step).toHaveBeenCalledOnce();
    expect(after).not.toHaveBeenCalled();
    const history = await db.select().from(messages).orderBy(messages.id);
    expect(history).toHaveLength(3);
    expect(history[1]).toMatchObject({ role: "customer", clientId: expect.any(String), queuedTurn: null });
    expect(history[2].replyToId).toBe(history[1].id);
  });

  it("requires chat confirmation when Twilio withheld the address read-back", async () => {
    const { first } = await openCall();
    const http = vi.fn().mockResolvedValueOnce(Response.json({ serviceable: true }));
    vi.stubGlobal("fetch", http);
    const proposal = await (await speak(first, "42 MG Road, near CMH Hospital, Bengaluru 560038")).text();
    const [row] = await db.select().from(conversations);
    const address = row.agentState.pending;
    expect(address).toMatchObject({ type: "address", line1: "42 MG Road", pincode: "560038" });
    const answer = await (await speak(action(proposal), "Yes")).text();
    expect(audio(answer).text).toMatch(/confirm.*chat/i);
    expect(audio(answer).text).not.toContain("560038");
    expectSameReply(answer, await (await speak(action(proposal), "Yes")).text());
    expect(await db.select().from(conversations)).toMatchObject([{
      status: "awaiting_confirmation", agentState: { pending: address },
    }]);
    expect(await db.select().from(tmsWrites)).toEqual([]);
    expect(http).toHaveBeenCalledOnce();
    http.mockResolvedValueOnce(Response.json({ ...booked.body, awb: row.awb, address }));
    await handleChatMessage(row.token, "yes");
    expect(await db.select().from(tmsWrites)).toMatchObject([{ action: "address", status: "ok" }]);
    expect(http).toHaveBeenCalledTimes(2);
  });

  it("deduplicates simultaneous Gather requests in the inbox", async () => {
    const { first } = await openCall();
    const step = vi.spyOn(agent, "agentStep");
    const [one, two] = await Promise.all([speak(first, "Tomorrow evening"), speak(first, "Tomorrow evening")]);
    const answer = await one.text();
    expect(answer).toContain("<Gather");
    expectSameReply(answer, await two.text());
    expect(step).toHaveBeenCalledOnce();
    expect(await db.select().from(messages)).toHaveLength(3);
  });

  it("plays the slow turn's ordered replies in the new language on the first wait", async () => {
    const { first } = await openCall();
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const step = vi.spyOn(agent, "agentStep").mockImplementationOnce(async state => {
      started.resolve();
      await resume.promise;
      return { state: { ...state, lang: "ta" }, replies: ["சரி.", "எப்போது?"], actions: [] };
    });
    const response = speak(first, "Tomorrow");
    await started.promise;
    await vi.advanceTimersByTimeAsync(2_999);
    const hold = await (await response).text();
    expect(audio(hold).text).toBe("One moment, please.");
    resume.resolve();
    await vi.mocked(after).mock.calls[0][0];
    await db.insert(messages).values({ conversationId: "demo", role: "agent", channel: "web", text: "Unrelated" });
    const answer = await poll(hold);
    expect(audio(answer).text).toBe("சரி. எப்போது?");
    expect(answer).toContain('language="ta-IN"');
    expect(action(answer)).toContain("turn=2");
    expect(step).toHaveBeenCalledOnce();
  });

  it("keeps a slow booking alive across retries and reads its final confirmation on a later wait", async () => {
    const { hold, second, complete, write } = await slowBooking();
    const retry = await (await speak(second, "Yes")).text();
    expect(redirect(retry)).toBe(redirect(hold));
    const pending = await poll(hold);
    expect(pending).toContain("<Redirect");
    expect(pending).not.toContain("<Gather");
    await complete();
    const answer = await poll(pending);
    expect(answer).toContain("</Play><Hangup/>");
    const history = await db.select().from(messages).orderBy(messages.id);
    expect(history).toHaveLength(5);
    expect(history[1].clientId).not.toBe(history[3].clientId);
    expect(audio(answer).text).toBe(history[4].text);
    expect(write).toHaveBeenCalledOnce();
    expect(after).toHaveBeenCalledOnce();
    expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "ok", attempts: 1 }]);
  });

  it("stays below 10 hops, times out near 60s and still books once after the completed callback", async () => {
    const { first, statusCallback } = await openCall();
    const extracting = Promise.withResolvers<void>();
    const step = agent.agentStep;
    vi.spyOn(agent, "agentStep").mockImplementationOnce(async (...args) => {
      extracting.resolve();
      await new Promise(resolve => setTimeout(resolve, 10_000));
      return step(...args);
    });
    const response = speak(first, "Tomorrow evening");
    await extracting.promise;
    await vi.advanceTimersByTimeAsync(2_999);
    let xml = await (await response).text();
    let hops = 1;
    while (xml.includes("<Redirect")) {
      expect(++hops).toBeLessThan(10);
      xml = await poll(xml);
    }
    expect(hops).toBe(3);
    await vi.mocked(after).mock.calls[0][0];
    vi.mocked(after).mockClear();
    const { hold, start, complete, write } = await confirmBooking(action(xml), "en");
    hops++;
    xml = hold;
    while (xml.includes("<Redirect")) {
      expect(++hops).toBeLessThan(10);
      xml = await poll(xml);
    }
    expect(hops).toBe(9);
    expect(Date.now() - start).toBeGreaterThanOrEqual(60_000);
    expect(Date.now() - start).toBeLessThan(61_000);
    expect(audio(xml).text).toContain("follow up by message");
    expect(xml).toContain("</Play><Hangup/>");
    expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "pending" }]);
    await status(signed(statusCallback, { CallSid: sid, CallStatus: "completed" }));
    expect(await db.select().from(voiceCalls)).toMatchObject([{ status: "completed", endedAt: expect.any(Date) }]);
    await complete();
    expect(write).toHaveBeenCalledOnce();
    expect(await db.select().from(conversations)).toMatchObject([{ status: "resolved" }]);
    expect(await db.select().from(tmsWrites)).toMatchObject([{ status: "ok", attempts: 1 }]);
  });

  it.each([
    ["en", "One moment", "follow up by message"],
    ["hinglish", "ek pal", "message karegi"],
    ["hi", "एक पल", "संदेश"],
    ["ta", "காத்திருங்கள்", "குறுஞ்செய்தி"],
    ["kn", "ಒಂದು ಕ್ಷಣ", "ಸಂದೇಶ"],
  ] as const)("uses %s for both the hold and follow-up audio", async (lang, moment, followUp) => {
    const { start, hold, complete } = await slowBooking(lang);
    expect(audio(hold).lang).toBe(lang);
    expect(audio(hold).text).toContain(moment);
    await vi.advanceTimersByTimeAsync(start + 60_000 - Date.now());
    const end = await (await wait(signed(redirect(hold), { CallSid: sid }))).text();
    expect(audio(end).lang).toBe(lang);
    expect(audio(end).text).toContain(followUp);
    expect(end).toContain("</Play><Hangup/>");
    await complete();
  });

  it("rejects a tampered wait URL and ignores a different SID", async () => {
    const { hold, complete } = await slowBooking();
    const url = redirect(hold);
    const request = signed(url, { CallSid: sid });
    expect((await wait(new Request(request.url.replace(/startedAt=\d+/, "startedAt=1"), request))).status).toBe(403);
    const wrong = await wait(signed(url, { CallSid: "CA-other" }));
    expect(await wrong.text()).toBe(twimlHangup());
    await complete();
  });

  it.each(["takeover", "opt-out", "finished"] as const)("stops waiting silently on %s", async reason => {
    const { hold, complete } = await slowBooking();
    if (reason === "takeover") await setTakeover("demo", true);
    if (reason === "opt-out") await db.update(conversations).set({ optedOut: true });
    if (reason === "finished") await db.update(conversations).set({ status: "closed", finishedAt: new Date() });
    expect(await poll(hold)).toBe(twimlHangup());
    if (reason === "takeover") {
      await setTakeover("demo", false);
      expect(await poll(hold)).toBe(twimlHangup());
    }
    await complete();
  });

  it("closes a ringing call with only the default completed callback", async () => {
    const { statusCallback } = await dial();
    const result = await status(signed(statusCallback, { CallStatus: "completed", CallSid: sid }));
    expect(result.status).toBe(204);
    expect(await db.select().from(voiceCalls)).toMatchObject([{ status: "completed", endedAt: expect.any(Date) }]);
  });

  it("accepts our own signed link when a trial account's interceptor drops Twilio's signature", async () => {
    const { url } = await dial();
    const plain = (target: string, params: Record<string, string>) => new Request(target.replace(base, "https://internal.test"), {
      method: "POST", body: new URLSearchParams(params),
    });
    expect((await twiml(plain(url.replace("conversationId=demo", "conversationId=other"), { CallSid: sid }))).status).toBe(403);
    expect((await twiml(plain(url.replace(/&sig=.*/, ""), { CallSid: sid }))).status).toBe(403);
    const opening = await twiml(plain(url, { CallSid: sid }));
    expect(opening.status).toBe(200);
    expect(await opening.text()).toContain("<Gather");
  });

  it("rejects unsigned callbacks before making any state change", async () => {
    for (const route of [twiml, gather, wait, status]) {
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

  it("encrypts audio URLs, gathers a real STOP turn, plays one confirmation and hangs up", async () => {
    const { url } = await dial();
    const opening = await twiml(signed(url, { CallSid: sid }));
    const body = await opening.text();
    expect(body).toContain("https://rescue.example/api/voice/tts?");
    expect(body).toContain("/api/voice/tts?t=");
    expect(body).not.toContain("Hello");
    expect(audio(body).text).toContain("Hello");
    expect(body).toContain('action="https://rescue.example/api/voice/twilio/gather?conversationId=demo&amp;turn=1&amp;sig=');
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

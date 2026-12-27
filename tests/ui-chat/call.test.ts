import { afterEach, expect, it, vi } from "vitest";
import { connectCall, control } from "@/components/call/api";
import { voiceLabels } from "@/components/call/labels";
import { silenceReply } from "@/components/call/useVoice";

const url = "/api/chat/token";
const signal = new AbortController().signal;
const incomingCall = { id: "1", status: "active" };
const accepted = { incomingCall, greeting: "வணக்கம்", lang: "ta" };

afterEach(() => vi.unstubAllGlobals());

it.each(["en", "hinglish", "hi", "ta", "kn"] as const)("repeats the last question once, then says goodbye in %s", lang => {
  const t = voiceLabels[lang];
  const question = "Morning or evening?";
  const prompts = [`Got it, Tuesday. ${question}`, "Please let us know."];
  expect(silenceReply(false, lang, prompts)).toEqual({ line: `${t.noSpeech} ${question}`, next: "listening" });
  expect(silenceReply(true, lang, prompts)).toEqual({ line: t.goodbye, next: "ended" });
});

it("keeps the details when a confirmation is phrased as an instruction", () => {
  const prompt = "Deliver on Tuesday morning. Reply Yes to book it.";
  expect(silenceReply(false, "en", [prompt]).line).toBe(`${voiceLabels.en.noSpeech} ${prompt}`);
});

it("starts outgoing calls and always asks accept for the greeting and language", async () => {
  const post = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ incomingCall }))
    .mockResolvedValueOnce(Response.json(accepted))
    .mockResolvedValueOnce(Response.json({ incomingCall: null }));
  vi.stubGlobal("fetch", post);
  await expect(connectCall(url, undefined, signal)).resolves.toEqual(accepted);
  await control(url, "end");
  expect(post.mock.calls.map(([path, init]) => [path, init?.method, JSON.parse(String(init?.body))]))
    .toEqual(["start", "accept", "end"].map(action => [url + "/call", "POST", { action }]));
});

it("accepts or declines a ringing call without starting another one", async () => {
  const post = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(accepted))
    .mockResolvedValueOnce(Response.json({ incomingCall: null }));
  vi.stubGlobal("fetch", post);
  await expect(connectCall(url, "1", signal)).resolves.toEqual(accepted);
  await control(url, "decline");
  expect(post.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).action)).toEqual(["accept", "decline"]);
});

it.each([404, 405, 409])("rejects a missing or unavailable route (%i)", async status => {
  const post = vi.fn().mockResolvedValue(new Response(null, { status }));
  vi.stubGlobal("fetch", post);
  await expect(connectCall(url, undefined, signal)).rejects.toThrow();
  expect(post).toHaveBeenCalledTimes(1);
});

it("rejects a missing call, missing greeting or a different call on accept", async () => {
  const post = vi.fn()
    .mockResolvedValueOnce(Response.json({ incomingCall: null }))
    .mockResolvedValueOnce(Response.json({ incomingCall }))
    .mockResolvedValueOnce(Response.json(accepted));
  vi.stubGlobal("fetch", post);
  await expect(connectCall(url, undefined, signal)).rejects.toThrow();
  await expect(connectCall(url, "1", signal)).rejects.toThrow();
  await expect(connectCall(url, "2", signal)).rejects.toThrow();
});

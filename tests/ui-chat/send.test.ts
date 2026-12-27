import { afterEach, expect, it, vi } from "vitest";
import { outgoingMessage, postTurn } from "@/components/chat/send";

const url = "/api/chat/token";
const busy = () => Response.json({ retryable: true }, { status: 409 });
const success = () => Response.json({ messages: [{ text: "Done" }] });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("gives each turn a UUID, including voice messages over an insecure origin", () => {
  const randomUUID = vi.fn(() => "77bf45a7-c83f-4d66-867d-874dbad1ceab");
  const getRandomValues = crypto.getRandomValues.bind(crypto);
  vi.stubGlobal("crypto", { randomUUID });
  expect(outgoingMessage("Hello").clientId).toBe("77bf45a7-c83f-4d66-867d-874dbad1ceab");
  vi.stubGlobal("crypto", { getRandomValues });
  const voice = outgoingMessage("Hello", { channel: "voice" });
  expect(voice.clientId).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  expect(voice.clientId).not.toEqual(outgoingMessage("Hello").clientId);
});

it("backs off four times on a retryable conflict and reuses the full confirmation on manual Retry", async () => {
  vi.useFakeTimers();
  const post = vi.fn<typeof fetch>().mockImplementation(async () => busy());
  vi.stubGlobal("fetch", post);
  const row = outgoingMessage("Yes", { pendingId: "morning" });
  const signal = new AbortController().signal;
  const attempt = expect(postTurn(url, row, signal)).rejects.toThrow("Message not sent");
  for (const [i, delay] of [500, 1000, 2000, 4000].entries()) {
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(post).toHaveBeenCalledTimes(i + 1);
    await vi.advanceTimersByTimeAsync(1);
  }
  await attempt;
  expect(post).toHaveBeenCalledTimes(5);
  post.mockResolvedValueOnce(success());
  const retry = outgoingMessage(row.text, row);
  await expect(postTurn(url, retry, signal)).resolves.toEqual(["Done"]);
  expect(post).toHaveBeenCalledTimes(6);
  for (const [, options] of post.mock.calls) {
    expect(JSON.parse(String(options?.body))).toEqual({
      text: "Yes", channel: "web", clientId: row.clientId, pendingId: "morning",
    });
  }
  expect(vi.getTimerCount()).toBe(0);
});

it("stops retrying a voice turn on success, and never retries other conflicts", async () => {
  vi.useFakeTimers();
  const post = vi.fn<typeof fetch>().mockResolvedValueOnce(busy()).mockResolvedValueOnce(success())
    .mockResolvedValueOnce(Response.json({ error: "closed" }, { status: 409 }));
  vi.stubGlobal("fetch", post);
  const row = outgoingMessage("Hello", { channel: "voice" });
  const signal = new AbortController().signal;
  const result = postTurn(url, row, signal);
  await vi.advanceTimersByTimeAsync(500);
  await expect(result).resolves.toEqual(["Done"]);
  expect(JSON.parse(String(post.mock.calls[1][1]?.body))).toEqual({
    text: "Hello", channel: "voice", clientId: row.clientId,
  });
  await expect(postTurn(url, row, signal)).rejects.toThrow();
  expect(post).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});

it("cancels the backoff as soon as a new poll invalidates a confirmation", async () => {
  vi.useFakeTimers();
  const post = vi.fn<typeof fetch>().mockResolvedValueOnce(busy());
  vi.stubGlobal("fetch", post);
  const controller = new AbortController();
  const turn = postTurn(url, outgoingMessage("Yes", { pendingId: "expired" }), controller.signal);
  await vi.advanceTimersByTimeAsync(100);
  controller.abort();
  await expect(turn).rejects.toMatchObject({ name: "AbortError" });
  expect(post).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

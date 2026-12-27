import { withTimeout } from "../withTimeout";
import type { Outgoing } from "./merge";

export type SendOptions = Partial<Pick<Outgoing, "clientId" | "pendingId" | "channel">>;

function newClientId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // getRandomValues is also available on non-secure origins.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return Array.from(bytes, (byte, index) =>
    ([4, 6, 8, 10].includes(index) ? "-" : "") + byte.toString(16).padStart(2, "0"),
  ).join("");
}

export function outgoingMessage(text: string, options: SendOptions = {}): Outgoing {
  const { channel = "web", clientId = newClientId(), pendingId } = options;
  return { text, channel, clientId, pendingId, createdAt: new Date().toISOString(), state: "sending" };
}

async function backoff(ms: number, signal: AbortSignal) {
  if (signal.aborted) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: () => void;
  try {
    await new Promise<void>(resolve => {
      cancel = resolve;
      signal.addEventListener("abort", cancel);
      timer = setTimeout(resolve, ms);
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel!);
  }
}

export async function postTurn(url: string, row: Outgoing, signal: AbortSignal) {
  const { text, channel, clientId, pendingId } = row;
  const body = JSON.stringify({ text, channel, clientId, pendingId });
  for (let retry = 0; ; retry++) {
    const replies = await withTimeout(125000, signal, async signal => {
      const response = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" }, body, signal,
      });
      if (response.status === 409 && retry < 4 && (await response.json()).retryable === true) return null;
      if (!response.ok) throw new Error("Message not sent");
      const { messages }: { messages: { text: string }[] } = await response.json();
      return messages.map(m => m.text);
    });
    if (replies) return replies;
    await backoff(500 * 2 ** retry, signal);
  }
}

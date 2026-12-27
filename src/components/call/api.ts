import type { Lang } from "@/lib/agent/types";
import type { IncomingCall } from "../chat/model";

type Action = "start" | "accept" | "decline" | "end";
type CallResponse = { incomingCall: IncomingCall | null; greeting?: string; lang?: Lang };

export async function control(url: string, action: Action, signal?: AbortSignal): Promise<CallResponse> {
  const response = await fetch(url + "/call", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action }), signal, keepalive: action === "end" || action === "decline",
  });
  if (!response.ok) throw new Error("Call unavailable");
  return response.json();
}

export async function connectCall(url: string, ringingId: string | undefined, signal: AbortSignal) {
  // Start reserves an outgoing call. Only accept supplies the greeting, even
  // when the newly reserved call already has status "active".
  const id = ringingId ?? (await control(url, "start", signal)).incomingCall?.id;
  if (!id) throw new Error("Call unavailable");
  const { incomingCall, greeting, lang } = await control(url, "accept", signal);
  if (incomingCall?.id !== id || incomingCall.status !== "active" || !greeting || !lang) {
    throw new Error("Call unavailable");
  }
  return { incomingCall, greeting, lang };
}

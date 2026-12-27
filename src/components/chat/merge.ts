import type { Message } from "./model";

export type Outgoing = {
  afterId: number;
  text: string;
  createdAt: string;
  state: "sending" | "failed" | "sent";
  channel: "web" | "voice";
};

export function uniqueMessages(messages: Message[]) {
  return Array.from(new Map(messages.map(m => [m.id, m])).values());
}

// Compare only with new rows. Sending the same answer twice on separate
// turns (for instance, "Yes") must not hide either message.
export function received(messages: Message[], outgoing: Outgoing) {
  return messages.some(m => m.id > outgoing.afterId && m.role === "customer" &&
    (outgoing.state === "sent" || m.text === outgoing.text));
}

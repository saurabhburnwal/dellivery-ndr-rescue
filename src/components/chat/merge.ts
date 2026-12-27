import { currentPendingId, type Chat, type Message } from "./model";

export type Outgoing = {
  clientId: string;
  pendingId?: string;
  text: string;
  createdAt: string;
  state: "sending" | "failed" | "sent";
  channel: "web" | "voice";
};

export function messageKey(message: Message) {
  return message.role === "customer" && message.clientId ? message.clientId : message.id;
}

export function uniqueMessages(messages: Message[]) {
  return Array.from(new Map(messages.map(m => [messageKey(m), m])).values());
}

export function received(messages: Message[], outgoing: Outgoing) {
  return messages.some(m => m.role === "customer" && !!m.clientId && m.clientId === outgoing.clientId);
}

export function reconcile(chat: Chat, row?: Outgoing) {
  if (!row || received(chat.messages, row)) return;
  if (row.pendingId && row.pendingId !== currentPendingId(chat)) return;
  // A successful POST followed by a snapshot with missing IDs is authoritative.
  if (row.state === "sent") {
    const customers = chat.messages.filter(m => m.role === "customer");
    if (!customers.length || customers.some(m => !m.clientId)) return;
  }
  return row;
}

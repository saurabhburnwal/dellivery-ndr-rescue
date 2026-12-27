import { useCallback, useEffect, useRef, useState } from "react";
import type { Chat, IncomingCall } from "./model";
import { received, uniqueMessages, type Outgoing } from "./merge";

export type Turn = { replies: string[]; chat?: Chat };
export type SendMessage = (text: string, channel?: Outgoing["channel"]) => Promise<Turn | undefined>;

export function useChat(token: string) {
  const url = "/api/chat/" + encodeURIComponent(token);
  const [chat, setChat] = useState<Chat>();
  const [problem, setProblem] = useState<"offline" | "missing">();
  const [outgoing, setOutgoing] = useState<Outgoing>();
  const [sending, setSending] = useState(false);
  const reading = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const latest = useRef<Chat | undefined>(undefined);

  const refresh = useCallback(async () => {
    // A fresh GET after a send must win over an older poll.
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url, { cache: "no-store", signal: controller.signal });
      if (reading.current !== controller) return;
      if (response.status === 404) {
        setProblem("missing");
        return;
      }
      if (!response.ok) throw new Error();
      const data: Chat = await response.json();
      if (reading.current !== controller) return;
      if (!data.conversation?.id || !Array.isArray(data.messages)) throw new Error();
      data.messages = uniqueMessages(data.messages);
      latest.current = data;
      setChat(data);
      setProblem(undefined);
      setOutgoing(old => old && received(data.messages, old) ? undefined : old);
      return data;
    } catch {
      if (reading.current === controller) setProblem("offline");
    } finally {
      clearTimeout(timeout);
      if (reading.current === controller) reading.current = null;
    }
  }, [url]);

  const updateCall = useCallback((incomingCall: IncomingCall | null) => {
    // Discard polls that began before the call changed on the server.
    reading.current?.abort();
    reading.current = null;
    setChat(current => current && { ...current, incomingCall });
  }, []);

  const missing = problem === "missing";
  useEffect(() => {
    if (missing) return;
    void refresh();
    const timer = setInterval(() => {
      if (!reading.current) void refresh();
    }, 3000);
    return () => {
      clearInterval(timer);
      reading.current?.abort();
      reading.current = null;
    };
  }, [refresh, missing]);

  const send = useCallback<SendMessage>(async (message, channel = "web") => {
    const text = message.trim();
    if (!text || writing.current) return;
    const row: Outgoing = {
      afterId: latest.current?.messages.at(-1)?.id ?? 0,
      text, channel, createdAt: new Date().toISOString(), state: "sending",
    };
    writing.current = true;
    setSending(true);
    setOutgoing(row);
    try {
      const response = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, channel }), signal: AbortSignal.timeout(125000),
      });
      if (!response.ok) throw new Error();
      const { messages }: { messages: { text: string }[] } = await response.json();
      // POST replies contain no ids. Speak them directly, render only GET rows.
      const updated = await refresh();
      // GET may redact contact details, so a successful send need not echo verbatim.
      setOutgoing(old => updated ? undefined : old && { ...old, state: "sent" });
      return { replies: messages.map(m => m.text), chat: updated };
    } catch {
      // A response can be lost after the server has already stored the text.
      await refresh();
      setOutgoing(old => old && { ...old, state: "failed" });
    } finally {
      writing.current = false;
      setSending(false);
    }
  }, [refresh, url]);

  function editFailed() {
    if (outgoing?.state === "failed") setOutgoing(undefined);
  }

  return { chat, url, refresh, problem, send, outgoing, sending, editFailed, updateCall };
}

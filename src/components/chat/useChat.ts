import { useCallback, useEffect, useRef, useState } from "react";
import { pollWhileActive } from "../poll";
import { withTimeout } from "../withTimeout";
import { currentPendingId, type Chat, type IncomingCall } from "./model";
import { reconcile, uniqueMessages, type Outgoing } from "./merge";
import { outgoingMessage, postTurn, type SendOptions } from "./send";

export type Turn = { replies: string[]; chat?: Chat };
export type SendMessage = (text: string, options?: SendOptions) => Promise<Turn | undefined>;

export function useChat(token: string) {
  const url = "/api/chat/" + encodeURIComponent(token);
  const [chat, setChat] = useState<Chat>();
  const [problem, setProblem] = useState<"offline" | "missing">();
  const [outgoing, setOutgoing] = useState<Outgoing>();
  const [sending, setSending] = useState(false);
  const reading = useRef<AbortController | null>(null);
  const writing = useRef<{ controller: AbortController; row: Outgoing } | null>(null);
  const latest = useRef<Chat | undefined>(undefined);

  const refresh = useCallback(async () => {
    // A fresh GET after a send must win over an older poll.
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    try {
      const data = await withTimeout(12000, controller.signal, async signal => {
        const response = await fetch(url, { cache: "no-store", signal });
        if (response.status === 404) return null;
        if (!response.ok) throw new Error();
        return await response.json() as Chat;
      });
      if (reading.current !== controller) return;
      if (!data) {
        setProblem("missing");
        return;
      }
      if (!data.conversation?.id || !Array.isArray(data.messages)) throw new Error();
      data.messages = uniqueMessages(data.messages);
      latest.current = data;
      setChat(data);
      setProblem(undefined);
      const write = writing.current;
      if (write?.row.pendingId && write.row.pendingId !== currentPendingId(data)) write.controller.abort();
      setOutgoing(old => reconcile(data, old));
      return data;
    } catch {
      if (reading.current === controller) setProblem("offline");
    } finally {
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
    const stop = pollWhileActive(() => {
      if (!reading.current) void refresh();
      // Each poll is also the heartbeat that keeps an open call alive.
    }, 3000, () => !!latest.current?.incomingCall);
    return () => {
      stop();
      reading.current?.abort();
      reading.current = null;
      writing.current?.controller.abort();
    };
  }, [refresh, missing]);

  const send = useCallback<SendMessage>(async (message, options) => {
    const text = message.trim();
    if (!text || writing.current) return;
    if (options?.pendingId && options.pendingId !== currentPendingId(latest.current)) return;
    const row = outgoingMessage(text, options);
    const controller = new AbortController();
    writing.current = { controller, row };
    setSending(true);
    setOutgoing(row);
    try {
      const replies = await postTurn(url, row, controller.signal);
      // POST replies contain no ids. Speak them directly, render only GET rows.
      setOutgoing(old => old && { ...old, state: "sent" });
      const updated = await refresh();
      return { replies, chat: updated };
    } catch {
      if (controller.signal.aborted) return;
      // A response can be lost after the server has already stored the text.
      await refresh();
      setOutgoing(old => old && { ...old, state: "failed" });
    } finally {
      writing.current = null;
      setSending(false);
    }
  }, [refresh, url]);

  function editFailed() {
    if (outgoing?.state === "failed") setOutgoing(undefined);
  }

  return { chat, url, refresh, problem, send, outgoing, sending, editFailed, updateCall };
}

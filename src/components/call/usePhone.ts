import { useCallback, useEffect, useRef, useState } from "react";
import type { Lang } from "@/lib/agent/types";
import { finalState, lastAgent, type Chat, type IncomingCall } from "../chat/model";

type Action = "start" | "accept" | "decline" | "end";
type CallResponse = { incomingCall: IncomingCall | null; greeting?: string; lang?: Lang };

async function control(url: string, action: Action, signal?: AbortSignal): Promise<CallResponse | null> {
  const response = await fetch(url + "/call", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action }), signal, keepalive: action === "end" || action === "decline",
  });
  // The voice routes can be available before browser call signalling is deployed.
  if (action === "start" && [404, 405].includes(response.status)) return null;
  if (!response.ok) throw new Error("Call unavailable");
  return response.json();
}

function ring(context: AudioContext | null) {
  if (!context || context.state !== "running") return;
  const tone = context.createOscillator();
  const volume = context.createGain();
  const now = context.currentTime;
  tone.frequency.value = 540;
  volume.gain.value = 0;
  for (const offset of [0, 0.35]) {
    volume.gain.setValueAtTime(0, now + offset);
    volume.gain.linearRampToValueAtTime(0.065, now + offset + 0.02);
    volume.gain.linearRampToValueAtTime(0, now + offset + 0.27);
  }
  tone.connect(volume).connect(context.destination);
  tone.start();
  tone.stop(now + 0.65);
  return tone;
}

export type Session =
  | { mode: "ready" | "ringing" | "connecting" | "error" }
  | { mode: "live"; greeting: string; lang: Lang; audio: AudioContext | null };

export function usePhone(url: string, chat: Chat | undefined, lang: Lang, openCall: boolean) {
  const [session, setSession] = useState<Session | null>(openCall ? { mode: "ready" } : null);
  const [error, setError] = useState(false);
  const context = useRef<AudioContext | null>(null);
  const dismissed = useRef<string | null>(null);
  const connecting = useRef<AbortController | null>(null);
  const local = useRef(false);
  const seenActive = useRef(false);
  const incoming = chat?.incomingCall;
  const mode = session?.mode;
  const final = chat && finalState(chat.conversation);

  function unlock() {
    if (!window.AudioContext) return;
    context.current ??= new AudioContext();
    if (context.current.state === "suspended") void context.current.resume().catch(() => {});
  }

  useEffect(() => {
    // Browsers require a user gesture before playing an incoming ringtone.
    document.addEventListener("pointerdown", unlock, { once: true });
    document.addEventListener("keydown", unlock, { once: true });
    return () => {
      document.removeEventListener("pointerdown", unlock);
      document.removeEventListener("keydown", unlock);
      connecting.current?.abort();
      void context.current?.close();
      context.current = null;
    };
  }, []);

  useEffect(() => {
    if (mode === "live") {
      if (incoming?.status === "active") seenActive.current = true;
      if (seenActive.current && incoming === null && !final) setSession(null);
      return;
    }
    if (incoming?.status === "ringing" && incoming.id !== dismissed.current && !final) {
      if (!mode || mode === "ready") setSession({ mode: "ringing" });
    } else if (mode === "ringing" || (mode === "ready" && final)) {
      setSession(null);
    }
  }, [incoming, mode, final]);

  useEffect(() => {
    if (mode !== "ringing") return;
    let tone: OscillatorNode | undefined;
    function alertCustomer() {
      tone = ring(context.current);
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) navigator.vibrate?.([220, 120, 220]);
    }
    alertCustomer();
    const repeat = setInterval(alertCustomer, 2800);
    return () => {
      clearInterval(repeat);
      tone?.disconnect();
      navigator.vibrate?.(0);
    };
  }, [mode]);

  const close = useCallback((action: "end" | "decline" = "end") => {
    dismissed.current = incoming?.id ?? null;
    connecting.current?.abort();
    setSession(null);
    if (openCall) window.history.replaceState(null, "", location.pathname.replace(/\/call\/?$/, ""));
    if (mode !== "ready" && (action === "decline" || !local.current)) {
      void control(url, action).catch(() => setError(true));
    }
  }, [incoming?.id, mode, openCall, url]);

  async function connect() {
    if (!chat || mode === "connecting") return;
    unlock();
    setError(false);
    local.current = false;
    seenActive.current = false;
    setSession({ mode: "connecting" });
    const controller = new AbortController();
    connecting.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    const accept = incoming?.status === "ringing" && incoming.id !== dismissed.current;
    try {
      let result = await control(url, accept ? "accept" : "start", signal);
      local.current = result === null;
      if (!accept && result?.incomingCall?.status === "ringing") {
        result = await control(url, "accept", signal);
      }
      signal.throwIfAborted();
      dismissed.current = result?.incomingCall?.id ?? incoming?.id ?? null;
      const greeting = result?.greeting || lastAgent(chat.messages)?.text || "Dellivery Assist";
      setSession({ mode: "live", greeting, lang: result?.lang ?? lang, audio: context.current });
    } catch {
      if (!controller.signal.aborted) setSession({ mode: "error" });
    }
  }

  return { session, connect, close, error, clearError: () => setError(false) };
}

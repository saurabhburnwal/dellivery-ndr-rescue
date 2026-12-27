import { useCallback, useEffect, useRef, useState } from "react";
import type { Lang } from "@/lib/agent/types";
import { canAssist, type Chat, type IncomingCall } from "../chat/model";
import { connectCall, control } from "./api";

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

export function usePhone(
  url: string, chat: Chat | undefined, openCall: boolean, updateCall: (call: IncomingCall | null) => void,
) {
  const [session, setSession] = useState<Session | null>(openCall ? { mode: "ready" } : null);
  const [error, setError] = useState(false);
  const context = useRef<AudioContext | null>(null);
  const connecting = useRef<AbortController | null>(null);
  const incoming = chat?.incomingCall;
  const mode = session?.mode;
  const done = chat && !canAssist(chat.conversation);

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
    // Let a live call finish speaking its last reply before useVoice hangs up.
    if (mode === "live") {
      if (!done && incoming?.status !== "active") setSession(null);
    } else if (done) {
      connecting.current?.abort();
      setSession(null);
    } else if (incoming?.status === "ringing") {
      if (!mode || mode === "ready") setSession({ mode: "ringing" });
    } else if (mode === "ringing") {
      setSession(null);
    }
  }, [incoming, mode, done]);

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
    connecting.current?.abort();
    setSession(null);
    if (openCall) window.history.replaceState(null, "", location.pathname.replace(/\/call\/?$/, ""));
    if (mode !== "ready") {
      updateCall(null);
      void control(url, action).catch(() => setError(true));
    }
  }, [mode, openCall, updateCall, url]);

  async function connect() {
    if (!chat || done || connecting.current) return;
    unlock();
    setError(false);
    setSession({ mode: "connecting" });
    const controller = new AbortController();
    connecting.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    try {
      const ringingId = incoming?.status === "ringing" ? incoming.id : undefined;
      const { incomingCall, greeting, lang } = await connectCall(url, ringingId, signal);
      signal.throwIfAborted();
      updateCall(incomingCall);
      setSession({ mode: "live", greeting, lang, audio: context.current });
    } catch {
      if (!controller.signal.aborted) setSession({ mode: "error" });
    } finally {
      connecting.current = null;
    }
  }

  return { session, connect, close, error, clearError: () => setError(false) };
}

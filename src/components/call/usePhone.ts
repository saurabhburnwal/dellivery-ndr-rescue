import { useCallback, useEffect, useRef, useState } from "react";
import type { Lang } from "@/lib/agent/types";
import { canAssist, type Chat, type IncomingCall } from "../chat/model";
import { withTimeout } from "../withTimeout";
import { connectCall, control } from "./api";
import { unlockAudio, unlockSpeech } from "./audio";
import { startRinging } from "./ring";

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
  const [dismissed, setDismissed] = useState<string>();
  const incoming = chat?.incomingCall;
  const ringingId = incoming?.status === "ringing" && incoming.id !== dismissed ? incoming.id : undefined;
  const mode = session?.mode;
  const done = chat && !canAssist(chat.conversation);

  function releaseAudio() {
    void context.current?.close().catch(() => {});
    context.current = null;
  }

  useEffect(() => {
    function leave() {
      connecting.current?.abort();
      releaseAudio();
      setSession(null);
    }
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      connecting.current?.abort();
      releaseAudio();
    };
  }, []);

  useEffect(() => {
    if (mode === "live" || mode === "connecting") return;
    if (mode !== "ringing") releaseAudio();
    // A gesture in chat can unlock the ringtone before the first incoming call.
    function enableRing() {
      context.current = unlockAudio(context.current);
    }
    document.addEventListener("click", enableRing, { once: true, capture: true });
    return () => document.removeEventListener("click", enableRing, true);
  }, [mode]);

  useEffect(() => {
    // Let a live call finish speaking its last reply before useVoice hangs up.
    if (mode === "live") {
      if (!done && incoming?.status !== "active") setSession(null);
    } else if (done) {
      connecting.current?.abort();
      setSession(null);
    } else if (ringingId) {
      if (!mode || mode === "ready") setSession({ mode: "ringing" });
    } else if (mode === "ringing") {
      setSession(null);
    }
  }, [incoming?.status, ringingId, mode, done]);

  useEffect(() => {
    if (mode !== "ringing" || !ringingId) return;
    return startRinging(() => context.current, () => {
      // Ignore stale polls of this call without declining a call in another tab.
      setDismissed(ringingId);
      setSession(null);
    });
  }, [mode, ringingId]);

  const close = useCallback((action: "end" | "decline" = "end") => {
    connecting.current?.abort();
    setSession(null);
    if (ringingId) setDismissed(ringingId);
    if (openCall) window.history.replaceState(null, "", location.pathname.replace(/\/call\/?$/, ""));
    if (mode !== "ready") {
      updateCall(null);
      void control(url, action).catch(() => setError(true));
    }
  }, [mode, openCall, ringingId, updateCall, url]);

  async function connect() {
    if (!chat || done || connecting.current) return;
    const controller = new AbortController();
    connecting.current = controller;
    let stopSilentSpeech: (() => void) | undefined;
    setError(false);
    setSession({ mode: "connecting" });
    try {
      context.current = unlockAudio(context.current);
      stopSilentSpeech = unlockSpeech();
      const { incomingCall, greeting, lang } = await withTimeout(15000, controller.signal,
        signal => connectCall(url, ringingId, signal));
      if (controller.signal.aborted) return;
      updateCall(incomingCall);
      setSession({ mode: "live", greeting, lang, audio: context.current });
    } catch {
      if (!controller.signal.aborted) setSession({ mode: "error" });
    } finally {
      connecting.current = null;
      stopSilentSpeech?.();
    }
  }

  return { session, connect, close, error, clearError: () => setError(false) };
}

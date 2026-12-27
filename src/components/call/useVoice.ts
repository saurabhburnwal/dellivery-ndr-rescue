import { useCallback, useEffect, useState } from "react";
import { finalState, type ChatInfo } from "../chat/model";
import type { SendMessage } from "../chat/useChat";
import { record } from "./record";
import { recognize, speak, transcribe } from "./speech";
import type { Session } from "./usePhone";

type Live = Extract<Session, { mode: "live" }>;
type Step = "speaking" | "listening" | "thinking" | "text" | "failed" | "ended";
export type Caption = { mine: boolean; text: string };

export function useVoice(session: Live, info: ChatInfo, send: SendMessage, close: () => void) {
  const [step, setStep] = useState<Step>("speaking");
  const [lang, setLang] = useState(session.lang);
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [partial, setPartial] = useState("");
  const [queue, setQueue] = useState([session.greeting]);
  const [muted, setMuted] = useState(false);
  const [speaker, setSpeaker] = useState(true);
  const [audioError, setAudioError] = useState(false);
  const [notice, setNotice] = useState<"micError" | "repeat" | "noSpeech">();
  const [browser, setBrowser] = useState(false);
  const [textMode, setTextMode] = useState(false);
  const { audio } = session;
  const id = info.id;
  const done = !!finalState(info) || info.humanTakeover || info.status === "handed_off";

  const submit = useCallback(async (message: string) => {
    const text = message.trim();
    if (!text) return;
    setPartial("");
    setNotice(undefined);
    setStep("thinking");
    setCaptions(old => [...old, { mine: true, text }]);
    const result = await send(text, "voice");
    if (!result) {
      setStep("failed");
    } else if (!result.replies.length) {
      setStep("ended");
    } else {
      if (result.chat) setLang(result.chat.conversation.lang);
      setQueue(result.replies);
      setStep("speaking");
    }
  }, [send]);

  // Finish all replies, including the final confirmation, before hanging up.
  useEffect(() => {
    if (step !== "speaking") return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      const [line, ...rest] = queue;
      setCaptions(old => [...old, { mine: false, text: line }]);
      if (speaker) {
        try {
          await speak(line, lang, id, audio, signal);
          setAudioError(false);
        } catch {
          if (!signal.aborted) setAudioError(true);
        }
      }
      if (signal.aborted) return;
      setQueue(rest);
      if (!rest.length) setStep(textMode ? "text" : "listening");
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [step, queue, lang, id, audio, speaker, textMode]);

  useEffect(() => {
    // Failed chat turns have their editable retry bubble in the chat view.
    if (step === "failed" || step === "ended" || (done && step !== "thinking" && step !== "speaking")) {
      const timer = setTimeout(close, 900);
      return () => clearTimeout(timer);
    }
  }, [step, done, close]);

  useEffect(() => {
    if (step !== "listening" || muted || done) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function listen() {
      try {
        let text: string | null;
        if (browser || !audio || !window.MediaRecorder) {
          text = await recognize(lang, signal, setPartial);
        } else {
          const clip = await record(audio, signal);
          signal.throwIfAborted();
          if (clip) setPartial("…");
          text = clip ? await transcribe(clip, id, signal) : "";
        }
        if (signal.aborted) return;
        setPartial("");
        if (text === null) {
          // SpeechRecognition listens live. It cannot replay the recorded blob.
          setNotice("repeat");
          setBrowser(true);
        } else if (text) {
          void submit(text);
        } else {
          setNotice("noSpeech");
          setStep("text");
        }
      } catch {
        if (signal.aborted) return;
        setPartial("");
        setNotice("micError");
        setTextMode(true);
        setStep("text");
      }
    }
    void listen();
    return () => controller.abort();
  }, [step, muted, done, browser, audio, lang, id, submit]);

  function retryMic() {
    setNotice(undefined);
    setTextMode(false);
    setMuted(false);
    setStep("listening");
  }

  return {
    step, lang, muted, speaker, captions, partial, notice, audioError, submit, retryMic,
    toggleMute() {
      setPartial("");
      setMuted(!muted);
    },
    toggleSpeaker() {
      if (speaker && step === "speaking") {
        // Already captioned. Stop this playback without restarting the same line.
        setQueue(queue.slice(1));
        if (queue.length === 1) setStep(textMode ? "text" : "listening");
      }
      setSpeaker(!speaker);
    },
  };
}

import { useCallback, useEffect, useRef, useState } from "react";
import type { Lang } from "@/lib/agent/types";
import { canAssist, type ChatInfo } from "../chat/model";
import type { SendMessage } from "../chat/useChat";
import { voiceLabels } from "./labels";
import { record } from "./record";
import { recognize, speak, transcribe } from "./speech";
import type { Session } from "./usePhone";

type Live = Extract<Session, { mode: "live" }>;
type Step = "speaking" | "listening" | "thinking" | "text" | "failed" | "ended";
export type Caption = { mine: boolean; text: string };

export function silenceReply(askedAgain: boolean, lang: Lang, prompts: string[]) {
  const t = voiceLabels[lang];
  if (askedAgain) return { line: t.goodbye, next: "ended" as const };
  // Keep the full prompt for instructions like "Reply Yes to book it."
  const sentences = prompts.join(" ").split(/(?<=[.!?।])\s+/);
  const question = sentences.findLast(sentence => sentence.endsWith("?")) ?? prompts.at(-1);
  return { line: `${t.noSpeech} ${question}`, next: "listening" as const };
}

export function useVoice(
  session: Live, info: ChatInfo, send: SendMessage, close: () => void, onLevel?: (level: number) => void,
) {
  const [step, setStep] = useState<Step>("speaking");
  const [lang, setLang] = useState(session.lang);
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [partial, setPartial] = useState("");
  const [queue, setQueue] = useState([session.greeting]);
  const prompts = useRef([session.greeting]);
  const askedAgain = useRef(false);
  const [afterSpeech, setAfterSpeech] = useState<"listening" | "text" | "ended">("listening");
  const [muted, setMuted] = useState(false);
  const [speaker, setSpeaker] = useState(true);
  const [audioError, setAudioError] = useState(false);
  const [notice, setNotice] = useState<"micError" | "repeat">();
  const [browser, setBrowser] = useState(false);
  const { audio } = session;
  const id = info.id;
  const done = !canAssist(info);

  const submit = useCallback(async (message: string) => {
    const text = message.trim();
    if (!text || done) return;
    askedAgain.current = false;
    setPartial("");
    setNotice(undefined);
    setStep("thinking");
    setCaptions(old => [...old, { mine: true, text }]);
    const result = await send(text, { channel: "voice" });
    if (!result) {
      setStep("failed");
    } else if (!result.replies.length) {
      setStep("ended");
    } else {
      if (result.chat) setLang(result.chat.conversation.lang);
      prompts.current = result.replies;
      setQueue(result.replies);
      setStep("speaking");
    }
  }, [send, done]);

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
      if (!rest.length) setStep(afterSpeech);
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [step, queue, lang, id, audio, speaker, afterSpeech]);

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
          text = await recognize(lang, signal, partial => {
            if (partial) askedAgain.current = false;
            setPartial(partial);
          }, onLevel);
        } else {
          const clip = await record(audio, signal, onLevel);
          if (signal.aborted) return;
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
          const reply = silenceReply(askedAgain.current, lang, prompts.current);
          askedAgain.current = true;
          setNotice(undefined);
          setQueue([reply.line]);
          setAfterSpeech(reply.next);
          setStep("speaking");
        }
      } catch {
        if (signal.aborted) return;
        setPartial("");
        setNotice("micError");
        setAfterSpeech("text");
        setStep("text");
      }
    }
    void listen();
    return () => controller.abort();
  }, [step, muted, done, browser, audio, lang, id, submit, onLevel]);

  function retryMic() {
    askedAgain.current = false;
    setNotice(undefined);
    setAfterSpeech("listening");
    setMuted(false);
    setStep("listening");
  }

  return {
    step, lang, muted, speaker, captions, partial, notice, audioError, submit, retryMic,
    toggleMute() {
      setPartial("");
      // Muting during the goodbye also cancels the pending automatic hang-up.
      if (afterSpeech === "ended") {
        setAfterSpeech("listening");
        setStep("listening");
      }
      setMuted(!muted);
    },
    toggleSpeaker() {
      if (speaker && step === "speaking") {
        // Already captioned. Stop this playback without restarting the same line.
        setQueue(queue.slice(1));
        if (queue.length === 1) setStep(afterSpeech);
      }
      setSpeaker(!speaker);
    },
  };
}

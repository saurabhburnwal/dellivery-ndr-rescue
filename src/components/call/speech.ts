import type { Lang } from "@/lib/agent/types";
import { locales } from "../chat/labels";

function speechLocale(lang: Lang) {
  return lang === "hinglish" ? "hi-IN" : locales[lang];
}

async function needsBrowserFallback(response: Response) {
  if (response.ok) return false;
  if ((response.status === 503 || response.status === 429) && (await response.json()).fallback === "browser") {
    return true;
  }
  throw new Error("Voice service unavailable");
}

function synthesize(text: string, lang: Lang, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = speechLocale(lang);
    const timer = setTimeout(cancel, 45000);
    function cancel() {
      clearTimeout(timer);
      speechSynthesis.cancel();
      resolve();
    }
    utterance.onend = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      resolve();
    };
    utterance.onerror = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      reject(new Error("Speech unavailable"));
    };
    signal.addEventListener("abort", cancel, { once: true });
    speechSynthesis.speak(utterance);
  });
}

export async function speak(text: string, lang: Lang, conversationId: string, context: AudioContext | null, signal: AbortSignal) {
  const response = await fetch("/api/voice/tts", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, lang, conversationId }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(35000)]),
  });
  const browser = await needsBrowserFallback(response);
  signal.throwIfAborted();
  if (browser || !context) return synthesize(text, lang, signal);
  const audio = await context.decodeAudioData(await response.arrayBuffer());
  signal.throwIfAborted();
  if (context.state !== "running") throw new Error("Audio paused");
  await new Promise<void>(resolve => {
    const player = context.createBufferSource();
    player.buffer = audio;
    player.connect(context.destination);
    const stop = () => player.stop();
    signal.addEventListener("abort", stop, { once: true });
    player.onended = () => {
      signal.removeEventListener("abort", stop);
      player.disconnect();
      resolve();
    };
    player.start();
  });
}

export async function transcribe(audio: Blob, conversationId: string, signal: AbortSignal) {
  const body = new FormData();
  body.append("audio", audio, "reply.wav");
  body.append("conversationId", conversationId);
  const response = await fetch("/api/voice/stt", {
    method: "POST", body, signal: AbortSignal.any([signal, AbortSignal.timeout(35000)]),
  });
  if (await needsBrowserFallback(response)) return null;
  const { text }: { text: string } = await response.json();
  return text.trim();
}

// The Web Speech recognition API is still prefixed in some browsers.
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: (event: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
  start(): void;
  abort(): void;
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

export function recognize(lang: Lang, signal: AbortSignal, caption: (text: string) => void) {
  const browser = window as SpeechWindow;
  const Speech = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  if (!Speech) throw new Error("Recognition unavailable");

  return new Promise<string>((resolve, reject) => {
    const recognition = new Speech();
    recognition.lang = speechLocale(lang);
    recognition.interimResults = true;
    const cancel = () => recognition.abort();
    const timer = setTimeout(cancel, 15000);
    signal.addEventListener("abort", cancel, { once: true });
    recognition.onresult = event => {
      if (signal.aborted) return;
      const result = event.results[0];
      const text = result[0].transcript.trim();
      caption(text);
      if (result.isFinal) resolve(text);
    };
    recognition.onerror = event => {
      if (event.error === "no-speech" || event.error === "aborted") resolve("");
      else reject(new Error("Recognition failed"));
    };
    recognition.onend = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      resolve("");
    };
    recognition.start();
  });
}

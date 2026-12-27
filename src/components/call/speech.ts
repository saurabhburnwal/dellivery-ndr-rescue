import type { Lang } from "@/lib/agent/types";
import { locales } from "../chat/labels";
import { withTimeout } from "../withTimeout";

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

async function synthesize(text: string, lang: Lang, signal: AbortSignal) {
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = speechLocale(lang);
  try {
    await withTimeout(45000, signal, () => new Promise<void>((resolve, reject) => {
      utterance.onend = () => resolve();
      utterance.onerror = () => reject(new Error("Speech unavailable"));
      speechSynthesis.speak(utterance);
    }));
  } finally {
    utterance.onend = utterance.onerror = null;
    speechSynthesis.cancel();
  }
}

export async function speak(text: string, lang: Lang, conversationId: string, context: AudioContext | null, signal: AbortSignal) {
  const audio = await withTimeout(35000, signal, async signal => {
    const response = await fetch("/api/voice/tts", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, lang, conversationId }), signal,
    });
    if (await needsBrowserFallback(response) || !context) return null;
    return context.decodeAudioData(await response.arrayBuffer());
  });
  if (!audio || !context) return synthesize(text, lang, signal);
  if (context.state !== "running") throw new Error("Audio paused");
  const player = context.createBufferSource();
  let started = false;
  try {
    player.buffer = audio;
    player.connect(context.destination);
    await withTimeout(45000, signal, () => new Promise<void>(resolve => {
      player.onended = () => resolve();
      player.start();
      started = true;
    }));
  } finally {
    player.onended = null;
    player.disconnect();
    if (started) player.stop();
  }
}

export async function transcribe(audio: Blob, conversationId: string, signal: AbortSignal) {
  const body = new FormData();
  body.append("audio", audio, "reply.wav");
  body.append("conversationId", conversationId);
  return withTimeout(35000, signal, async signal => {
    const response = await fetch("/api/voice/stt", { method: "POST", body, signal });
    if (await needsBrowserFallback(response)) return null;
    const { text }: { text: string } = await response.json();
    return text.trim();
  });
}

// The Web Speech recognition API is still prefixed in some browsers.
interface Recognition {
  lang: string;
  interimResults: boolean;
  onsoundstart: (() => void) | null;
  onsoundend: (() => void) | null;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

export async function recognize(
  lang: Lang, signal: AbortSignal, caption: (text: string) => void, onLevel?: (level: number) => void,
) {
  const browser = window as SpeechWindow;
  const Speech = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  if (!Speech) throw new Error("Recognition unavailable");

  const recognition = new Speech();
  recognition.lang = speechLocale(lang);
  recognition.interimResults = true;
  // Browser recognition exposes sound activity but no amplitude samples.
  recognition.onsoundstart = () => onLevel?.(1);
  recognition.onsoundend = () => onLevel?.(0);
  try {
    return await withTimeout(15000, signal, () => new Promise<string>((resolve, reject) => {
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
      recognition.onend = () => resolve("");
      recognition.start();
    }));
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return "";
    throw error;
  } finally {
    recognition.onresult = recognition.onend = recognition.onerror = null;
    recognition.onsoundstart = recognition.onsoundend = null;
    onLevel?.(0);
    recognition.abort();
  }
}

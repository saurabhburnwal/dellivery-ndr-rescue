import { withTimeout } from "../withTimeout";
import { recordingToWav } from "./wav";

type OnLevel = (level: number) => void;

async function recordClip(context: AudioContext, stream: MediaStream, signal: AbortSignal, onLevel?: OnLevel) {
  const recorder = new MediaRecorder(stream);
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  const samples = new Float32Array(analyser.fftSize);
  const chunks: Blob[] = [];
  let lastSpeech = 0;
  let listen: number | undefined;
  let limit: number | undefined;
  const stop = () => {
    if (recorder.state !== "inactive") recorder.stop();
  };

  try {
    source.connect(analyser);
    // Allow one extra second for the recorder's final data and stop events.
    await withTimeout(16000, signal, () => new Promise<void>((resolve, reject) => {
      recorder.ondataavailable = event => chunks.push(event.data);
      recorder.onstop = () => resolve();
      recorder.onerror = () => reject(new Error("Recording interrupted"));
      recorder.start();
      limit = window.setTimeout(stop, 15000);
      listen = window.setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        let energy = 0;
        for (const value of samples) energy += value * value;
        const level = Math.sqrt(energy / samples.length);
        onLevel?.(Math.min(1, level * 8));
        if (level > 0.018) lastSpeech = performance.now();
        if (lastSpeech && performance.now() - lastSpeech >= 1200) stop();
      }, 80);
    }));
    return lastSpeech ? new Blob(chunks, { type: recorder.mimeType }) : null;
  } finally {
    clearInterval(listen);
    clearTimeout(limit);
    onLevel?.(0);
    recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
    source.disconnect();
    analyser.disconnect();
    stop();
  }
}

export async function record(context: AudioContext, signal: AbortSignal, onLevel?: OnLevel) {
  if (signal.aborted) return null;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  let clip;
  try {
    // Permission may arrive after hang-up.
    if (signal.aborted) return null;
    clip = await recordClip(context, stream, signal, onLevel);
  } finally {
    stream.getTracks().forEach(track => track.stop());
  }
  return clip && !signal.aborted ? recordingToWav(clip) : null;
}

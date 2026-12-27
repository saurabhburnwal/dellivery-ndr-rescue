import { recordingToWav } from "./wav";

function recordClip(context: AudioContext, stream: MediaStream, signal: AbortSignal) {
  const recorder = new MediaRecorder(stream);
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  const samples = new Float32Array(analyser.fftSize);
  source.connect(analyser);
  const chunks: Blob[] = [];
  let lastSpeech = 0;

  return new Promise<Blob | null>((resolve, reject) => {
    const stop = () => {
      if (recorder.state === "recording") recorder.stop();
    };
    const listen = window.setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      let energy = 0;
      for (const value of samples) energy += value * value;
      const rms = Math.sqrt(energy / samples.length);
      if (rms > 0.018) lastSpeech = performance.now();
      if (lastSpeech && performance.now() - lastSpeech >= 1200) stop();
    }, 80);
    const limit = window.setTimeout(stop, 15000);
    function cleanup() {
      clearInterval(listen);
      clearTimeout(limit);
      signal.removeEventListener("abort", stop);
      source.disconnect();
      analyser.disconnect();
    }
    signal.addEventListener("abort", stop);
    recorder.ondataavailable = event => chunks.push(event.data);
    recorder.onstop = () => {
      cleanup();
      resolve(lastSpeech && !signal.aborted ? new Blob(chunks, { type: recorder.mimeType }) : null);
    };
    recorder.onerror = () => {
      cleanup();
      reject(new Error("Recording interrupted"));
    };
    try {
      recorder.start();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export async function record(context: AudioContext, signal: AbortSignal) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  let clip;
  try {
    signal.throwIfAborted();
    clip = await recordClip(context, stream, signal);
  } finally {
    stream.getTracks().forEach(track => track.stop());
  }
  signal.throwIfAborted();
  return clip ? recordingToWav(clip) : null;
}

// iOS needs playback to start in the tap handler, before the call request.
export function unlockAudio(current: AudioContext | null) {
  if (!window.AudioContext) return null;
  if (current?.state === "running") return current;
  let context = current;
  let player: AudioBufferSourceNode | undefined;
  try {
    context ??= new AudioContext();
    if (context.state !== "running") void context.resume().catch(() => {});
    player = context.createBufferSource();
    player.buffer = context.createBuffer(1, 1, context.sampleRate);
    player.connect(context.destination);
    player.onended = () => player?.disconnect();
    player.start();
    return context;
  } catch {
    player?.disconnect();
    void context?.close().catch(() => {});
    return null;
  }
}

export function unlockSpeech() {
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
  try {
    const silent = new SpeechSynthesisUtterance(" ");
    silent.volume = 0;
    speechSynthesis.speak(silent);
    return () => speechSynthesis.cancel();
  } catch {
    // Browser speech is optional. The call can still use server audio and captions.
  }
}

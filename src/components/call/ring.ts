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
  function disconnect() {
    tone.disconnect();
    volume.disconnect();
  }
  try {
    tone.connect(volume).connect(context.destination);
    tone.onended = disconnect;
    tone.start();
    tone.stop(now + 0.65);
    return disconnect;
  } catch {
    disconnect();
  }
}

export function startRinging(audio: () => AudioContext | null, dismiss: () => void) {
  let silence: (() => void) | undefined;
  let stopped = false;
  function alertCustomer() {
    if (document.hidden) return expire();
    silence = ring(audio());
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) navigator.vibrate?.([220, 120, 220]);
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(repeat);
    clearTimeout(limit);
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("pagehide", expire);
    silence?.();
    navigator.vibrate?.(0);
  }
  function expire() {
    stop();
    dismiss();
  }
  function visibility() {
    if (document.hidden) expire();
  }
  const repeat = setInterval(alertCustomer, 2800);
  const limit = setTimeout(expire, 45000);
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("pagehide", expire);
  alertCustomer();
  return stop;
}

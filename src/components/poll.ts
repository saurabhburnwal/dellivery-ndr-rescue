const idleMs = 10 * 60_000;
const activity = ["pointerdown", "keydown", "scroll", "focus"] as const;

/**
 * Repeats work while the page is visible and somebody is using it. A forgotten
 * tab would otherwise keep the database awake and use up its free hours.
 * mustRun keeps polling regardless, for example during a call.
 */
export function pollWhileActive(work: () => void, interval: number, mustRun = () => false) {
  let lastUsed = Date.now();
  let paused = false;

  function tick() {
    paused = !mustRun() && (document.hidden || Date.now() - lastUsed >= idleMs);
    if (!paused) work();
  }
  function used() {
    if (document.hidden) return;
    lastUsed = Date.now();
    // Catch up at once instead of showing old data until the next tick.
    if (paused) tick();
  }

  const timer = setInterval(tick, interval);
  document.addEventListener("visibilitychange", used);
  for (const event of activity) window.addEventListener(event, used, { capture: true, passive: true });
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", used);
    for (const event of activity) window.removeEventListener(event, used, { capture: true });
  };
}

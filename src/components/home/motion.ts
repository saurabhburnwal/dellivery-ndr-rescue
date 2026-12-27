import { useEffect, useRef, useState, type RefObject } from "react";

type ElementRef = RefObject<HTMLElement | null>;
const duration = 16000;
const previews = [0.18, 0.55, 0.92];
const finished = duration * 0.81;

function timeline(page: HTMLElement) {
  const clips: Animation[] = [];
  function animate(node: Element, frames: Keyframe[]) {
    const clip = node.animate(frames, { duration, iterations: Infinity });
    clip.pause();
    clips.push(clip);
  }

  // All offsets are fractions of the same loop. The parcel waits for the last reply.
  const parcel = page.querySelector(".home-parcel");
  if (parcel) {
    animate(parcel, [
      { offset: 0, transform: "translateX(0%)", opacity: 1, easing: "ease-in-out" },
      { offset: 0.06, transform: "translateX(50%)" },
      { offset: 0.72, transform: "translateX(50%)", easing: "ease-in-out" },
      { offset: 0.8, transform: "translateX(100%)" },
      { offset: 0.98, opacity: 1 },
      { offset: 1, transform: "translateX(100%)", opacity: 0 },
    ]);
  }

  const arrivals = [0.06, 0.26, 0.39, 0.59, 0.68];
  page.querySelectorAll(".home-messages li").forEach((bubble, index) => {
    const start = arrivals[index];
    animate(bubble, [
      { offset: 0, opacity: 0, transform: "translateY(6px)" },
      { offset: start, opacity: 0, transform: "translateY(6px)" },
      { offset: start + 0.02, opacity: 1, transform: "translateY(0)" },
      { offset: 0.98, opacity: 1 },
      { offset: 1, opacity: 0 },
    ]);
  });

  const steps = [0, arrivals[1], arrivals[4], 1];
  page.querySelectorAll(".home-highlight").forEach((card, index) => {
    const start = steps[index];
    const end = steps[index + 1];
    animate(card, [
      { offset: start, opacity: 0 }, { offset: start + 0.02, opacity: 1 },
      { offset: end - 0.02, opacity: 1 }, { offset: end, opacity: 0 },
    ]);
  });
  return clips;
}

export function usePlayback(page: ElementRef, hero: ElementRef, script: string) {
  const [paused, setPaused] = useState(false);
  const [step, preview] = useState<number | null>(null);
  const [visible, setVisible] = useState(false);
  const [reduced, setReduced] = useState(true);
  const clips = useRef<Animation[]>([]);
  const previous = useRef(script);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = () => setReduced(motion.matches);
    syncMotion();
    motion.addEventListener("change", syncMotion);

    let inView = false;
    const syncVisibility = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      syncVisibility();
    });
    if (hero.current) observer.observe(hero.current);
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      motion.removeEventListener("change", syncMotion);
      observer.disconnect();
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, [hero]);

  useEffect(() => {
    if (reduced || !page.current) return;
    const animations = timeline(page.current);
    clips.current = animations;
    // Keep the finished server frame briefly on first load.
    for (const clip of animations) clip.currentTime = finished;
    return () => {
      for (const clip of animations) clip.cancel();
      clips.current = [];
    };
  }, [page, reduced]);

  useEffect(() => {
    const animations = clips.current;
    if (previous.current !== script) {
      previous.current = script;
      for (const clip of animations) clip.currentTime = paused ? finished : 0;
    }
    const time = animations[0]?.currentTime;
    for (const clip of animations) {
      if (step !== null) clip.currentTime = previews[step] * duration;
      if (visible && !paused && step === null) clip.play();
      else clip.pause();
    }
    return () => {
      if (step !== null && clips.current === animations) {
        for (const clip of animations) clip.currentTime = time;
      }
    };
  }, [paused, visible, step, reduced, script]);

  return { paused, toggle: () => setPaused(value => !value), preview };
}

export function usePointer(hero: ElementRef) {
  useEffect(() => {
    const element = hero.current;
    if (!element) return;
    const media = window.matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)");
    let frame = 0;
    const move = (event: PointerEvent) => {
      if (!media.matches || event.pointerType === "touch") return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const bounds = element.getBoundingClientRect();
        const x = event.clientX - bounds.left;
        element.style.setProperty("--glow-x", `${x}px`);
        element.style.setProperty("--glow-y", `${event.clientY - bounds.top}px`);
        element.style.setProperty("--tilt", `${(x / bounds.width - 0.5) * 12}deg`);
      });
    };
    const reset = () => {
      cancelAnimationFrame(frame);
      element.style.removeProperty("--glow-x");
      element.style.removeProperty("--glow-y");
      element.style.removeProperty("--tilt");
    };
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerleave", reset);
    media.addEventListener("change", reset);
    return () => {
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerleave", reset);
      media.removeEventListener("change", reset);
      reset();
    };
  }, [hero]);
}

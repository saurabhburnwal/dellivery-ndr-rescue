import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pollWhileActive } from "@/components/poll";

const page = Object.assign(new EventTarget(), { hidden: false });
const view = new EventTarget();
const minutes = (count: number) => count * 60_000;

function show(visible: boolean) {
  page.hidden = !visible;
  page.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  page.hidden = false;
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", view);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("stops in a hidden tab and catches up as soon as it is shown", () => {
  const work = vi.fn();
  const stop = pollWhileActive(work, 3000);
  vi.advanceTimersByTime(6000);
  expect(work).toHaveBeenCalledTimes(2);
  show(false);
  vi.advanceTimersByTime(minutes(60));
  expect(work).toHaveBeenCalledTimes(2);
  show(true);
  expect(work).toHaveBeenCalledTimes(3);
  vi.advanceTimersByTime(3000);
  expect(work).toHaveBeenCalledTimes(4);
  stop();
});

it("stops after ten unused minutes and resumes on the next touch or key", () => {
  const work = vi.fn();
  const stop = pollWhileActive(work, 3000);
  vi.advanceTimersByTime(minutes(10));
  const calls = work.mock.calls.length;
  vi.advanceTimersByTime(minutes(60));
  expect(work).toHaveBeenCalledTimes(calls);
  view.dispatchEvent(new Event("pointerdown"));
  expect(work).toHaveBeenCalledTimes(calls + 1);
  stop();
});

it("does not poll early while the page is already active", () => {
  const work = vi.fn();
  const stop = pollWhileActive(work, 3000);
  view.dispatchEvent(new Event("keydown"));
  expect(work).not.toHaveBeenCalled();
  stop();
});

it("keeps going during a call, even hidden and untouched", () => {
  let inCall = true;
  const work = vi.fn();
  const stop = pollWhileActive(work, 3000, () => inCall);
  show(false);
  vi.advanceTimersByTime(minutes(20));
  expect(work).toHaveBeenCalledTimes(400);
  inCall = false;
  vi.advanceTimersByTime(minutes(20));
  expect(work).toHaveBeenCalledTimes(400);
  stop();
});

it("removes its timer and listeners", () => {
  const work = vi.fn();
  pollWhileActive(work, 3000)();
  show(false);
  show(true);
  view.dispatchEvent(new Event("pointerdown"));
  vi.advanceTimersByTime(minutes(1));
  expect(work).not.toHaveBeenCalled();
});

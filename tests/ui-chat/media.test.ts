import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { withTimeout } from "@/components/withTimeout";
import { unlockAudio, unlockSpeech } from "@/components/call/audio";
import { record } from "@/components/call/record";
import { startRinging } from "@/components/call/ring";
import { recognize, speak, transcribe } from "@/components/call/speech";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("times out a stalled operation and forwards cancellation without new AbortSignal methods", async () => {
  vi.stubGlobal("AbortSignal", {});
  const parent = new AbortController();
  const aborted = vi.fn();
  function stall(signal: AbortSignal) {
    signal.addEventListener("abort", aborted);
    return new Promise<void>(() => {});
  }
  const timed = expect(withTimeout(15000, parent.signal, stall)).rejects.toMatchObject({ name: "AbortError" });
  await vi.advanceTimersByTimeAsync(15000);
  await timed;
  const pending = withTimeout(35000, parent.signal, stall);
  parent.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await expect(withTimeout(100, parent.signal, stall)).rejects.toMatchObject({ name: "AbortError" });
  expect(aborted).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it("clears the STT timer after success and preserves the browser fallback", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ text: "  Hello  " }))
    .mockResolvedValueOnce(Response.json({ fallback: "browser" }, { status: 503 }));
  vi.stubGlobal("fetch", fetch);
  const signal = new AbortController().signal;
  await expect(transcribe(new Blob(), "test", signal)).resolves.toBe("Hello");
  await expect(transcribe(new Blob(), "test", signal)).resolves.toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["timeout", "visibilitychange", "pagehide", "unmount"])("silences offline ringing on %s", reason => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  const vibrate = vi.fn();
  const dismiss = vi.fn();
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("navigator", { vibrate });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const stop = startRinging(() => null, dismiss);
  expect(vibrate).toHaveBeenCalledWith([220, 120, 220]);
  if (reason === "timeout") {
    vi.advanceTimersByTime(44999);
    expect(dismiss).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
  } else if (reason === "visibilitychange") {
    page.hidden = true;
    page.dispatchEvent(new Event(reason));
  } else if (reason === "pagehide") {
    window.dispatchEvent(new Event(reason));
  } else {
    stop();
  }
  vi.advanceTimersByTime(60000);
  expect(dismiss).toHaveBeenCalledTimes(reason === "unmount" ? 0 : 1);
  expect(vibrate).toHaveBeenLastCalledWith(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("starts a silent buffer in the tap handler, before resuming finishes", () => {
  const player = { start: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), onended: () => {} };
  const audio = {
    state: "suspended", sampleRate: 48000, resume: vi.fn(async () => {}),
    createBufferSource: () => player, createBuffer: vi.fn(),
  };
  vi.stubGlobal("AudioContext", class {});
  expect(unlockAudio(audio as unknown as AudioContext)).toBe(audio);
  expect(audio.resume).toHaveBeenCalledOnce();
  expect(audio.createBuffer).toHaveBeenCalledWith(1, 1, 48000);
  expect(player.start).toHaveBeenCalledOnce();
  player.onended();
  expect(player.disconnect).toHaveBeenCalledOnce();
});

it("releases failed playback setup and leaves the call free to use captions", () => {
  const close = vi.fn(async () => {});
  const disconnect = vi.fn();
  function fail() { throw new Error("Playback unavailable"); }
  vi.stubGlobal("AudioContext", class {
    state = "running";
    close = close;
    createBuffer = fail;
    createBufferSource() { return { disconnect }; }
  });
  vi.stubGlobal("SpeechSynthesisUtterance", class {});
  vi.stubGlobal("speechSynthesis", { speak: fail });
  expect(unlockAudio(null)).toBeNull();
  expect(unlockSpeech()).toBeUndefined();
  expect(close).toHaveBeenCalledOnce();
  expect(disconnect).toHaveBeenCalledOnce();
});

it("disconnects playback when hang-up never causes an ended event", async () => {
  const controller = new AbortController();
  const player = { start: () => controller.abort(), connect: vi.fn(), disconnect: vi.fn(), stop: vi.fn() };
  const audio = { state: "running", decodeAudioData: async () => ({}), createBufferSource: () => player };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(new Uint8Array(4))));
  await expect(speak("Hi", "en", "test", audio as unknown as AudioContext, controller.signal))
    .rejects.toMatchObject({ name: "AbortError" });
  expect(player.disconnect).toHaveBeenCalledOnce();
  expect(player.stop).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("reports microphone levels from the existing samples and resets them on hang-up", async () => {
  const controller = new AbortController();
  const level = vi.fn();
  const stream = { getTracks: () => [] };
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => stream } });
  vi.stubGlobal("MediaRecorder", class {
    start() {}
    stop() {}
  });
  let volume = 0.0625;
  const audio = {
    createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
    createAnalyser: () => ({
      fftSize: 32, disconnect: vi.fn(), getFloatTimeDomainData: (data: Float32Array) => data.fill(volume),
    }),
  } as unknown as AudioContext;
  const recording = record(audio, controller.signal, level);
  await vi.advanceTimersByTimeAsync(80);
  expect(level).toHaveBeenLastCalledWith(0.5);
  volume = 0.5;
  await vi.advanceTimersByTimeAsync(80);
  expect(level).toHaveBeenLastCalledWith(1);
  controller.abort();
  await expect(recording).rejects.toMatchObject({ name: "AbortError" });
  expect(level).toHaveBeenLastCalledWith(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("releases microphone tracks when a recorder misses its stop event or permission arrives late", async () => {
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop }] };
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => stream } });
  const controller = new AbortController();
  const disconnect = vi.fn();
  const audio = {
    createMediaStreamSource: () => ({ connect: vi.fn(), disconnect }),
    createAnalyser: () => ({ fftSize: 32, disconnect }),
  } as unknown as AudioContext;
  const stopRecorder = vi.fn();
  vi.stubGlobal("MediaRecorder", class {
    state = "recording";
    start() { controller.abort(); }
    stop = stopRecorder;
  });
  await expect(record(audio, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(stopRecorder).toHaveBeenCalledOnce();
  expect(disconnect).toHaveBeenCalledTimes(2);
  const late = new AbortController();
  const result = record(audio, late.signal);
  late.abort();
  await expect(result).resolves.toBeNull();
  expect(stop).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it("treats a 15-second browser timeout as silence and releases the sound indicator", async () => {
  const level = vi.fn();
  const abort = vi.fn();
  vi.stubGlobal("SpeechRecognition", class {
    onsoundstart?: () => void;
    start() { this.onsoundstart?.(); }
    abort = abort;
  });
  const result = recognize("en", new AbortController().signal, vi.fn(), level);
  expect(level).toHaveBeenLastCalledWith(1);
  await vi.advanceTimersByTimeAsync(15000);
  await expect(result).resolves.toBe("");
  expect(abort).toHaveBeenCalledOnce();
  expect(level).toHaveBeenLastCalledWith(0);
});

it("cleans up browser recognition and synthesis after synchronous start failures", async () => {
  const abort = vi.fn();
  const cancel = vi.fn();
  function fail() { throw new Error("Unavailable"); }
  vi.stubGlobal("webkitSpeechRecognition", class { start = fail; abort = abort; });
  vi.stubGlobal("SpeechSynthesisUtterance", class {});
  vi.stubGlobal("speechSynthesis", { speak: fail, cancel });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ fallback: "browser" }, { status: 503 })));
  const signal = new AbortController().signal;
  await expect(recognize("en", signal, vi.fn())).rejects.toThrow("Unavailable");
  await expect(speak("Hello", "en", "test", null, signal)).rejects.toThrow("Unavailable");
  expect(abort).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

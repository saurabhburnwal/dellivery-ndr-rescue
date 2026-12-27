"use client";

import { useEffect, useRef, useState } from "react";
import { pollWhileActive } from "../poll";
import { conversationUrl } from "./data";

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...options });
  if (response.status === 401 && path.startsWith("/api/ops/")) {
    window.location.replace("/login");
    throw new Error("Session expired. Sign in again.");
  }
  if (response.status === 409 && options?.method === "POST" && path.endsWith("/messages")) {
    throw new Error("Turn on Take over first");
  }
  if (response.status === 409 && response.headers.get("content-type")?.startsWith("text/plain")) {
    throw new Error(await response.text());
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = data?.message || data?.error?.message || data?.error;
    if (typeof message === "string") throw new Error(message);
    throw new Error(`Request failed (${response.status}). Please try again.`);
  }
  if (data === null && response.status !== 204) throw new Error("Unexpected server response.");
  return data;
}

export function send<T>(path: string, body?: unknown, method = "POST") {
  return request<T>(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function requestCall(id: string, kind: "browser" | "twilio") {
  const url = conversationUrl(id) + "/call";
  if (kind === "twilio") {
    await send(url, { kind });
    return "Call requested on the verified demo phone.";
  }
  const { incomingCall } = await send<{ incomingCall: { status: "ringing" | "active" } }>(url, { kind });
  return incomingCall.status === "active" ? "A browser call is already active."
    : "Ringing the customer chat. Open the chat to answer.";
}

export function requestReminder(id: string) {
  return send<{ sent: boolean }>(conversationUrl(id) + "/remind");
}

export function errorMessage(error: unknown) {
  if (error instanceof TypeError) return "Cannot connect. Check your connection and try again.";
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

type Result<T> = { path: string; data?: T; error?: string };

export function useResource<T>(path: string | null, interval = 0, revision?: string) {
  const [result, setResult] = useState<Result<T>>();
  const reload = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    if (!path) return;
    let pending: AbortController | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function load(url: string) {
      clearTimeout(retry);
      // One-off reads should show loading again on a new revision or retry.
      if (!interval) setResult(undefined);
      // A manual refresh after a write supersedes any earlier poll.
      pending?.abort();
      pending = new AbortController();
      const { signal } = pending;
      try {
        const data = await request<T>(url, { signal });
        if (!signal.aborted) setResult({ path: url, data });
      } catch (error) {
        // Keep the last successful result on screen during a polling outage.
        if (signal.aborted) return;
        setResult(previous => ({
          path: url, error: errorMessage(error), data: previous?.path === url ? previous.data : undefined,
        }));
        if (!interval) retry = setTimeout(() => void load(url), 15000);
      } finally {
        if (!signal.aborted) pending = null;
      }
    }
    reload.current = () => load(path);
    void load(path);
    const stop = interval ? pollWhileActive(() => {
      if (!pending) void load(path);
    }, interval) : undefined;
    return () => {
      reload.current = null;
      pending?.abort();
      clearTimeout(retry);
      stop?.();
    };
  }, [path, interval, revision]);

  const current = result?.path === path ? result : undefined;
  return { data: current?.data, error: current?.error, refresh: () => reload.current?.() };
}

export function useAction() {
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  function clear() {
    setError("");
    setSuccess("");
  }
  async function run(name: string, work: () => Promise<string | void>) {
    if (pending) return;
    clear();
    setPending(name);
    try {
      setSuccess((await work()) || "");
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPending("");
    }
  }
  return { pending, error, success, run, clear };
}

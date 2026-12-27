// Keep the timeout active through response body reads, then release both handles.
export async function withTimeout<T>(
  ms: number, parent: AbortSignal, run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (parent.aborted) throw new DOMException("Cancelled", "AbortError");
  const controller = new AbortController();
  const abort = () => controller.abort();
  parent.addEventListener("abort", abort);
  const timer = setTimeout(abort, ms);
  try {
    // Some media APIs never fire their end event on cancellation.
    return await new Promise<T>((resolve, reject) => {
      controller.signal.onabort = () => reject(new DOMException("Cancelled", "AbortError"));
      run(controller.signal).then(resolve, reject);
    });
  } finally {
    clearTimeout(timer);
    controller.signal.onabort = null;
    parent.removeEventListener("abort", abort);
  }
}

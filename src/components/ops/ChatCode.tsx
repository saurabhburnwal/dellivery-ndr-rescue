"use client";

import { ExternalLink, QrCode, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Feedback, Notice, secondary } from "./ui";

export function ChatCode({ url }: { url: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState("loading");
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    import("qrcode")
      .then(qr => qr.toCanvas(target, url, { width: 312, margin: 4 }))
      .then(() => setState("ready"))
      .catch(() => setState("error"));
  }, [url]);
  return (
    <div className="grid size-[158px] shrink-0 place-items-center rounded-lg border border-line bg-card">
      {state === "loading" && <Notice>Generating QR…</Notice>}
      {state === "error" && <Feedback error="QR unavailable. Use the chat link." />}
      <canvas ref={canvas} role="img" aria-label="QR code for customer chat" hidden={state !== "ready"}
        className="qr-in size-[156px]! rounded-lg" />
    </div>
  );
}

// Every conversation has its own customer page. Operators can open it to see
// what the customer sees, or answer as the customer in the sandbox.
export function ChatDialog({ token }: { token: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState<string>();
  return (
    <>
      <button title="Customer chat" className={secondary + " size-10 p-0! @min-[620px]:w-auto @min-[620px]:px-2.5!"}
        onClick={() => { setUrl(new URL(`/c/${token}`, window.location.origin).href); dialog.current?.showModal(); }}>
        <QrCode size={18} aria-hidden /><span className="sr-only @min-[620px]:not-sr-only">Customer chat</span>
      </button>
      <dialog ref={dialog} aria-labelledby="chat-title" onClose={() => setUrl(undefined)}
        className="m-auto w-[min(90vw,26rem)] rounded-2xl bg-card p-5 text-ink shadow-lg backdrop:bg-call-dark/45">
        <header className="mb-2 flex items-center justify-between">
          <h2 id="chat-title" className="text-lg font-semibold">Customer chat</h2>
          <button className="grid size-9 place-items-center rounded-lg hover:bg-surface" onClick={() => dialog.current?.close()} aria-label="Close">
            <X size={18} aria-hidden />
          </button>
        </header>
        {url && (
          <div className="grid justify-items-center gap-3 text-center">
            <p className="text-[13px]/[18px] text-ink-muted">Scan with your phone camera or open the link to reply as this customer.</p>
            <ChatCode url={url} />
            <a className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
              href={url} target="_blank" rel="noopener noreferrer">
              Open chat <ExternalLink size={15} aria-hidden />
            </a>
          </div>
        )}
      </dialog>
    </>
  );
}

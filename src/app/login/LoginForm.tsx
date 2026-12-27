"use client";

import { useState } from "react";
import { send, useAction } from "@/components/ops/api";
import { Feedback, field, primary } from "@/components/ops/ui";

type Credentials = { email: string; password: string };

export function LoginForm({ hint, demo }: { hint?: Credentials; demo: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const action = useAction();

  function signIn() {
    action.run("login", async () => {
      await send("/api/auth/login", { email: email.trim(), password });
      window.location.replace(demo ? "/console/demo" : "/console");
    });
  }

  return (
    <>
      <form className="flex flex-col gap-4 text-xs font-medium" method="post"
        onSubmit={event => { event.preventDefault(); signIn(); }}>
        <label className="grid gap-1">
          Email
          <input required type="email" autoComplete="email" name="email" placeholder="Enter your email"
            className={field} value={email} onChange={event => setEmail(event.target.value)} />
        </label>
        <label className="grid gap-1">
          Password
          <input required type="password" autoComplete="current-password" name="password"
            placeholder="Enter your password" className={field} value={password}
            onChange={event => setPassword(event.target.value)} />
        </label>
        <Feedback error={action.error === "Invalid credentials" ? "Incorrect email or password. Try again." : action.error} />
        <button type="submit" disabled={!!action.pending} className={primary}>
          {action.pending ? "Signing in…" : "Sign in"}
        </button>
      </form>
      {hint && (
        <section className="mt-6 grid gap-1 rounded-xl border border-line bg-surface p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-medium">Test login</h2>
            <button className="font-semibold text-primary hover:underline" type="button"
              onClick={() => { setEmail(hint.email); setPassword(hint.password); action.clear(); }}>
              Fill credentials
            </button>
          </div>
          <p className="font-mono text-ink-muted">Email: {hint.email}</p>
          <p className="font-mono whitespace-pre-wrap text-ink-muted">Password: {hint.password}</p>
        </section>
      )}
    </>
  );
}

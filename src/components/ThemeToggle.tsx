"use client";

import { Moon, Sun } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";

// Runs in <head> before the first paint, so the page never flashes the wrong
// theme. Without a saved choice the theme follows the device.
export const themeScript = `(() => {
  const device = matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    let saved;
    try { saved = localStorage.getItem("theme"); } catch {}
    document.documentElement.dataset.theme = saved || (device.matches ? "dark" : "light");
  };
  apply();
  device.addEventListener("change", apply);
})()`;

function toggle(event: MouseEvent<HTMLButtonElement>) {
  const root = document.documentElement;
  const next = root.dataset.theme === "dark" ? "light" : "dark";
  const device = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  try {
    // Choosing the device's own theme means following the device again.
    if (next === device) localStorage.removeItem("theme");
    else localStorage.setItem("theme", next);
  } catch {
    // Storage can be blocked. The choice then lasts until the page closes.
  }
  const apply = () => { root.dataset.theme = next; };
  if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return apply();

  // The new theme spreads from the button that was pressed.
  const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
  root.style.setProperty("--reveal", `${left + width / 2}px ${top + height / 2}px`);
  document.startViewTransition(apply);
}

export function ThemeToggle({ className = "", children }: { className?: string; children?: ReactNode }) {
  return (
    <button type="button" onClick={toggle} className={className} aria-label="Switch between light and dark theme">
      <Sun size={18} className="hidden dark:block" aria-hidden />
      <Moon size={18} className="dark:hidden" aria-hidden />
      {children}
    </button>
  );
}

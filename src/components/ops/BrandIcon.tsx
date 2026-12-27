import Image from "next/image";
import { useState } from "react";
import { initials } from "./data";

// Use local assets so rendering the directory never sends brand names to a logo service.
const logos = new Map<string, [file: string, style: string]>([
  ["bewakoof", ["bewakoof", ""]],
  ["boat", ["boat", ""]],
  ["bombay shaving co", ["bombay-shaving-company", "bg-[#17191e] p-1"]],
  ["bombay shaving company", ["bombay-shaving-company", "bg-[#17191e] p-1"]],
  ["lenskart", ["lenskart", "bg-[#000042] p-1"]],
  ["lenskart lite", ["lenskart", "bg-[#000042] p-1"]],
  ["mamaearth", ["mamaearth", "bg-white p-1.5"]],
  ["plum", ["plum", "bg-white p-1"]],
  ["snitch", ["snitch", "bg-black"]],
  ["sugar cosmetics", ["sugar-cosmetics", "bg-black p-1"]],
  ["the souled store", ["the-souled-store", ""]],
  ["wakefit", ["wakefit", ""]],
]);

export function BrandIcon({ name }: { name: string }) {
  const [failed, setFailed] = useState<string>();
  const logo = logos.get(name.trim().toLowerCase().replace(/\s+/g, " "));
  if (!logo || failed === logo[0]) {
    return (
      <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-warning-soft font-semibold text-on-warning-soft">
        {initials(name)}
      </span>
    );
  }
  const [file, style] = logo;
  return (
    <Image src={`/brands/${file}.png`} alt="" width={40} height={40} unoptimized
      className={`size-10 shrink-0 rounded-xl object-contain outline -outline-offset-1 outline-black/10 dark:outline-white/15 ${style}`}
      onError={() => setFailed(file)} />
  );
}

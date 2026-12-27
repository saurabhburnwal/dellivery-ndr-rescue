// Decorative landscape behind the demo, with the same parcel mark as the app.
export function DeliveryScene() {
  return (
    <svg viewBox="0 0 540 220" aria-hidden className="mt-auto w-full" fill="none">
      <defs>
        <linearGradient id="cargo" x2="0.8" y2="1">
          <stop stopColor="var(--color-indigo-400)" /><stop offset="1" stopColor="var(--color-indigo-700)" />
        </linearGradient>
        <linearGradient id="pin" x2="0" y2="1">
          <stop stopColor="var(--color-amber-300)" /><stop offset="1" stopColor="var(--color-orange-400)" />
        </linearGradient>
        <pattern id="windows" width="15" height="19" patternUnits="userSpaceOnUse">
          <rect width="6" height="9" rx="1.5" fill="var(--color-on-primary)" opacity=".65" />
        </pattern>
        <g id="wheel">
          <circle r="20" fill="var(--color-indigo-950)" /><circle r="12" fill="var(--color-indigo-300)" />
          <circle r="7" fill="var(--color-indigo-500)" /><circle r="3" fill="var(--color-indigo-50)" />
        </g>
        <g id="tree">
          <ellipse cy="-30" rx="15" ry="28" fill="var(--color-indigo-400)" />
          <path d="M0 0v-38m0 23 7-7m-7-4-7-7" stroke="var(--color-indigo-600)" strokeWidth="2.5" strokeLinecap="round" />
        </g>
      </defs>
      <g className="dark:opacity-45">
        <circle cx="414" cy="92" r="61" fill="var(--color-on-primary)" opacity=".45" />
        <path d="M40 52a13 13 0 0 1 13-13 21 21 0 0 1 40 3 13 13 0 0 1 16 10zm225-25a10 10 0 0 1 12-8 14 14 0 0 1 27 2 9 9 0 0 1 12 6zm192 14a9 9 0 0 1 11-9 16 16 0 0 1 31 3 9 9 0 0 1 11 6z" fill="var(--color-on-primary)" />
        <path d="M0 81h43v35h24V77h51v53h16V94h42v79h174V99h37v29h20V77h31v27h17V69h34v52h21V81h30v120H0z" fill="var(--color-indigo-200)" />
        <path d="M0 86h43v88H0zm70-3h45v80H70zm340 2h26v90h-26zm47-9h30v100h-30zm55 11h28v90h-28z" fill="url(#windows)" />
        <path d="M0 170q7-30 38-18 18-27 45-2 26-11 45 19h275q20-29 43-14 24-39 51-8 23-18 43-6v47H0z" fill="var(--color-indigo-300)" />
        <use href="#tree" x="50" y="186" /><use href="#tree" transform="translate(80 186) scale(.68)" />
        <use href="#tree" transform="translate(477 186) scale(1.3)" /><use href="#tree" x="504" y="186" />
        <path d="M0 185h540v35H0z" fill="var(--color-indigo-300)" />
        <path d="M0 206h540" stroke="var(--color-on-primary)" strokeWidth="3" strokeDasharray="34 21" opacity=".7" />
      </g>
      <path d="M94 95c38 0 17-62 93-62s105 38 180 12" stroke="var(--color-indigo-400)" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="5 8" />
      <circle cx="94" cy="95" r="5" fill="var(--color-indigo-500)" stroke="var(--color-on-primary)" strokeWidth="3" />
      <g transform="translate(398 40)">
        <ellipse cy="53" rx="18" ry="4.5" fill="var(--color-indigo-400)" opacity=".45" />
        <path d="M0 50S-28 21-28 0a28 28 0 1 1 56 0C28 21 0 50 0 50Z" fill="url(#pin)" />
        <circle r="12" fill="var(--color-on-primary)" />
      </g>
      <ellipse cx="259" cy="189" rx="157" ry="7" fill="var(--color-indigo-900)" opacity=".28" />
      <path d="M285 85h43q9 0 15 9l27 37 12 7v33h-97z" fill="var(--color-on-primary)" />
      <path d="M308 96h19q5 0 8 5l19 27h-46z" fill="var(--color-indigo-900)" />
      <path d="M316 96h11q5 0 8 5l19 27h-6z" fill="var(--color-indigo-500)" />
      <path d="M308 136h11" stroke="var(--color-indigo-500)" strokeWidth="4" strokeLinecap="round" />
      <rect x="130" y="60" width="165" height="108" rx="10" fill="url(#cargo)" />
      <path d="M141 72h142m-142 83h142" stroke="var(--color-on-primary)" opacity=".22" strokeWidth="3" strokeLinecap="round" />
      <path d="m190 103 22-12 22 12v23l-22 12-22-12zm0 0 22 12 22-12m-22 12v22" stroke="var(--color-on-primary)" strokeWidth="4.5" strokeLinejoin="round" />
      <circle cx="232" cy="96" r="7" fill="var(--color-amber-400)" />
      <path d="M119 114H92m27 14h-11m4 14H78" stroke="var(--color-indigo-400)" strokeWidth="4" strokeLinecap="round" />
      <rect x="122" y="162" width="266" height="12" rx="4" fill="var(--color-indigo-800)" />
      <rect x="369" y="141" width="14" height="9" rx="2" fill="var(--color-amber-400)" />
      <use href="#wheel" x="171" y="171" /><use href="#wheel" x="340" y="171" />
      <path d="M405 151h39v34h-39z" fill="var(--color-amber-400)" /><path d="M444 151h12v34h-12z" fill="var(--color-amber-600)" />
      <path d="M420 151h9v15h-9z" fill="var(--color-amber-100)" />
    </svg>
  );
}

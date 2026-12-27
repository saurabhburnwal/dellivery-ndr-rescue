"use client";

import { useRef } from "react";
import { House, LayoutDashboard, MapPinOff, PackageX } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Logo, secondary } from "@/components/ops/ui";
import { languageLabel, languageTag } from "../languages";
import { ThemeToggle } from "../ThemeToggle";
import { DemoLink, type Access } from "./DemoLink";
import { SampleChat, Steps } from "./SampleChat";
import type { Samples } from "./sample";
import { usePlayback, usePointer } from "./motion";

const icons = { CUSTOMER_NOT_REACHABLE: House, ADDRESS_ISSUE: MapPinOff, CUSTOMER_REFUSED: PackageX };

// The URL holds the choice, so it survives Back and also works before hydration,
// when the two pickers submit ordinary GET forms.
function choose(reason: string, language: string) {
  window.history.replaceState(null, "", "/?" + new URLSearchParams({ reason, language }));
}

export function HomeHero({ samples, signedIn, login }: Access & { samples: Samples }) {
  const params = useSearchParams();
  const scenario = samples.find(item => item.reason === params.get("reason")) ?? samples[0];
  const chat = scenario.conversations.find(item => item.language === params.get("language")) ?? scenario.conversations[0];
  const destination = `/console/demo?reason=${scenario.reason}&language=${chat.language}`;
  const hero = useRef<HTMLElement>(null);
  const page = useRef<HTMLElement>(null);
  const { paused, toggle, preview } = usePlayback(page, hero, destination);
  usePointer(page);

  return (
    <main ref={page} className="home ops-ui mx-auto flex min-h-dvh max-w-6xl flex-col justify-center gap-10 px-4 py-7 font-sans sm:px-8 sm:py-12">
      <div className="home-map" aria-hidden />
      <section ref={hero} aria-labelledby="hero-heading"
        className="home-hero relative grid items-center gap-8 lg:grid-cols-2 lg:gap-12">
        <div className="mx-auto w-full max-w-md lg:mx-0 lg:max-w-lg">
          <div className="flex items-center gap-3 text-lg font-semibold tracking-tight">
            <Logo large /> Dellivery
            <span className="border-l border-line pl-3 text-sm font-medium tracking-normal text-ink-muted">NDR Rescue</span>
            <ThemeToggle className={secondary + " ml-auto size-11 p-0!"} />
          </div>
          <h1 id="hero-heading" className="mt-7 text-[clamp(2.6rem,6vw,4.5rem)] leading-[1.03] font-semibold tracking-[-0.055em]">
            Rescue failed <span className="block text-primary">deliveries.</span>
          </h1>
          <p className="mt-4 max-w-md text-base leading-relaxed text-ink-muted sm:text-lg">
            Customers can fix an address or reschedule a cash-on-delivery order in chat. The AI agent confirms every change with them.
          </p>

          <fieldset className="mt-6 max-w-[26rem]">
            <legend className="mb-2 text-[13px] font-semibold">Scenario</legend>
            <form action="/" method="get" onSubmit={event => event.preventDefault()} className="flex flex-wrap gap-2">
              <input type="hidden" name="language" value={chat.language} />
              {samples.map(item => {
                const Icon = icons[item.reason];
                return (
                  <button key={item.reason} name="reason" value={item.reason} aria-pressed={scenario.reason === item.reason}
                    className="home-chip" onClick={() => choose(item.reason, chat.language)}>
                    <Icon size={16} aria-hidden className="hidden sm:block" /> {item.label}
                  </button>
                );
              })}
            </form>
          </fieldset>
          <fieldset className="mt-4 max-w-[26rem]">
            <legend className="mb-2 text-[13px] font-semibold">Language</legend>
            <form action="/" method="get" onSubmit={event => event.preventDefault()}
              className="home-languages flex flex-wrap rounded-xl border border-line bg-card p-1">
              <input type="hidden" name="reason" value={scenario.reason} />
              {scenario.conversations.map(({ language, name }) => (
                <button key={language} name="language" value={language} aria-pressed={language === chat.language}
                  lang={languageTag(language)} title={languageLabel(language)}
                  onClick={() => choose(scenario.reason, language)}>
                  {name}
                </button>
              ))}
            </form>
          </fieldset>

          <div className="mt-7 flex max-w-[26rem] flex-wrap gap-2 sm:gap-3">
            <DemoLink signedIn={signedIn} login={login} destination={destination} />
            <Link href="/console" className={secondary + " min-h-12 flex-1 whitespace-nowrap hover:bg-surface-low"}>
              <LayoutDashboard size={16} aria-hidden className="hidden sm:block" /> Open ops console
            </Link>
          </div>
        </div>
        <SampleChat chat={chat} paused={paused} toggle={toggle} />
      </section>
      <Steps preview={preview} />
    </main>
  );
}

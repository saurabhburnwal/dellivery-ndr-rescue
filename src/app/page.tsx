import { cookies } from "next/headers";
import Link from "next/link";
import { ArrowRight, FlaskConical, MessageSquareText, PackageX, Truck } from "lucide-react";
import { sessionCookie } from "@/lib/auth";
import { Logo, primary, secondary } from "@/components/ops/ui";
import "@/components/ops/ops.css";

const steps = [
  { icon: PackageX, title: "Create a failed delivery", detail: "Choose a reason and customer language in the demo." },
  { icon: MessageSquareText, title: "Reply as the customer", detail: "Open the chat or scan the QR code. Agree on a fix with the agent." },
  { icon: Truck, title: "Check the shipment", detail: "See the confirmed update in the console timeline or take over the chat." },
];

export default async function Home() {
  const signedIn = (await cookies()).has(sessionCookie);
  return (
    <main className="ops-ui mx-auto flex min-h-dvh max-w-4xl flex-col justify-center gap-10 px-5 py-10 font-sans sm:gap-14 sm:px-8">
      <header className="flex flex-col items-start gap-5">
        <Logo large />
        <div>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Dellivery NDR Rescue</h1>
          <p className="mt-3 text-base text-ink-muted sm:text-lg">
            An AI agent chats with customers to fix failed cash-on-delivery orders.
          </p>
        </div>
        <div className="flex w-full flex-wrap gap-3">
          <Link href="/console" className={primary + " min-h-11 max-sm:w-full"}>
            Open ops console <ArrowRight size={16} aria-hidden />
          </Link>
          <Link href={signedIn ? "/console/demo" : "/login?next=demo"} className={secondary + " min-h-11 max-sm:w-full"}>
            <FlaskConical size={16} aria-hidden /> Try the demo
          </Link>
        </div>
      </header>
      <ol className="grid divide-y divide-line rounded-2xl border border-line bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {steps.map(({ icon: Icon, title, detail }, index) => (
          <li key={title} className="p-5 sm:p-6">
            <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-primary">
              <Icon size={18} aria-hidden /> Step {index + 1}
            </div>
            <h2 className="font-semibold tracking-tight">{title}</h2>
            <p className="mt-1 text-sm text-ink-muted">{detail}</p>
          </li>
        ))}
      </ol>
    </main>
  );
}

import { Logo, secondary } from "@/components/ops/ui";
import { ThemeToggle } from "@/components/ThemeToggle";
import "@/components/ops/ops.css";
import { LoginForm } from "./LoginForm";
import { testLogin } from "./test-login";

export const dynamic = "force-dynamic";

export default async function Login({ searchParams }: {
  searchParams: Promise<{ next?: string }>;
}) {
  const demo = (await searchParams).next === "demo";
  return (
    <main className="ops-ui relative grid min-h-dvh place-items-center p-4 font-sans">
      <ThemeToggle className={secondary + " absolute top-4 right-4 size-11 p-0!"} />
      <div className="w-full max-w-sm rounded-2xl border border-line bg-card p-6 shadow-xs sm:p-8">
        <header className="mb-6 flex flex-col items-center gap-2 text-center">
          <Logo large />
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Dellivery NDR Rescue</h1>
            <p className="mt-1 text-[13px]/[18px] text-ink-muted">
              {demo ? "Sign in to try the demo" : "Sign in to the NDR operations console"}
            </p>
          </div>
        </header>
        <LoginForm hint={testLogin(process.env.OPS_USERS)} demo={demo} />
      </div>
    </main>
  );
}

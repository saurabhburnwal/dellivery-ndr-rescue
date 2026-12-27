import { cookies } from "next/headers";
import { sessionCookie } from "@/lib/auth";
import { HomeHero } from "@/components/home/HomeHero";
import { samples } from "@/components/home/sample";
import "@/components/ops/ops.css";
import "@/components/home/home.css";
import { testLogin } from "./login/test-login";

type HomeProps = { searchParams?: Promise<{ reason?: string; language?: string }> };

export default async function Home({ searchParams }: HomeProps) {
  const signedIn = (await cookies()).has(sessionCookie);
  const login = signedIn ? undefined : testLogin(process.env.OPS_USERS);

  // Before hydration the two pickers submit ordinary GET forms.
  const params = await searchParams;
  const scenario = samples.findIndex(item => item.reason === params?.reason);
  const language = samples[0].conversations.findIndex(item => item.language === params?.language);
  return (
    <HomeHero samples={samples} signedIn={signedIn} login={login}
      initialScenario={Math.max(0, scenario)} initialLanguage={Math.max(0, language)} />
  );
}

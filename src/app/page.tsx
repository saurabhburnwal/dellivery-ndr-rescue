import { cookies } from "next/headers";
import { isValidSession, sessionCookie } from "@/lib/auth";
import { HomeHero } from "@/components/home/HomeHero";
import { samples } from "@/components/home/sample";
import "@/components/ops/ops.css";
import "@/components/home/home.css";
import { testLogin } from "./login/test-login";

export default async function Home() {
  // An expired or invalid cookie must still get the one-click demo login.
  const signedIn = await isValidSession((await cookies()).get(sessionCookie)?.value);
  const login = signedIn ? undefined : testLogin(process.env.OPS_USERS);
  return <HomeHero samples={samples} signedIn={signedIn} login={login} />;
}

import "dotenv/config";
import { webhookSignature } from "../src/lib/crypto";
import { getEnv, requireEnv } from "../src/lib/env";
import { TmsClient } from "../src/lib/tms/client";

async function register() {
  const base = getEnv().PUBLIC_BASE_URL;
  if (!base) throw new Error("Missing PUBLIC_BASE_URL");
  const url = new URL("/api/webhooks/tms", base);
  url.searchParams.set("sig", webhookSignature());
  const client = new TmsClient({ baseUrl: requireEnv("TMS_BASE_URL"), apiKey: requireEnv("TMS_API_KEY") });
  await client.registerWebhook(url.href);
  console.log("TMS webhook registered.");
}

register().catch(() => {
  // The callback URL contains the credential.
  console.error("Webhook registration failed. Check PUBLIC_BASE_URL, SESSION_SECRET and TMS configuration.");
  process.exitCode = 1;
});

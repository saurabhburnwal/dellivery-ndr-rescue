import { z } from "zod";

const optional = z.string().min(1).optional();
const minutes = z.coerce.number().int().nonnegative();
const schema = z.object({
  TMS_BASE_URL: z.url().optional(),
  TMS_API_KEY: optional,
  TMS_TENANT_ID: optional,
  DATABASE_URL: z.url().optional(),
  GEMINI_API_KEY: optional,
  GEMINI_MODEL: z.string().default("gemini-flash-latest"),
  GROQ_API_KEY: optional,
  GROQ_MODEL: z.string().default("llama-3.3-70b-versatile"),
  SARVAM_API_KEY: optional,
  TWILIO_ACCOUNT_SID: optional,
  TWILIO_AUTH_TOKEN: optional,
  TWILIO_FROM_NUMBER: optional,
  DEMO_CALL_TO: optional,
  EVAL_HOOKS_ENABLED: z.string().optional().transform(value => value === "true"),
  OPS_USERS: optional,
  SESSION_SECRET: optional,
  CRON_SECRET: optional,
  PUBLIC_BASE_URL: z.url().optional(),
  REMINDER_AFTER_MINUTES: minutes.default(2),
  VOICE_AFTER_MINUTES: minutes.default(4),
});

// Empty entries in the example env are unset. Importing a route during build
// must neither validate credentials nor open a database connection.
export function getEnv() {
  const values = Object.fromEntries(
    Object.keys(schema.shape).map(key => [key, process.env[key] || undefined]),
  );
  return schema.parse(values);
}

export function requireEnv(key: "TMS_BASE_URL" | "TMS_API_KEY" | "DATABASE_URL" | "SESSION_SECRET") {
  const value = getEnv()[key];
  if (!value) throw new Error(`Missing ${key}`);
  return value;
}

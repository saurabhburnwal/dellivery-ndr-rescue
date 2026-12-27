import { z } from "zod";

const optional = z.string().min(1).optional();
const minutes = z.coerce.number().int().nonnegative();
const modelList = (defaults: string) => z.string().optional().transform(value =>
  value?.split(",").map(model => model.trim()).filter(Boolean).join(",") || defaults,
);

export const modelEnv = z.object({
  GEMINI_MODEL: modelList("gemini-3.5-flash-lite,gemini-3.1-flash-lite"),
  GROQ_MODEL: modelList("qwen/qwen3.8-27b,openai/gpt-oss-20b"),
  NEBIUS_MODEL: modelList("Qwen/Qwen3.8-27B"),
});

const schema = z.object({
  ...modelEnv.shape,
  TMS_BASE_URL: z.url().optional(),
  TMS_API_KEY: optional,
  TMS_TENANT_ID: optional,
  DATABASE_URL: z.url().optional(),
  GEMINI_API_KEY: optional,
  GROQ_API_KEY: optional,
  NEBIUS_API_KEY: optional,
  NEBIUS_DAILY_LIMIT: z.coerce.number().int().nonnegative().default(100),
  SARVAM_API_KEY: optional,
  GNANI_API_KEY: optional,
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

export function speechKeys() {
  const sarvam = process.env.SARVAM_API_KEY?.trim();
  const gnani = process.env.GNANI_API_KEY?.trim();
  return sarvam || gnani ? { sarvam, gnani } : undefined;
}

export function requireEnv(key: "TMS_BASE_URL" | "TMS_API_KEY" | "DATABASE_URL" | "SESSION_SECRET") {
  const value = getEnv()[key];
  if (!value) throw new Error(`Missing ${key}`);
  return value;
}

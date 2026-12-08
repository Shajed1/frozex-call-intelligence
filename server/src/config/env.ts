import dotenv from "dotenv";
import { existsSync } from "node:fs";
import { z } from "zod";
dotenv.config({ path: existsSync(".env") ? ".env" : "../.env" });
const flag = z
  .enum(["true", "false"])
  .default("false")
  .transform((x) => x === "true");
const list = z
  .string()
  .default("")
  .transform((x) =>
    x
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
const trustProxyConfig = z
  .union([z.string(), z.boolean(), z.number()])
  .default("loopback")
  .transform((val) => {
    if (typeof val === "boolean") return val ? "loopback" : false;
    if (typeof val === "number") return val;
    const trimmed = String(val).trim();
    if (trimmed.toLowerCase() === "false") return false;
    if (trimmed.toLowerCase() === "true") return "loopback"; // do not blindly set true; defaults to loopback
    if (/^\d+$/.test(trimmed)) return parseInt(trimmed, 10);
    return trimmed; // e.g. "loopback", "127.0.0.1", "10.0.0.0/8"
  });
const env = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().min(1024).max(65535).default(4310),
    APP_URL: z.string().url(),
    APP_TIMEZONE: z.string().default("America/Winnipeg"),
    MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\//),
    CRM_DB_NAME: z.enum([
      "frozex_call_intelligence",
      "frozex_call_intelligence_test",
    ]),
    SESSION_SECRET: z.string().min(43),
    DATA_ENCRYPTION_KEY: z.string().regex(/^[a-fA-F0-9]{64}$/),
    CRM_WEBHOOK_SECRET: z.string().min(43),
    CRM_WEBHOOK_PREVIOUS_SECRET: z.string().default(""),
    CRM_REQUIRE_HMAC: z
      .enum(["true", "false"])
      .default("true")
      .transform((x) => x === "true"),
    RETELL_API_KEY: z.string().default(""),
    RETELL_WEBHOOK_VERIFICATION_KEY: z.string().default(""),
    RETELL_ALLOWED_AGENT_IDS: list,
    RETELL_ALLOWED_PHONE_NUMBERS: list,
    RETELL_SYNC_ENABLED: flag,
    TRANSCRIPT_ENABLED: flag,
    RECORDING_ENABLED: flag,
    CALL_DATA_RETENTION_DAYS: z.coerce
      .number()
      .int()
      .min(1)
      .max(3650)
      .default(90),
    WEBHOOK_MAX_BODY_SIZE: z.enum(["1mb", "2mb", "5mb"]).default("2mb"),
    TRUST_PROXY: trustProxyConfig,
  })
  .parse(process.env);
if (
  env.NODE_ENV === "production" &&
  (env.CRM_DB_NAME !== "frozex_call_intelligence" ||
    !env.APP_URL.startsWith("https://") ||
    !env.CRM_REQUIRE_HMAC ||
    !env.RETELL_ALLOWED_AGENT_IDS.length ||
    !env.RETELL_ALLOWED_PHONE_NUMBERS.length ||
    !env.TRUST_PROXY)
)
  throw Error("Unsafe production configuration");
if (
  env.NODE_ENV !== "production" &&
  env.CRM_DB_NAME !== "frozex_call_intelligence_test"
)
  throw Error("Development must use isolated test database");
if (
  new Set([env.SESSION_SECRET, env.CRM_WEBHOOK_SECRET, env.DATA_ENCRYPTION_KEY])
    .size !== 3
)
  throw Error("Secrets must be distinct");
if (
  env.RETELL_SYNC_ENABLED &&
  (!env.RETELL_API_KEY || env.NODE_ENV !== "production")
)
  throw Error("Live sync only available in configured production");
new Intl.DateTimeFormat("en", { timeZone: env.APP_TIMEZONE });
export { env };

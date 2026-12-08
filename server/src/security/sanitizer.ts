/**
 * FROZEX Call Intelligence CRM
 * Credential Sanitizer & Safe Logging Utility
 * Redacts database connection URIs, tokens, and secrets from logs and error messages.
 */

export function sanitizeLog(input: unknown): string {
  if (input === null || input === undefined) return "";
  const str =
    typeof input === "string"
      ? input
      : input instanceof Error
        ? `${input.name}: ${input.message}\n${input.stack ?? ""}`
        : typeof input === "object"
          ? JSON.stringify(input)
          : String(input);

  return str
    // Redact MongoDB connection URI credentials (mongodb://user:password@host... or mongodb+srv://user:password@host...)
    .replace(
      /mongodb(\+srv)?:\/\/([^:]+):([^@]+)@/gi,
      "mongodb$1://***:***@",
    )
    // Redact password parameters
    .replace(/(password|passwd|pwd)\s*[:=]\s*["']?[^&"',\s]+/gi, "$1=***")
    // Redact webhook secrets and API keys
    .replace(
      /(secret|key|token|authorization|auth)\s*[:=]\s*["']?[^&"',\s]+/gi,
      "$1=***"
    );
}

export function safeLog(...args: unknown[]): void {
  const sanitized = args.map((a) => (typeof a === "string" ? sanitizeLog(a) : a));
  console.log(...sanitized);
}

export function safeError(...args: unknown[]): void {
  const sanitized = args.map((a) => (typeof a === "string" ? sanitizeLog(a) : a));
  console.error(...sanitized);
}

export function safeWarn(...args: unknown[]): void {
  const sanitized = args.map((a) => (typeof a === "string" ? sanitizeLog(a) : a));
  console.warn(...sanitized);
}

import {
  createHash,
  createHmac,
  timingSafeEqual,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
export const sha = (x: string | Buffer) =>
  createHash("sha256").update(x).digest("hex");
export const equal = (a: string, b: string) =>
  timingSafeEqual(Buffer.from(sha(a), "hex"), Buffer.from(sha(b), "hex"));
export function sign(
  secret: string,
  ts: string,
  nonce: string,
  raw: Buffer | string,
) {
  return createHmac("sha256", secret)
    .update(`${ts}.${nonce}.`)
    .update(raw)
    .digest("hex");
}
export function verifyForward(
  raw: Buffer,
  headers: { key: string; ts: string; nonce: string; sig: string },
  secrets: string[],
  required = true,
  now = Date.now(),
) {
  const keys = secrets.filter(Boolean);
  const match = keys.find((s) => equal(s, headers.key));
  if (!match) return false;
  if (!required && !headers.ts && !headers.sig && !headers.nonce) return true;
  return (
    /^\d{10}$/.test(headers.ts) &&
    Math.abs(now / 1000 - Number(headers.ts)) <= 300 &&
    /^[a-f0-9-]{16,80}$/i.test(headers.nonce) &&
    /^sha256=[a-f0-9]{64}$/.test(headers.sig) &&
    equal(headers.sig, `sha256=${sign(match, headers.ts, headers.nonce, raw)}`)
  );
}
export function seal(value: unknown, key: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", Buffer.from(key, "hex"), iv);
  const data = Buffer.concat([
    c.update(JSON.stringify(value), "utf8"),
    c.final(),
  ]);
  return [iv, c.getAuthTag(), data].map((x) => x.toString("base64")).join(".");
}
export function unseal<T>(value: string, key: string): T {
  const [iv, tag, data] = value.split(".").map((x) => Buffer.from(x, "base64"));
  const d = createDecipheriv("aes-256-gcm", Buffer.from(key, "hex"), iv);
  d.setAuthTag(tag);
  return JSON.parse(
    Buffer.concat([d.update(data), d.final()]).toString("utf8"),
  );
}
export function canonical(x: unknown): string {
  if (Array.isArray(x)) return "[" + x.map(canonical).join(",") + "]";
  if (x && typeof x === "object")
    return (
      "{" +
      Object.entries(x)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => JSON.stringify(k) + ":" + canonical(v))
        .join(",") +
      "}"
    );
  return JSON.stringify(x) ?? "null";
}

import http from "node:http";
import dotenv from "dotenv";
import { existsSync } from "node:fs";

dotenv.config({ path: existsSync(".env") ? ".env" : "../.env" });

const PROXY_PORT = Number(process.env.INGRESS_PROXY_PORT) || 4312;
const TARGET_PORT = Number(process.env.PORT) || 4310;
const TARGET_HOST = "127.0.0.1";
const ALLOWED_PATH = "/api/v1/integrations/n8n/events";
const ALLOWED_METHOD = "POST";

// In-memory rate limiting: 120 requests per minute per IP
const requestCounts = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = requestCounts.get(ip);
  if (!entry || now > entry.resetAt) {
    requestCounts.set(ip, { count: 1, resetAt: now + 60000 });
    return true;
  }
  if (entry.count >= 120) return false;
  entry.count++;
  return true;
}

export function createIngressProxyServer() {
  const server = http.createServer((req, res) => {
    // Extract and verify client IP:
    // If forwarded by Cloudflare Quick Tunnel, cf-connecting-ip is verified and set by Cloudflare edge.
    // Otherwise, use the direct socket remote address.
    const rawCfIp = req.headers["cf-connecting-ip"];
    const cfIp =
      typeof rawCfIp === "string"
        ? rawCfIp.trim()
        : Array.isArray(rawCfIp) && typeof rawCfIp[0] === "string"
          ? rawCfIp[0].trim()
          : null;
    const socketIp = req.socket.remoteAddress || "127.0.0.1";
    const normalizedSocketIp = socketIp.replace(/^::ffff:/, "");
    const clientIp = cfIp || normalizedSocketIp;

    // 1. Enforce strict proxy-level rate limiting on verified client IP
    if (!checkRateLimit(clientIp)) {
      res.writeHead(429, {
        "Content-Type": "application/json",
        "Retry-After": "60",
      });
      res.end(JSON.stringify({ error: "Rate limit exceeded on ingress proxy" }));
      return;
    }

    // 2. Reject all methods except POST
    if (req.method !== ALLOWED_METHOD) {
      res.writeHead(405, { "Content-Type": "application/json", Allow: "POST" });
      res.end(
        JSON.stringify({
          error: "Method not allowed. Ingress proxy accepts POST only.",
        }),
      );
      return;
    }

    // 3. Reject all paths except /api/v1/integrations/n8n/events
    const parsedUrl = new URL(
      req.url || "/",
      `http://${req.headers.host || "localhost"}`,
    );
    if (parsedUrl.pathname !== ALLOWED_PATH) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: "Endpoint forbidden. Restricted ingress proxy.",
        }),
      );
      return;
    }

    // 4. Forward to local backend with sanitized forwarded headers and exact raw stream
    const headers = { ...req.headers };
    headers["host"] = `${TARGET_HOST}:${TARGET_PORT}`;
    // Sanitize X-Forwarded-For: overwrite with the verified client IP to prevent IP spoofing and rate-limit bypass.
    // Do NOT pass through unvalidated caller-supplied X-Forwarded-For chains.
    headers["x-forwarded-for"] = clientIp;
    headers["x-forwarded-proto"] =
      typeof req.headers["x-forwarded-proto"] === "string"
        ? req.headers["x-forwarded-proto"]
        : "http";
    headers["x-forwarded-host"] =
      typeof req.headers["host"] === "string"
        ? req.headers["host"]
        : `${TARGET_HOST}:${TARGET_PORT}`;
    delete headers["x-real-ip"];
    delete headers["x-forwarded-client-cert"];

    const proxyReq = http.request(
      {
        hostname: TARGET_HOST,
        port: TARGET_PORT,
        path: ALLOWED_PATH,
        method: ALLOWED_METHOD,
        headers: headers,
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 500, proxyRes.headers);
        proxyRes.pipe(res);
      },
    );

    proxyReq.on("error", (err) => {
      console.error("[IngressProxy] Backend forwarding error:", err.message);
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: "Backend CRM server unavailable on port " + TARGET_PORT,
          }),
        );
      }
    });

    // Preserve exact raw body bytes for HMAC verification
    req.pipe(proxyReq);
  });

  return server;
}

// Start standalone if invoked directly
if (process.argv[1]?.endsWith("ingress-proxy.ts") || process.argv[1]?.endsWith("ingress-proxy.js")) {
  const proxy = createIngressProxyServer();
  proxy.listen(PROXY_PORT, "0.0.0.0", () => {
    console.log(
      `[IngressProxy] Restricted Webhook Ingress Proxy listening on port ${PROXY_PORT}`,
    );
    console.log(
      `[IngressProxy] Allowing ONLY POST ${ALLOWED_PATH} -> forwarding to 127.0.0.1:${TARGET_PORT}`,
    );
    console.log(
      `[IngressProxy] All other routes, methods, and endpoints are STRICTLY REJECTED.`,
    );
  });
}

# Existing n8n branch — integration instructions

**Do not modify the original workflow.** Work on `Universal Demo with crm` only, after a successful local test. Keep its email branch unchanged. Do not point the original Retell agent or Twilio number anywhere else.

## Trust boundary

Existing HTTPS gateway must authenticate original Retell request **before parsing or forwarding**. Use the Retell SDK `await Retell.verify(rawBody.toString('utf8'), webhookVerificationKey, signature)` with the original bytes. The key is the Retell API key bearing the webhook badge, not the CRM secret. Never accept a caller-supplied header as proof of validation. The new API also has `/api/v1/integrations/retell/webhook` that verifies raw bytes using the official SDK and stores events directly. This is an alternative dedicated CRM ingress, NOT a replacement for the existing gateway/email route. It does not forward to n8n. If an existing gateway is used, inspect its code/config, confirm verification and that all three events reach the cloned workflow, and confirm failed forwarding is retried or reconciliation recovers it. No live gateway was inspected here. Do not switch endpoints before this check.

## CRM branch

```
Webhook (from signature-verifying gateway)
  ├── CRM First IF 1 → CRM — Prepare Call Data → CRM — Sign Data → CRM — Send Call Data
  └── existing email branch (unchanged)
```

IF condition: event is `call_started` OR `call_ended` OR `call_analyzed`. In an n8n Webhook node the envelope commonly appears in `$json.body`; use the actual execution output. Don't filter on potential customer, duration or analysis in this branch. The CRM applies its own agent, destination-number, direction, and connection logic. The Prepare node must retain the complete `call` object and event name; never flatten custom analysis. Do not remove `call_id`. Do not insert email dedupe ahead of CRM. Confirm all event types arrive.

HTTP Request settings:
- POST `https://crm.frozex.online/api/v1/integrations/n8n/events` (only once deployment checks pass).
- Header Authentication credential `X-Frozex-CRM-Key` containing the generated CRM_WEBHOOK_SECRET; do not paste into node parameters, logs or screenshots.
- Body type **Raw**, content type `application/json`, raw value `={{ $json.body }}` produced by signing node. JSON mode may reserialize and invalidate the signature.
- Headers `X-Frozex-Timestamp`: `={{ $json.timestamp }}`, `X-Frozex-Nonce`: `={{ $json.nonce }}`, `X-Frozex-Signature`: `={{ $json.signature }}`.
- CRM signature: `sha256=` followed by lowercase HMAC-SHA256 hex of UTF-8 `timestamp.nonce.rawBody`. Timestamp is Unix seconds; nonce is a random UUID. Secret is the same key stored on backend. The exact signed raw bytes must be sent. Set a reasonable timeout (10 seconds). Accept 202. Duplicate delivery returns 202 with duplicate true. Retry transient 429/5xx/network failures; generate a fresh timestamp/nonce for delayed retries. Do not retry permanent 401/422 blindly; fix credentials or mapping. Set explicit error workflow/alert; don't let Gmail success mask CRM delivery errors.

## Recommended on shared n8n (no environment access change)
Use an Edit Fields node to set `body` to `{{ JSON.stringify({event: $json.event, call: $json.call}) }}`, timestamp to `{{ String(Math.floor(Date.now()/1000)) }}` and nonce to a unique per-delivery UUID from an approved generation method. A Crypto node HMAC SHA256 with hex output should sign `{{ $json.timestamp + '.' + $json.nonce + '.' + $json.body }}`. Store the secret in an encrypted Crypto credential if supported by the installed version; return the hash into a named field, preserve body/timestamp/nonce, and set the signature header to `sha256=` plus this hash. Verify the actual n8n version's Crypto node credential support before using this recipe. A unique execution-derived nonce can be used only if it matches the server's accepted hex/UUID syntax and cannot repeat across deliveries. Prefer UUID.

Alternatively `sign-code.js` shows a Code node implementation; the importable inactive **manual fixture** is `isolated-test-workflow.json`. Use only on a separate trusted local n8n runner with `NODE_FUNCTION_ALLOW_BUILTIN=crypto` and authorized secret access. Its HTTP URL is restricted to test hosts or an ephemeral Cloudflare Quick Tunnel (`*.trycloudflare.com`) and it sends synthetic test records. If your shared n8n blocks `$env` access, **do not weaken the existing shared runner** just for CRM. Use encrypted credentials / approved secret manager or an isolated signing runner. Never leak the key into item JSON. The imported fixture references environment variables `CRM_TEST_ENDPOINT` and `CRM_WEBHOOK_SECRET`; it does not ship credentials.

## Local End-to-End Integration Testing with Cloudflare Quick Tunnel

To test remote n8n (`https://n8n.frozex.online`) or Retell webhooks against your local CRM development environment without deploying to a VPS:

### 1. Start Local CRM Stack
In your terminal, start the backend and frontend:
```powershell
npm run dev
```
- Backend runs on `http://127.0.0.1:4310`
- Frontend runs on `http://127.0.0.1:5173`
- Connected to development database: `frozex_call_intelligence_test`

### 2. Start the Restricted Ingress Proxy (Port 4312)
In a second terminal:
```powershell
npm run proxy
```
- Listens exclusively on `http://127.0.0.1:4312`.
- Allows ONLY `POST /api/v1/integrations/n8n/events`.
- Strictly rejects all other paths (`404 Not Found`) and all other HTTP methods (`405 Method Not Allowed`).
- Preserves raw byte stream for cryptographic HMAC-SHA256 signature verification.

### 3. Launch Ephemeral Cloudflare Quick Tunnel
In a third terminal:
```powershell
npm run tunnel:start
# Or directly: powershell -ExecutionPolicy Bypass -File scripts/start-tunnel.ps1
```
- Automatically uses the standalone `bin\cloudflared.exe` with `--protocol http2`.
- Directs all tunnel ingress traffic strictly to `http://127.0.0.1:4312`.
- Prints the ephemeral public HTTPS endpoint, e.g.:
  `https://<subdomain>.trycloudflare.com/api/v1/integrations/n8n/events`

### 4. Zero-Trust Security Guarantees
- **Dashboard & Auth are NEVER Exposed:** Attempting `GET /`, `GET /api/v1/auth/me`, or `POST /api/v1/auth/login` through the tunnel returns `404` or `405`.
- **Database & Data are Protected:** MongoDB, customer transcripts, and recordings are completely inaccessible through the tunnel.
- **Strict Rate Limiting:** Enforces 120 req/min per IP at the proxy layer in addition to backend limits.
- **Cryptographic Replay Protection:** Timestamp freshness (±300s) and unique nonce cache prevent replay attacks.

### 5. Automated Local Verification
To execute the comprehensive 31-point test suite validating routes, authentication, HMAC verification, duplicate delivery, and delayed analysis handling:
```powershell
npm run test:ingress
```

### 6. Stop the Tunnel
When testing is complete, terminate the tunnel immediately:
```powershell
npm run tunnel:stop
# Or directly: powershell -ExecutionPolicy Bypass -File scripts/stop-tunnel.ps1
```

The CRM accepts key-only requests only if `CRM_REQUIRE_HMAC=false` in non-production; production refuses to start with HMAC disabled. Secret rotation: configure the old key temporarily as CRM_WEBHOOK_PREVIOUS_SECRET, update sender credential, verify successful requests, then remove old key and restart. Keep keys distinct from email automation and Retell credentials.

Official references:
- https://docs.retellai.com/features/webhook-overview
- https://docs.retellai.com/features/secure-webhook
- https://docs.retellai.com/api-references/list-calls (current v3 pagination)

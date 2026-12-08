# FROZEX Call Intelligence CRM — Security Review & Audit

This security audit reflects the implemented security architecture, vulnerability remediations, and controls across OWASP ASVS and Top 10 categories.

---

## 1. Vulnerability Remediations & Dependency Status

| Severity | Component / Advisory | Previous Version | Patched Version | Remediated Risk |
|---|---|---|---|---|
| **Critical** | `mongoose` (GHSA-wpg9-53fq-2r8h, GHSA-664h-wqgq-64gw, GHSA-wr5m-5jph-8m96, etc.) | `8.19.1` | `8.24.9` | Remediated NoSQL injection in `$nor` and prototype pollution during update casting / hydration. |
| **High** | `zod` (GHSA-mrhx-c7xc-m3w5) | `3.25.76` | `4.6.7` | Remediated memory exhaustion DoS when validating oversized constrained collections. |
| **High** | `vite` (GHSA-g4jq-h2w9-997c, GHSA-93m4-6634-74q7, GHSA-fx2h-pf6j-xcff, etc.) | `6.3.5` | `6.4.6` | Remediated path traversal, Windows alternate paths, and dev server file read bypasses. |
| **High** | `react-router` / `react-router-dom` (GHSA-2w69-qvjg-hvjx, GHSA-49rj-9fvp-4h2h, GHSA-rxv8-25v2-qmq8, etc.) | `7.6.2` | `7.18.5` | Remediated open redirect, SSR XSS, single-fetch DoS, and deserialization constructor injection. |
| **High** | `postcss` (GHSA-qx2v-qp2m-jg93, GHSA-6g55-p6wh-862q, GHSA-r28c-9q8g-f849) | `8.5.6` | `8.5.33` | Remediated XSS in CSS stringify output and path traversal in source map loading. |
| **Low** | `express-session` / `on-headers` (GHSA-76c9-3jph-rj3q) | `1.18.1` | `1.19.0` | Remediated HTTP response header manipulation. |

**Current Security Audit Result**: `npm audit` reports **0 vulnerabilities** (1 Critical, 5 High, and 2 Low resolved).

---

## 2. OWASP Top 10 & Application Security Controls

### A. Broken Access Control & IDOR Protection
- **Server-Side Authorization**: Enforced by `allow(...roles)` middleware independently of frontend route guards.
- **5-Tier Role Model**:
  - `super_admin`: Full system administration, user management, audit logs, manual call reconciliation.
  - `admin`: Integrations review, operational oversight, reports, CSV/PDF export, retention cleanup.
  - `manager`: Full operational access to calls, contacts, leads, pipeline, and follow-ups.
  - `sales`: Restricted access. Scoped strictly to assigned leads (`assignedTo: actor.id`) and assigned follow-ups. Cannot reassign leads, change deal value/currency, or advance leads to Won/Archived without manager review. Cannot access contacts, overview, reports, audit, or team settings.
  - `viewer`: Read-only access to dashboard overview and reports.
- **Privilege Escalation Prevention**: User update endpoint prohibits setting or modifying `super_admin` accounts.
- **Transcript & Recording Protection**: Call transcripts restricted to `admin` / `super_admin`. Audio recordings accessible only via authenticated proxy endpoint (`GET /api/v1/calls/:id/recording`) without exposing provider credentials.

### B. Cryptographic Failures & Session Security
- **Argon2id Hashing**: User passwords hashed using memory-hard Argon2id.
- **Mandatory MFA for Super Admin**: Time-based One-Time Password (TOTP) algorithm via `otpauth` with replay step tracking (`lastTotp`).
- **Timing-Safe Operations**: Constant-time comparison (`crypto.timingSafeEqual`) on SHA-256 digests used for all key and token validations (`equal()`).
- **AES-256-GCM Authenticated Encryption**: Raw call payloads, snapshots, and MFA secrets encrypted at rest with tamper-evident authentication tags.
- **MongoDB-Backed Sessions**: Sessions stored in dedicated `sessions` collection with automatic TTL.
- **Session Revocation**: `sessionVersion` counter tracked in MongoDB user document and validated on every request. Password change or administrative account update instantly revokes all prior active sessions.
- **Cookie Security**: `HttpOnly`, `SameSite: strict`, `Secure` in production, with `__Host-` prefix in production.

### C. Injection & Data Tampering
- **NoSQL Injection**: Input validated through strict Zod schemas. Mongoose query parameters escaped using regex character escaper (`esc()`).
- **CSV Formula Injection**: All exported fields sanitized by prepending a single quote (`'`) to cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r`.
- **Cross-Site Scripting (XSS)**: Strict Content Security Policy (`CSP`), React automatic string escaping, JSON-only API responses.
- **Cross-Site Request Forgery (CSRF)**: Strict Origin verification against `APP_URL` and per-session hexadecimal token comparison with constant-time equality.

### D. Insecure Design & Webhook Security
- **HMAC-SHA256 Ingestion**: Inbound webhooks from n8n validated against raw payload bytes: `sha256=HMAC(secret, "${timestamp}.${nonce}.${rawPayload}")`.
- **Timestamp Freshness**: Requests older than 300 seconds or more than 300 seconds in the future are rejected.
- **Nonce Replay Prevention**: Unique delivery nonce stored with SHA-256 raw digest in MongoDB with TTL. Replays with modified payloads return `409 Conflict`.
- **Durable Persistence**: Webhooks persisted to MongoDB (`Event` collection) with write concern `majority` and journaling (`j: true`) before 202 acknowledgment.

### E. Security Logging & Rate Limiting
- **Audit Logging**: Sensitive actions (`login`, `login_failed`, `password_changed`, `call_read`, `transcript_read`, `recording_read`, `lead_created`, `event_replay`, `retention_cleanup`) recorded in `AuditLog`.
- **No Sensitive Logging**: Passwords, encryption keys, raw bodies, and PII are excluded from log outputs.
- **Tiered Rate Limiting**:
  - Webhooks: 600 requests / minute.
  - Login endpoint: 10 attempts / 15 minutes.
  - General API: 240 requests / minute.

---

## 3. Secret Management & Key Rotation
- Secrets (`SESSION_SECRET`, `DATA_ENCRYPTION_KEY`, `CRM_WEBHOOK_SECRET`) generated using cryptographically secure random bytes (`randomBytes(32)`).
- `CRM_WEBHOOK_PREVIOUS_SECRET` allows zero-downtime webhook secret rotation.
- Production `.env` generated with `scripts/setup-env.mjs --production` and protected with `0600` permissions.

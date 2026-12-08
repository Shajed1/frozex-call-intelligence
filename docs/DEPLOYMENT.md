# FROZEX Call Intelligence CRM — Deployment & Production Operations

Target VPS Profile: Contabo Ubuntu 22.04 / 24.04 LTS (4 vCPU, 8 GB RAM, NVMe SSD).

Strict Infrastructure Rule: **Do NOT modify external production infrastructure, existing FROZEX websites, Twilio routing, existing n8n workflows, Gmail automation, or existing databases.**

---

## 1. VPS Sizing & Resource Allocations

For a 4 vCPU, 8 GB RAM host:
- `crm-mongo`: Memory limit **1100 MB**, wiredTiger cache ~512 MB.
- `crm-api`: Memory limit **700 MB**, max 12 database connection pool.
- `crm-web`: Memory limit **128 MB**, Nginx unprivileged Alpine container.
- Total memory footprint: **~2.0 GB**, leaving ample headroom (~6 GB) for OS and existing system tasks without memory starvation.

---

## 2. Pre-Deployment Verification Checklist

Before deploying, ensure:
1. `npm test` passes 100% of tests (all 27 tests).
2. `npm audit` reports 0 vulnerabilities.
3. `npm run build` compiles both `@frozex/client` and `@frozex/server` cleanly with chunks < 500 kB.
4. Loopback ports `4310` (API) and `4311` (Web) are free (`ss -ltnp | grep -E '4310|4311'`).

---

## 3. Production Deployment Procedure

1. **Deploy Repository Files**:
   Clone or copy the application directory to the host (e.g. `/opt/frozex-call-intelligence`).
   *Never copy a development `.env` or local test database volume.*

2. **Generate Production Secrets**:
   ```bash
   cd /opt/frozex-call-intelligence
   node scripts/setup-env.mjs --production
   chmod 600 .env
   ```
   Edit `.env` and fill in verified production values:
   - `APP_URL=https://crm.frozex.online`
   - `RETELL_API_KEY`: Retell AI secret key.
   - `RETELL_WEBHOOK_VERIFICATION_KEY`: Retell AI webhook verification key.
   - `RETELL_ALLOWED_AGENT_IDS`: Approved Retell Agent ID (e.g. `agent_xyz`).
   - `RETELL_ALLOWED_PHONE_NUMBERS`: E.164 phone numbers (e.g. `+12045550199`).
   - `CRM_REQUIRE_HMAC=true`
   - `TRUST_PROXY=true`
   - `CRM_DB_NAME=frozex_call_intelligence`

3. **Build & Launch Containers**:
   ```bash
   docker compose -p frozex-crm-prod --profile production up -d --build
   ```

4. **Initialize Super Admin**:
   ```bash
   read -rp 'Admin email: ' BOOTSTRAP_EMAIL
   read -rsp 'New admin password (16+ chars): ' BOOTSTRAP_PASSWORD; echo
   export BOOTSTRAP_EMAIL BOOTSTRAP_PASSWORD

   docker compose -p frozex-crm-prod --profile production exec \
     -e BOOTSTRAP_EMAIL -e BOOTSTRAP_PASSWORD \
     crm-api npm run admin -w server

   unset BOOTSTRAP_EMAIL BOOTSTRAP_PASSWORD
   ```
   *Record the displayed TOTP URI into your authenticator app for 2-factor login.*

5. **Host Nginx Virtual Host Configuration**:
   Use `infrastructure/nginx/host.conf` as the basis for a new vhost `/etc/nginx/sites-available/crm.frozex.online`:
   ```nginx
   server {
       listen 80;
       server_name crm.frozex.online;
       return 301 https://$host$request_uri;
   }
   server {
       listen 443 ssl http2;
       server_name crm.frozex.online;

       ssl_certificate /etc/letsencrypt/live/crm.frozex.online/fullchain.pem;
       ssl_certificate_key /etc/letsencrypt/live/crm.frozex.online/privkey.pem;

       ssl_protocols TLSv1.2 TLSv1.3;
       ssl_ciphers HIGH:!aNULL:!MD5;
       add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

       client_max_body_size 2m;

       location / {
           proxy_pass http://127.0.0.1:4311;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Forwarded-Proto https;
           proxy_set_header X-Forwarded-For $remote_addr;
           proxy_buffering off;
           proxy_cache off;
           proxy_read_timeout 86400s;
       }
   }
   ```
   Validate and reload:
   ```bash
   nginx -t && systemctl reload nginx
   ```

6. **Verify Health Endpoints**:
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" https://crm.frozex.online/health/live
   # Expect: 200
   curl -s -o /dev/null -w "%{http_code}\n" https://crm.frozex.online/health/ready
   # Expect: 200
   ```

---

## 4. Backup & Disaster Recovery Procedures

### Automated Encrypted Backup Script
Create `/usr/local/bin/backup-crm.sh` (mode 0700):
```bash
#!/usr/bin/env bash
set -euo pipefail
BACKUP_DIR="/var/backups/frozex-crm"
mkdir -p -m 0700 "${BACKUP_DIR}"

TIMESTAMP=$(date +%Y%m%d_%H%M%S)
ARCHIVE="${BACKUP_DIR}/crm_${TIMESTAMP}.archive.gz"

cd /opt/frozex-call-intelligence
docker compose -p frozex-crm-prod exec -T crm-mongo sh -c \
  'mongodump --username crm_app --password "$CRM_DB_PASSWORD" --authenticationDatabase "$CRM_DB_NAME" --db "$CRM_DB_NAME" --archive --gzip' > "${ARCHIVE}"

chmod 600 "${ARCHIVE}"
# Retain last 30 daily backups
find "${BACKUP_DIR}" -type f -name "crm_*.archive.gz" -mtime +30 -delete
```

### Safe Restore Procedure (Isolated Verification)
**Never run `--drop` directly on production without an offline verification step.**
```bash
# To test restore in an isolated staging/test database:
docker compose -p frozex-crm-prod exec -T crm-mongo sh -c \
  'mongorestore --username crm_app --password "$CRM_DB_PASSWORD" --authenticationDatabase "$CRM_DB_NAME" --nsFrom="frozex_call_intelligence.*" --nsTo="frozex_call_intelligence_restore.*" --archive --gzip' < /var/backups/frozex-crm/crm_TIMESTAMP.archive.gz
```

---

## 5. Rollback Procedure

In the event of an operational issue:
1. Disable or revert the CRM branch in the duplicated n8n workflow `Universal Demo with crm` (leaving the Gmail/email branch untouched).
2. Stop the production containers:
   ```bash
   docker compose -p frozex-crm-prod stop
   ```
3. Revert to the prior Docker image tag or git revision:
   ```bash
   git checkout <prior-tag>
   docker compose -p frozex-crm-prod up -d --build
   ```
4. Verify health endpoints `/health/live` and `/health/ready`.

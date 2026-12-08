# FROZEX Call Intelligence CRM 🚀

A production-ready, independent MERN stack application for call intelligence, AI receptionist analytics, lead qualification, and customer relationship management. **This project heavily integrates n8n for workflow automation and webhook processing.**

---

## 📖 Overview

FROZEX is designed with a security-first approach (OWASP ASVS hardened) and strict analytics integrity. It features an event-driven architecture where n8n acts as the central orchestrator for webhooks, CRM automation, and call lifecycle events.

### 🌟 Key Features
- **n8n Automation:** Seamless webhook ingestion and automated CRM workflows via n8n.
- **AI Analytics:** Accurate tracking of inbound calls from approved agents.
- **Security Hardened:** Argon2id password hashing, AES-256-GCM encryption, strict CSRF/CSP, and MFA (TOTP).
- **Data Integrity:** Demo/test calls are automatically classified as `Unqualified` and never pollute genuine lead data.
- **Modern UI:** Vite + React frontend with route-based code splitting and SSE (Server-Sent Events) for real-time updates.

---

## 🔗 n8n Workflow Integration

n8n is a core part of this architecture. It handles incoming webhooks from telephony providers, processes them, and routes data to the FROZEX backend.

### How to setup n8n:
1. **Start your n8n instance** (Self-hosted via Docker or n8n Cloud).
2. **Import Workflows:** 
   - Navigate to the `integrations/n8n/` folder in this repository.
   - Import the provided `.json` workflow files into your n8n dashboard.
3. **Configure Credentials:** 
   - Update the Webhook URLs in your n8n nodes to point to your FROZEX backend (`http://localhost:5000/api/webhooks/...`).
   - Set up necessary API keys using n8n's Credential Manager.
4. **Activate:** Turn on the workflows in n8n to start receiving telephony events.

---

## 🛠️ Local Development Quickstart (Windows / Linux)

### Prerequisites
- **Node.js** 22 LTS or newer
- **npm** 10+
- **Docker Desktop** (for MongoDB container)
- **n8n** (Running locally or via cloud)

### Step-by-Step Setup

1. **Environment Initialization**:
   ```bash
   node scripts/setup-env.mjs
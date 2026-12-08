/**
 * FROZEX Call Intelligence CRM
 * End-to-End Local Webhook Ingress Proxy & Lifecycle Integration Test
 */

import { readFileSync } from "node:fs";
import { createHmac, randomUUID, createDecipheriv } from "node:crypto";
import mongoose from "mongoose";

// 1. Read environment variables from .env
const env = Object.fromEntries(
  readFileSync(".env", "utf8")
    .split(/\r?\n/)
    .filter((x) => x && !x.startsWith("#"))
    .map((x) => {
      const idx = x.indexOf("=");
      return [x.slice(0, idx).trim(), x.slice(idx + 1).trim()];
    }),
);

const BACKEND_PORT = Number(env.PORT) || 4310;
const PROXY_PORT = Number(env.INGRESS_PROXY_PORT) || 4312;
const CRM_WEBHOOK_SECRET = env.CRM_WEBHOOK_SECRET;
const DATA_ENCRYPTION_KEY = env.DATA_ENCRYPTION_KEY;
const CRM_DB_NAME = env.CRM_DB_NAME || "frozex_call_intelligence_test";
const MONGODB_URI = env.MONGODB_URI;

if (!CRM_WEBHOOK_SECRET) {
  console.error("❌ CRM_WEBHOOK_SECRET is not set in .env");
  process.exit(1);
}

const PROXY_BASE = `http://127.0.0.1:${PROXY_PORT}`;
const BACKEND_BASE = `http://127.0.0.1:${BACKEND_PORT}`;
const INGRESS_PATH = "/api/v1/integrations/n8n/events";

// Color helpers
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;
const yellow = (s) => `\x1b[33m${s}\x1b[0m`;
const cyan = (s) => `\x1b[36m${s}\x1b[0m`;
const bold = (s) => `\x1b[1m${s}\x1b[0m`;

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  ${green("✔")} ${message}`);
    passed++;
  } else {
    console.error(`  ${red("✖")} ${message}`);
    failed++;
  }
}

function unseal(sealedValue, keyHex) {
  const [ivB64, tagB64, dataB64] = sealedValue.split(".");
  const d = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(keyHex, "hex"),
    Buffer.from(ivB64, "base64"),
  );
  d.setAuthTag(Buffer.from(tagB64, "base64"));
  return JSON.parse(
    Buffer.concat([d.update(Buffer.from(dataB64, "base64")), d.final()]).toString("utf8"),
  );
}

function signPayload(secret, bodyStr, customTs, customNonce) {
  const ts = customTs ?? String(Math.floor(Date.now() / 1000));
  const nonce = customNonce ?? randomUUID();
  const sig = createHmac("sha256", secret)
    .update(`${ts}.${nonce}.${bodyStr}`)
    .digest("hex");
  return {
    headers: {
      "Content-Type": "application/json",
      "X-Frozex-CRM-Key": secret,
      "X-Frozex-Timestamp": ts,
      "X-Frozex-Nonce": nonce,
      "X-Frozex-Signature": `sha256=${sig}`,
    },
    ts,
    nonce,
    sig,
  };
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function run() {
  console.log(bold("\n========================================================"));
  console.log(bold(" FROZEX CRM — Restricted Ingress & Lifecycle E2E Test"));
  console.log(bold("========================================================\n"));
  console.log(`Target Proxy:    ${cyan(PROXY_BASE)}`);
  console.log(`Target Backend:  ${cyan(BACKEND_BASE)}`);
  console.log(`Test Database:   ${cyan(CRM_DB_NAME)}\n`);

  // Verify backend is reachable
  try {
    const live = await fetch(`${BACKEND_BASE}/health/live`);
    if (!live.ok) throw new Error(`Live check returned ${live.status}`);
  } catch (err) {
    console.error(
      red(`❌ CRM Backend is not running on port ${BACKEND_PORT}. Start it with 'npm run dev -w server'.`),
    );
    process.exit(1);
  }

  // Verify ingress proxy is reachable
  try {
    await fetch(`${PROXY_BASE}/`);
  } catch (err) {
    console.error(
      red(`❌ Ingress Proxy is not running on port ${PROXY_PORT}. Start it with 'npm run proxy'.`),
    );
    process.exit(1);
  }

  // Connect to MongoDB to verify persistence
  console.log(bold("Connecting to MongoDB for state verification..."));
  await mongoose.connect(MONGODB_URI, { dbName: CRM_DB_NAME, serverSelectionTimeoutMS: 5000 });
  const db = mongoose.connection.db;
  const callsCol = db.collection("calls");
  const eventsCol = db.collection("events");
  console.log(green("Connected to MongoDB successfully.\n"));

  // -------------------------------------------------------------
  // Test Suite 1: Ingress Proxy Port 4312 Strict Boundary Enforcement
  // -------------------------------------------------------------
  console.log(bold("[Suite 1] Ingress Proxy Strict Route & Method Restrictions"));

  // 1. GET / on proxy -> 405 Method Not Allowed
  const r1 = await fetch(`${PROXY_BASE}/`);
  assert(r1.status === 405, `GET / strictly rejected (405 Method Not Allowed)`);

  // 2. GET /api/v1/auth/me on proxy -> rejected (404/405, CRM dashboard/auth inaccessible)
  const r2 = await fetch(`${PROXY_BASE}/api/v1/auth/me`);
  assert([404, 405].includes(r2.status), `GET /api/v1/auth/me blocked (got ${r2.status})`);

  // 3. POST /api/v1/auth/login on proxy -> 404 Not Found (Login endpoint blocked)
  const r3 = await fetch(`${PROXY_BASE}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "test@example.com", password: "xyz" }),
  });
  assert(r3.status === 404, `POST /api/v1/auth/login blocked (404 Not Found)`);

  // 4. GET /api/v1/calls on proxy -> rejected (Calls data inaccessible)
  const r4 = await fetch(`${PROXY_BASE}/api/v1/calls`);
  assert([404, 405].includes(r4.status), `GET /api/v1/calls blocked (got ${r4.status})`);

  // 5. GET /api/v1/calls/test_id/recording on proxy -> rejected (Recordings inaccessible)
  const r5 = await fetch(`${PROXY_BASE}/api/v1/calls/test_id/recording`);
  assert([404, 405].includes(r5.status), `GET /api/v1/calls/:id/recording blocked (got ${r5.status})`);

  // 6. DELETE /api/v1/integrations/n8n/events on proxy -> 405 Method Not Allowed
  const r6 = await fetch(`${PROXY_BASE}${INGRESS_PATH}`, { method: "DELETE" });
  assert(r6.status === 405, `DELETE on ingress endpoint rejected (405 Method Not Allowed)`);

  // -------------------------------------------------------------
  // Test Suite 2: Authentication & HMAC-SHA256 Security Verification
  // -------------------------------------------------------------
  console.log(bold("\n[Suite 2] Authentication, HMAC Signature & Nonce Verification"));

  const sampleBody = JSON.stringify({
    event: "call_started",
    call: {
      call_id: "sec_test_" + Date.now(),
      agent_id: "agent_fixture",
      call_type: "phone_call",
      direction: "inbound",
      to_number: "+15550101234",
      from_number: "+15550109999",
      call_status: "ongoing",
      start_timestamp: Date.now(),
    },
  });

  // 1. Missing authentication headers -> 401
  const rAuth1 = await fetch(`${PROXY_BASE}${INGRESS_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: sampleBody,
  });
  assert(rAuth1.status === 401, `Missing headers rejected with 401 Unauthorized (got ${rAuth1.status})`);

  // 2. Wrong API key -> 401
  const wrongKeySigned = signPayload("wrong_secret_key_0000000000000000000000000000000", sampleBody);
  const rAuth2 = await fetch(`${PROXY_BASE}${INGRESS_PATH}`, {
    method: "POST",
    headers: wrongKeySigned.headers,
    body: sampleBody,
  });
  assert(rAuth2.status === 401, `Invalid API key rejected with 401 Unauthorized (got ${rAuth2.status})`);

  // 3. Invalid signature -> 401
  const validSigned = signPayload(CRM_WEBHOOK_SECRET, sampleBody);
  const tamperedHeaders = {
    ...validSigned.headers,
    "X-Frozex-Signature": "sha256=0000000000000000000000000000000000000000000000000000000000000000",
  };
  const rAuth3 = await fetch(`${PROXY_BASE}${INGRESS_PATH}`, {
    method: "POST",
    headers: tamperedHeaders,
    body: sampleBody,
  });
  assert(rAuth3.status === 401, `Tampered signature rejected with 401 Unauthorized (got ${rAuth3.status})`);

  // 4. Expired timestamp (> 300s old) -> 401
  const expiredTs = String(Math.floor(Date.now() / 1000) - 400);
  const expiredSigned = signPayload(CRM_WEBHOOK_SECRET, sampleBody, expiredTs);
  const rAuth4 = await fetch(`${PROXY_BASE}${INGRESS_PATH}`, {
    method: "POST",
    headers: expiredSigned.headers,
    body: sampleBody,
  });
  assert(rAuth4.status === 401, `Expired timestamp (> 300s) rejected with 401 Unauthorized (got ${rAuth4.status})`);

  // 5. Spoofed X-Forwarded-For injection sanitized through ingress proxy
  const spoofSigned = signPayload(CRM_WEBHOOK_SECRET, sampleBody);
  const spoofHeaders = {
    ...spoofSigned.headers,
    "X-Forwarded-For": "198.51.100.99, 203.0.113.88",
    "X-Real-IP": "198.51.100.99",
  };
  const rAuth5 = await fetch(`${PROXY_BASE}${INGRESS_PATH}`, {
    method: "POST",
    headers: spoofHeaders,
    body: sampleBody,
  });
  assert(rAuth5.status === 202, `Spoofed forwarded headers sanitized through ingress proxy (got 202 Accepted, no ERR_ERL)`);

  // 6. Direct connection to Express with X-Forwarded-For sanitized without ERR_ERL
  const directCheck = await fetch(`${BACKEND_BASE}/health/live`, {
    headers: { "X-Forwarded-For": "203.0.113.55" },
  });
  assert(directCheck.status === 200, `Direct request with X-Forwarded-For sanitized safely by Express (got 200, no ERR_ERL)`);

  // -------------------------------------------------------------
  // Test Suite 3: Complete Call Lifecycle & Duplicate Delivery
  // -------------------------------------------------------------
  console.log(bold("\n[Suite 3] Lifecycle Delivery & MongoDB Persistence"));

  const testCallId = "e2e_call_" + Date.now();
  const startTime = Date.now() - 60000;
  const endTime = Date.now() - 10000;

  // Step 3a: call_started
  const callStartedPayload = {
    event: "call_started",
    call: {
      call_id: testCallId,
      agent_id: "agent_fixture",
      call_type: "phone_call",
      direction: "inbound",
      to_number: "+15550101234",
      from_number: "+15550109999",
      call_status: "ongoing",
      start_timestamp: startTime,
    },
  };
  const startRaw = JSON.stringify(callStartedPayload);
  const startSign = signPayload(CRM_WEBHOOK_SECRET, startRaw);

  const rStart = await fetch(`${PROXY_BASE}${INGRESS_PATH}`, {
    method: "POST",
    headers: startSign.headers,
    body: startRaw,
  });
  const startResJson = await rStart.json();
  assert(rStart.status === 202 && startResJson.duplicate === false, `call_started accepted (202, duplicate=false)`);

  // Wait for worker to pump event into calls collection
  let callDoc = null;
  for (let i = 0; i < 20; i++) {
    await sleep(400);
    callDoc = await callsCol.findOne({ providerCallId: testCallId });
    if (callDoc) break;
  }
  assert(callDoc !== null, `call_started persisted to MongoDB 'calls' collection`);
  assert(callDoc?.status === "ongoing", `Call status is 'ongoing'`);
  assert(callDoc?.qualification === "Pending Analysis", `Initial qualification is 'Pending Analysis'`);

  // Step 3b: Duplicate delivery of call_started with identical nonce/ts
  const rDup = await fetch(`${PROXY_BASE}${INGRESS_PATH}`, {
    method: "POST",
    headers: startSign.headers,
    body: startRaw,
  });
  const dupResJson = await rDup.json();
  assert(rDup.status === 202 && dupResJson.duplicate === true, `Duplicate payload replay correctly identified (202, duplicate=true)`);

  // Step 3c: call_ended
  const callEndedPayload = {
    event: "call_ended",
    call: {
      call_id: testCallId,
      agent_id: "agent_fixture",
      call_type: "phone_call",
      direction: "inbound",
      to_number: "+15550101234",
      from_number: "+15550109999",
      call_status: "ended",
      start_timestamp: startTime,
      end_timestamp: endTime,
      duration_ms: 50000,
      disconnection_reason: "user_hangup",
    },
  };
  const endedRaw = JSON.stringify(callEndedPayload);
  const endedSign = signPayload(CRM_WEBHOOK_SECRET, endedRaw);
  const rEnd = await fetch(`${PROXY_BASE}${INGRESS_PATH}`, {
    method: "POST",
    headers: endedSign.headers,
    body: endedRaw,
  });
  assert(rEnd.status === 202, `call_ended accepted (202)`);

  // Verify call updated to ended
  for (let i = 0; i < 20; i++) {
    await sleep(400);
    callDoc = await callsCol.findOne({ providerCallId: testCallId });
    if (callDoc && callDoc.status === "ended") break;
  }
  assert(callDoc?.status === "ended", `Call status transitioned to 'ended' in MongoDB`);
  assert(callDoc?.durationMs === 50000, `Call duration recorded as 50000ms`);

  // Step 3d: call_analyzed (Potential Customer lead)
  const callAnalyzedPayload = {
    event: "call_analyzed",
    call: {
      call_id: testCallId,
      agent_id: "agent_fixture",
      call_type: "phone_call",
      direction: "inbound",
      to_number: "+15550101234",
      from_number: "+15550109999",
      call_status: "ended",
      start_timestamp: startTime,
      end_timestamp: endTime,
      duration_ms: 50000,
      disconnection_reason: "user_hangup",
      call_analysis: {
        call_summary: "Customer requested pricing and scheduling for warehouse epoxy coating.",
        user_sentiment: "Positive",
        custom_analysis_data: {
          is_potential_customer: true,
          is_demo_test: false,
          is_sales_call: false,
          customer_intent: "Commercial Flooring Inquiry",
          service_category: "Flooring",
        },
      },
    },
  };
  const analyzedRaw = JSON.stringify(callAnalyzedPayload);
  const analyzedSign = signPayload(CRM_WEBHOOK_SECRET, analyzedRaw);
  const rAnalyzed = await fetch(`${PROXY_BASE}${INGRESS_PATH}`, {
    method: "POST",
    headers: analyzedSign.headers,
    body: analyzedRaw,
  });
  assert(rAnalyzed.status === 202, `call_analyzed accepted (202)`);

  for (let i = 0; i < 20; i++) {
    await sleep(400);
    callDoc = await callsCol.findOne({ providerCallId: testCallId });
    if (callDoc && callDoc.analyzed) break;
  }
  assert(callDoc?.category === "Potential Customer", `Call category classified as 'Potential Customer'`);
  assert(callDoc?.qualification === "Qualified", `Call qualification classified as 'Qualified' (Qualified Lead)`);
  assert(callDoc?.sentiment === "Positive", `Sentiment recorded as 'Positive'`);

  // Verify encrypted snapshot contains summary
  const unsealedSnap = unseal(callDoc.snapshot, DATA_ENCRYPTION_KEY);
  assert(
    unsealedSnap.analysis.call_summary.includes("warehouse epoxy coating"),
    `Encrypted snapshot contains accurate call summary`,
  );

  // -------------------------------------------------------------
  // Test Suite 4: Delayed Analysis / Out-of-Order Lifecycle Delivery
  // -------------------------------------------------------------
  console.log(bold("\n[Suite 4] Out-of-Order & Delayed Analysis Handling"));

  const delayedCallId = "e2e_delayed_" + Date.now();
  const delayedAnalysisPayload = {
    event: "call_analyzed",
    call: {
      call_id: delayedCallId,
      agent_id: "agent_fixture",
      call_type: "phone_call",
      direction: "inbound",
      to_number: "+15550101234",
      from_number: "+15550107777",
      call_status: "ended",
      start_timestamp: Date.now() - 40000,
      end_timestamp: Date.now() - 10000,
      duration_ms: 30000,
      call_analysis: {
        call_summary: "Early delivered analysis for emergency repair request.",
        user_sentiment: "Positive",
        custom_analysis_data: {
          is_potential_customer: true,
          is_demo_test: false,
          is_sales_call: false,
          customer_intent: "Emergency Repair",
          service_category: "Flooring Repair",
        },
      },
    },
  };
  const dAnalyzedRaw = JSON.stringify(delayedAnalysisPayload);
  const dAnalyzedSign = signPayload(CRM_WEBHOOK_SECRET, dAnalyzedRaw);
  const rLate1 = await fetch(`${PROXY_BASE}${INGRESS_PATH}`, {
    method: "POST",
    headers: dAnalyzedSign.headers,
    body: dAnalyzedRaw,
  });
  assert(rLate1.status === 202, `Early call_analyzed accepted (202)`);

  // Now deliver late call_started for the same call
  const lateStartedPayload = {
    event: "call_started",
    call: {
      call_id: delayedCallId,
      agent_id: "agent_fixture",
      call_type: "phone_call",
      direction: "inbound",
      to_number: "+15550101234",
      from_number: "+15550107777",
      call_status: "ongoing",
      start_timestamp: Date.now() - 40000,
    },
  };
  const lateStartedRaw = JSON.stringify(lateStartedPayload);
  const lateStartedSign = signPayload(CRM_WEBHOOK_SECRET, lateStartedRaw);
  const rLate2 = await fetch(`${PROXY_BASE}${INGRESS_PATH}`, {
    method: "POST",
    headers: lateStartedSign.headers,
    body: lateStartedRaw,
  });
  assert(rLate2.status === 202, `Subsequent call_started accepted (202)`);

  let delayedDoc = null;
  for (let i = 0; i < 20; i++) {
    await sleep(400);
    delayedDoc = await callsCol.findOne({ providerCallId: delayedCallId });
    if (delayedDoc && delayedDoc.analyzed) break;
  }
  assert(delayedDoc?.qualification === "Qualified", `Delayed analysis retained 'Qualified' without regression`);
  const delayedSnap = unseal(delayedDoc.snapshot, DATA_ENCRYPTION_KEY);
  assert(delayedSnap.analysis.call_summary.includes("emergency repair"), `Summary preserved during out-of-order delivery`);

  // -------------------------------------------------------------
  // Test Suite 5: Demo / Simulation Call Classification
  // -------------------------------------------------------------
  console.log(bold("\n[Suite 5] Demo & Synthetic Call Classification"));

  const demoCallId = "e2e_demo_" + Date.now();
  const demoPayload = {
    event: "call_analyzed",
    call: {
      call_id: demoCallId,
      agent_id: "agent_fixture",
      call_type: "phone_call",
      direction: "inbound",
      to_number: "+15550101234",
      from_number: "+15550106666",
      call_status: "ended",
      start_timestamp: Date.now() - 25000,
      end_timestamp: Date.now() - 5000,
      duration_ms: 20000,
      call_analysis: {
        call_summary: "Developer test and evaluation session.",
        user_sentiment: "Neutral",
        custom_analysis_data: {
          is_potential_customer: true, // even if marked potential customer
          is_demo_test: true, // demo flag MUST override
        },
      },
    },
  };
  const demoRaw = JSON.stringify(demoPayload);
  const demoSign = signPayload(CRM_WEBHOOK_SECRET, demoRaw);
  const rDemo = await fetch(`${PROXY_BASE}${INGRESS_PATH}`, {
    method: "POST",
    headers: demoSign.headers,
    body: demoRaw,
  });
  assert(rDemo.status === 202, `Demo call accepted (202)`);

  let demoDoc = null;
  for (let i = 0; i < 20; i++) {
    await sleep(400);
    demoDoc = await callsCol.findOne({ providerCallId: demoCallId });
    if (demoDoc) break;
  }
  assert(demoDoc?.category === "Demo / Test Call", `Demo call correctly classified as 'Demo / Test Call'`);
  assert(demoDoc?.simulation === true, `Simulation flag is true`);
  assert(demoDoc?.qualification === "Unqualified", `Demo call qualification set to 'Unqualified' (excluded from qualified leads)`);

  // Cleanup test documents from database to leave test DB clean
  console.log(bold("\nCleaning up synthetic test records from MongoDB..."));
  await callsCol.deleteMany({ providerCallId: { $regex: /^(e2e_|sec_test_)/ } });
  await eventsCol.deleteMany({ callId: { $regex: /^(e2e_|sec_test_)/ } });
  await mongoose.disconnect();
  console.log(green("MongoDB disconnected cleanly."));

  // -------------------------------------------------------------
  // Summary
  // -------------------------------------------------------------
  console.log(bold("\n========================================================"));
  console.log(bold(" Verification Test Results Summary"));
  console.log(bold("========================================================"));
  console.log(`Passed: ${green(passed)}`);
  console.log(`Failed: ${failed > 0 ? red(failed) : green(failed)}`);

  if (failed > 0) {
    console.error(red("\n❌ Some integration tests failed."));
    process.exit(1);
  } else {
    console.log(green("\n✨ All Ingress Proxy & Integration Tests Passed Successfully!\n"));
    process.exit(0);
  }
}

run().catch((err) => {
  console.error(red(`\nTest script fatal error: ${err.stack || err.message}`));
  process.exit(1);
});

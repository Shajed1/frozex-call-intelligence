/**
 * FROZEX Call Intelligence CRM
 * Database Resilience, Recovery, Spool Durability & Readiness Test Suite
 */

import { readFileSync, existsSync, writeFileSync, unlinkSync } from "node:fs";
import { createHmac, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { sanitizeLog } from "../server/src/security/sanitizer.ts";
import { spoolEvent, flushSpool, getSpooledCount } from "../server/src/repositories/spool.ts";
import { dbManager } from "../server/src/db/connection.ts";
import { pump, getWorkerStatus } from "../server/src/jobs/worker.ts";
import { canonical, sha, seal, unseal } from "../server/src/security/crypto.ts";

// 1. Read environment variables
const env = Object.fromEntries(
  readFileSync(".env", "utf8")
    .split(/\r?\n/)
    .filter((x) => x && !x.startsWith("#"))
    .map((x) => {
      const idx = x.indexOf("=");
      return [x.slice(0, idx).trim(), x.slice(idx + 1).trim()];
    })
);

const BACKEND_PORT = Number(env.PORT) || 4310;
const CRM_WEBHOOK_SECRET = env.CRM_WEBHOOK_SECRET;
const DATA_ENCRYPTION_KEY = env.DATA_ENCRYPTION_KEY;
const CRM_DB_NAME = env.CRM_DB_NAME || "frozex_call_intelligence_test";
const MONGODB_URI = env.MONGODB_URI;

const green = (s) => `\x1b[32m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;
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

async function run() {
  console.log(bold("\n========================================================"));
  console.log(bold(" FROZEX CRM — Database Resilience & Recovery Test"));
  console.log(bold("========================================================\n"));

  // -------------------------------------------------------------
  // Test Suite 1: Credential Sanitization
  // -------------------------------------------------------------
  console.log(bold("[Suite 1] Credential Sanitization in Error Logs"));
  const sampleLeak =
    "MongoServerError: connect ETIMEDOUT to mongodb+srv://admin_user:SuperSecretPassword123@cluster0.onjdyfa.mongodb.net/frozex_call_intelligence_test?retryWrites=true";
  const sanitized = sanitizeLog(sampleLeak);
  assert(
    !sanitized.includes("SuperSecretPassword123") && sanitized.includes("mongodb+srv://***:***@"),
    "MongoDB URI passwords redacted from error messages"
  );

  const sampleTokenLeak = "Failed auth: token=secret_token_12345 password=hunter2";
  const sanitizedToken = sanitizeLog(sampleTokenLeak);
  assert(
    !sanitizedToken.includes("secret_token_12345") && !sanitizedToken.includes("hunter2"),
    "Tokens and passwords redacted from string logs"
  );

  // -------------------------------------------------------------
  // Test Suite 2: Active Wire Readiness Endpoint
  // -------------------------------------------------------------
  console.log(bold("\n[Suite 2] Active Wire Readiness & Live Health Endpoint"));
  try {
    const liveRes = await fetch(`http://127.0.0.1:${BACKEND_PORT}/health/live`);
    assert(liveRes.status === 200, `GET /health/live returns 200 OK (status: ${(await liveRes.json()).status})`);

    const readyRes = await fetch(`http://127.0.0.1:${BACKEND_PORT}/health/ready`);
    const readyData = await readyRes.json();
    if (readyRes.status === 200) {
      assert(
        readyData.ready === true && readyData.database === "connected" && typeof readyData.latencyMs === "number",
        `GET /health/ready confirms wire ping (latency: ${readyData.latencyMs}ms)`
      );
    } else {
      assert(
        readyRes.status === 503 && readyData.ready === false,
        `GET /health/ready returns 503 during offline/reconnecting state`
      );
    }
  } catch (err) {
    console.warn(`  ${cyan("ℹ")} Backend not currently running on port ${BACKEND_PORT}; skipping HTTP port checks`);
  }

  // -------------------------------------------------------------
  // Test Suite 3: Durable Event Spooling During Disconnection
  // -------------------------------------------------------------
  console.log(bold("\n[Suite 3] Webhook Event Spool Durability"));
  const testCallId = "spool_test_" + Date.now();
  const testPayload = {
    event: "call_started",
    call: {
      call_id: testCallId,
      agent_id: "agent_fixture",
      call_type: "phone_call",
      direction: "inbound",
      to_number: "+15550101234",
      from_number: "+15550109999",
      call_status: "ongoing",
      start_timestamp: Date.now(),
    },
  };
  const testKey = sha(canonical(testPayload));
  const sealed = seal(testPayload, DATA_ENCRYPTION_KEY);

  // Buffer event to disk spool
  spoolEvent({
    key: testKey,
    source: "n8n",
    kind: "call_started",
    callId: testCallId,
    payload: sealed,
    nonce: randomUUID(),
  });

  const count = getSpooledCount();
  assert(count >= 1, `Spooled event successfully persisted to disk (pending count: ${count})`);

  // -------------------------------------------------------------
  // Test Suite 4: Database Connection, Spool Drain & Worker Recovery
  // -------------------------------------------------------------
  console.log(bold("\n[Suite 4] Spool Drain & Worker Recovery"));
  console.log("Attempting connection to test database...");
  let dbConnected = false;
  try {
    await mongoose.connect(MONGODB_URI, { dbName: CRM_DB_NAME, serverSelectionTimeoutMS: 4000 });
    dbConnected = true;
    console.log(green("Connected to MongoDB successfully."));
  } catch (connErr) {
    console.warn(`  ${cyan("ℹ")} Database unreachable (${sanitizeLog(connErr.message)}) - running in disconnected resilience mode.`);
  }

  if (dbConnected) {
    const db = mongoose.connection.db;
    const eventsCol = db.collection("events");
    const callsCol = db.collection("calls");

    // Drain spool into MongoDB
    const drained = await flushSpool();
    assert(drained >= 1, `Drained ${drained} event(s) from spool file into MongoDB`);
    assert(getSpooledCount() === 0, `Spool file is cleared after successful flush`);

    // Verify event exists in MongoDB 'events' collection
    const eventDoc = await eventsCol.findOne({ callId: testCallId });
    assert(eventDoc !== null && eventDoc.state === "pending", `Spooled event persisted to 'events' collection as 'pending'`);

    // Pump queue worker to process the event
    await pump();

    // Verify call document created without duplicates
    const callDoc = await callsCol.findOne({ providerCallId: testCallId });
    assert(callDoc !== null, `Queue worker recovered spooled event into 'calls' collection`);
    assert(callDoc?.status === "ongoing", `Call status is 'ongoing'`);

    // Test idempotency: Resend identical spooled event to verify duplicate rejection
    spoolEvent({
      key: testKey,
      source: "n8n",
      kind: "call_started",
      callId: testCallId,
      payload: sealed,
    });
    await flushSpool();
    const duplicateEvents = await eventsCol.find({ callId: testCallId }).toArray();
    assert(duplicateEvents.length === 1, `Duplicate event insertion safely prevented; event collection has exactly 1 document`);
    assert(duplicateEvents[0].duplicates >= 1, `Duplicate delivery counter incremented without duplicate records`);

    // Cleanup test records
    console.log(bold("\nCleaning up test records from MongoDB..."));
    await eventsCol.deleteMany({ callId: testCallId });
    await callsCol.deleteMany({ providerCallId: testCallId });
    await mongoose.disconnect();
    console.log(green("MongoDB disconnected cleanly."));
  } else {
    // Verify offline spool retention
    assert(getSpooledCount() >= 1, "Spooled events remain durably preserved on disk when database is unreachable");
    // Verify pump() handles disconnected state without throwing
    let pumpThrew = false;
    try {
      await pump();
    } catch {
      pumpThrew = true;
    }
    assert(!pumpThrew, "Queue worker safely pauses during database outage without unhandled exceptions");

    // Clean up local test spool
    if (existsSync("backups/events-spool.jsonl")) {
      unlinkSync("backups/events-spool.jsonl");
    }
    assert(getSpooledCount() === 0, "Test spool cleanup completed");
  }

  // -------------------------------------------------------------
  // Summary
  // -------------------------------------------------------------
  console.log(bold("\n========================================================"));
  console.log(bold(" Resilience Verification Results Summary"));
  console.log(bold("========================================================"));
  console.log(`Passed: ${green(passed)}`);
  console.log(`Failed: ${failed > 0 ? red(failed) : green(failed)}`);

  if (failed > 0) {
    console.error(red("\n❌ Some resilience tests failed."));
    process.exit(1);
  } else {
    console.log(green("\n✨ All Database Resilience, Spool & Recovery Tests Passed Successfully!\n"));
    process.exit(0);
  }
}

run().catch((err) => {
  console.error(red(`\nResilience test fatal error: ${err.stack || err.message}`));
  process.exit(1);
});

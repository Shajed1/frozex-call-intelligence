/**
 * FROZEX Call Intelligence CRM
 * Resilient Queue Worker
 * Processes ingested events into calls, contacts, and leads with monotonic state guarantees.
 * Safely pauses during database disconnects and auto-resumes on reconnection.
 */

import { Event } from "../models/index.ts";
import { claim } from "../repositories/events.ts";
import { applyEvent } from "../repositories/calls.ts";
import { unseal } from "../security/crypto.ts";
import { env } from "../config/env.ts";
import type { Envelope } from "../services/call-domain.ts";
import { broadcast } from "../services/events-bus.ts";
import { dbManager } from "../db/connection.ts";
import { safeLog, safeWarn, safeError, sanitizeLog } from "../security/sanitizer.ts";

export interface WorkerStatus {
  status: "active" | "paused" | "busy" | "idle";
  lastPumpAt: Date | null;
  processedCount: number;
  failedCount: number;
}

let lastPumpAt: Date | null = null;
let processedCount = 0;
let failedCount = 0;
let isBusy = false;

export function getWorkerStatus(): WorkerStatus {
  const isConnected = dbManager.isConnected();
  let status: WorkerStatus["status"] = "idle";
  if (!isConnected) {
    status = "paused";
  } else if (isBusy) {
    status = "busy";
  } else {
    status = "active";
  }
  return {
    status,
    lastPumpAt,
    processedCount,
    failedCount,
  };
}

export async function pump() {
  // If database is not connected, safely pause processing without attempting queries or throwing errors
  if (!dbManager.isConnected()) {
    return;
  }

  isBusy = true;
  lastPumpAt = new Date();

  try {
    for (let i = 0; i < 20; i++) {
      if (!dbManager.isConnected()) break;

      const job = await claim();
      if (!job) break;

      const filter = { _id: job._id, leaseToken: job.leaseToken };
      try {
        const payload = unseal<Envelope>(job.payload!, env.DATA_ENCRYPTION_KEY);
        await applyEvent(payload);
        await Event.updateOne(filter, {
          $set: { state: "processed", processedAt: new Date() },
          $unset: { leaseUntil: 1, leaseToken: 1, error: 1 },
        });
        processedCount++;
        broadcast("call_updated", { callId: job.callId });
      } catch (err: any) {
        // If error was caused by database disconnect mid-processing, do not penalize job attempts
        if (!dbManager.isConnected()) {
          safeWarn(
            `[Worker] Database disconnected during processing of job '${job._id}'. Releasing lease for recovery.`
          );
          try {
            await Event.updateOne(filter, { $unset: { leaseUntil: 1, leaseToken: 1 } });
          } catch {}
          break;
        }

        failedCount++;
        const attempts = job.attempts ?? 1;
        const errMsg = sanitizeLog(err?.message || "Processing failed; consult operational logs");
        safeError(`[Worker] Failed processing event for call '${job.callId}': ${errMsg}`);

        try {
          await Event.updateOne(filter, {
            $set: {
              state: attempts >= 8 ? "failed" : "pending",
              error: errMsg,
              nextAt: new Date(Date.now() + Math.min(3600000, 1000 * Math.pow(2, attempts))),
            },
            $unset: { leaseUntil: 1, leaseToken: 1 },
          });
        } catch {}

        broadcast("event_failed", { callId: job.callId });
      }
    }
  } finally {
    isBusy = false;
  }
}

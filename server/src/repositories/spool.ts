/**
 * FROZEX Call Intelligence CRM
 * Durable Webhook Event Fallback Spool
 * Preserves accepted webhooks during database outages so no events are ever lost.
 * Automatically drained into MongoDB upon reconnection with strict idempotency.
 */

import { appendFileSync, existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { Event, Nonce } from "../models/index.ts";
import { safeLog, safeWarn, safeError, sanitizeLog } from "../security/sanitizer.ts";
import { sha } from "../security/crypto.ts";

const SPOOL_PATH = resolve("backups/events-spool.jsonl");

export interface SpooledEvent {
  key: string;
  source: string;
  kind: string;
  callId: string;
  payload: string; // Sealed AES-256-GCM string
  nonce?: string;
  rawDigest?: string;
  spooledAt: string;
}

function ensureDirectory(): void {
  const dir = dirname(SPOOL_PATH);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

/**
 * Durably appends an encrypted event to the local disk spool.
 */
export function spoolEvent(item: Omit<SpooledEvent, "spooledAt">): void {
  ensureDirectory();
  const record: SpooledEvent = {
    ...item,
    spooledAt: new Date().toISOString(),
  };
  const line = JSON.stringify(record) + "\n";
  appendFileSync(SPOOL_PATH, line, { encoding: "utf8" });
  safeWarn(
    `[EventSpool] Webhook event ${item.kind} for call '${item.callId}' safely buffered to durable disk spool.`
  );
}

/**
 * Returns number of spooled events currently waiting on disk.
 */
export function getSpooledCount(): number {
  if (!existsSync(SPOOL_PATH)) return 0;
  try {
    const content = readFileSync(SPOOL_PATH, "utf8");
    return content.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
  } catch {
    return 0;
  }
}

let isFlushing = false;

/**
 * Drains all spooled events into MongoDB when connection is healthy.
 * Idempotent: duplicates are ignored or recorded safely.
 */
export async function flushSpool(): Promise<number> {
  if (isFlushing || !existsSync(SPOOL_PATH)) return 0;
  isFlushing = true;

  try {
    const content = readFileSync(SPOOL_PATH, "utf8");
    const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) {
      isFlushing = false;
      return 0;
    }

    safeLog(`[EventSpool] Draining ${lines.length} buffered event(s) into MongoDB...`);
    let drainedCount = 0;
    const unrecovered: string[] = [];

    for (const line of lines) {
      let item: SpooledEvent;
      try {
        item = JSON.parse(line);
      } catch {
        continue;
      }

      try {
        // 1. Recover Nonce if present
        if (item.nonce) {
          try {
            await Nonce.create({
              key: sha(item.nonce),
              digest: item.rawDigest,
              expiresAt: new Date(Date.now() + 660000),
            });
          } catch (err: any) {
            if (err.code !== 11000) throw err;
          }
        }

        // 2. Persist Event into MongoDB
        try {
          await Event.create(
            [
              {
                key: item.key,
                source: item.source,
                kind: item.kind,
                callId: item.callId,
                payload: item.payload,
                state: "pending",
              },
            ],
            { writeConcern: { w: "majority", j: true } }
          );
        } catch (err: any) {
          if (err.code === 11000) {
            await Event.updateOne({ key: item.key }, { $inc: { duplicates: 1 } });
          } else {
            throw err;
          }
        }

        drainedCount++;
      } catch (err: any) {
        safeError(
          `[EventSpool] Failed to drain event '${item.key}': ${sanitizeLog(err.message)}`
        );
        unrecovered.push(line);
      }
    }

    // Rewrite spool file with any items that failed, or clear it completely
    if (unrecovered.length > 0) {
      writeFileSync(SPOOL_PATH, unrecovered.join("\n") + "\n", "utf8");
      safeWarn(
        `[EventSpool] Drained ${drainedCount} event(s); ${unrecovered.length} retained for next retry.`
      );
    } else {
      writeFileSync(SPOOL_PATH, "", "utf8");
      safeLog(`[EventSpool] Successfully drained all ${drainedCount} spooled event(s).`);
    }

    return drainedCount;
  } catch (err: any) {
    safeError(`[EventSpool] Spool flush encountered error: ${sanitizeLog(err.message)}`);
    return 0;
  } finally {
    isFlushing = false;
  }
}

/**
 * FROZEX Call Intelligence CRM
 * Server Entrypoint with Non-blocking Startup & Database Resilience
 */

import { env } from "./config/env.ts";
import { createApp } from "./app.ts";
import { dbManager } from "./db/connection.ts";
import { pump } from "./jobs/worker.ts";
import { flushSpool } from "./repositories/spool.ts";
import { syncHistory } from "./integrations/retell.ts";
import { Sync, Call, Event } from "./models/index.ts";
import { safeLog, safeWarn, safeError, sanitizeLog } from "./security/sanitizer.ts";

// Register durable event spool flush whenever MongoDB Atlas connects or reconnects
dbManager.onPostConnect(async () => {
  await flushSpool();
});

// 1. Create Express App & Start Listening immediately
// Starting the HTTP listener immediately prevents frontend startup race conditions (ECONNREFUSED 4310)
const app = createApp();
const server = app.listen(env.PORT, "0.0.0.0", () => {
  safeLog(`[Server] CRM API HTTP listener ready on port ${env.PORT}`);
});

// 2. Initialize Resilient Database Connection in parallel with bounded exponential backoff
void dbManager.connect().catch((err) => {
  safeError(`[Server] Initial connection attempt error: ${sanitizeLog(err.message)}`);
});

// 3. Queue Worker Loop - safely pauses when database is down, auto-resumes on reconnect
let busy = false;
const timer = setInterval(async () => {
  if (busy) return;
  busy = true;
  try {
    await pump();
  } catch (err: any) {
    safeError(`[Server] Queue worker error: ${sanitizeLog(err?.message)}`);
  } finally {
    busy = false;
  }
}, 1000);

// 4. Retell Sync Loop
let syncing = false;
const syncTimer = setInterval(async () => {
  if (!env.RETELL_SYNC_ENABLED || syncing || !dbManager.isConnected()) return;
  syncing = true;
  try {
    const last = await Sync.findOne({ state: "completed" })
      .sort({ to: -1 })
      .lean();
    const now = new Date();
    const from = new Date(
      Math.max(
        0,
        (last?.to?.getTime() ?? now.getTime() - 86400000 * 7) - 86400000 * 2,
      ),
    );
    await syncHistory(from, now);
  } catch (err: any) {
    safeWarn(`[Server] Reconciliation unavailable: ${sanitizeLog(err?.message)}`);
  } finally {
    syncing = false;
  }
}, 3600000);

// 5. Data Retention Purge Loop
let cleaning = false;
const retentionTimer = setInterval(async () => {
  if (cleaning || !dbManager.isConnected()) return;
  cleaning = true;
  try {
    if (env.CALL_DATA_RETENTION_DAYS < 3650) {
      const cutoff = new Date(Date.now() - (env.CALL_DATA_RETENTION_DAYS * 86400000));
      await Call.deleteMany({ startAt: { $lt: cutoff } });
      await Event.deleteMany({ state: "processed", createdAt: { $lt: cutoff } });
    }
  } catch (err: any) {
    safeError(`[Server] Retention purge error: ${sanitizeLog(err?.message)}`);
  } finally {
    cleaning = false;
  }
}, 86400000);

// 6. Graceful Shutdown
async function close() {
  safeLog("[Server] Terminating CRM server processes...");
  clearInterval(timer);
  clearInterval(syncTimer);
  clearInterval(retentionTimer);
  server.close();
  await dbManager.close();
  process.exit(0);
}

process.on("SIGTERM", () => void close());
process.on("SIGINT", () => void close());

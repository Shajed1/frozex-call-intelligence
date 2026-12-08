/**
 * FROZEX Call Intelligence CRM
 * Startup Synchronization Utility
 * Waits for the Express backend HTTP listener to be ready before starting Vite dev server.
 * Completely eliminates Vite reverse-proxy ECONNREFUSED race conditions on startup.
 */

import { createConnection } from "node:net";

const PORT = Number(process.env.PORT) || 4310;
const HOST = "127.0.0.1";
const MAX_WAIT_MS = 30000;
const INTERVAL_MS = 250;

const start = Date.now();
process.stdout.write(`[Dev] Waiting for backend API on ${HOST}:${PORT}... `);

async function checkPort() {
  return new Promise((resolve) => {
    const socket = createConnection({ port: PORT, host: HOST });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

while (Date.now() - start < MAX_WAIT_MS) {
  const isUp = await checkPort();
  if (isUp) {
    console.log("ready!");
    process.exit(0);
  }
  await new Promise((r) => setTimeout(r, INTERVAL_MS));
}

console.error(`\n[Dev] Timed out waiting for backend API on ${HOST}:${PORT} after ${MAX_WAIT_MS}ms.`);
process.exit(1);

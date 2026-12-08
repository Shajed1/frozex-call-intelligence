/**
 * FROZEX Call Intelligence CRM
 * Resilient Database Connection & Lifecycle Manager
 * Handles connection pooling, automatic reconnection with bounded exponential backoff,
 * active wire ping checks, and worker synchronization.
 */

import mongoose from "mongoose";
import { env } from "../config/env.ts";
import { ensureIndexes } from "../models/index.ts";
import { sanitizeLog, safeLog, safeWarn, safeError } from "../security/sanitizer.ts";
import { broadcast } from "../services/events-bus.ts";

export type DbStatus = "connected" | "connecting" | "disconnected" | "reconnecting";

interface DbManagerStatus {
  status: DbStatus;
  connected: boolean;
  dbName: string;
  reconnectAttempts: number;
  lastConnectedAt: Date | null;
  lastDisconnectedAt: Date | null;
  lastError: string | null;
  latencyMs: number | null;
}

class DatabaseManager {
  private status: DbStatus = "disconnected";
  private reconnectAttempts = 0;
  private lastConnectedAt: Date | null = null;
  private lastDisconnectedAt: Date | null = null;
  private lastError: string | null = null;
  private latencyMs: number | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private isConnecting = false;
  private isTerminating = false;
  private postConnectHooks: Array<() => Promise<void>> = [];

  constructor() {
    this.setupMongooseListeners();
  }

  private setupMongooseListeners(): void {
    mongoose.connection.on("connected", () => {
      this.status = "connected";
      this.reconnectAttempts = 0;
      this.lastConnectedAt = new Date();
      this.lastError = null;
      safeLog(
        `[Database] Connected successfully to MongoDB Atlas database '${env.CRM_DB_NAME}'`
      );
      this.executePostConnectHooks();
      try {
        broadcast("database_status", { status: "connected", dbName: env.CRM_DB_NAME });
      } catch {}
    });

    mongoose.connection.on("disconnected", () => {
      if (this.isTerminating) return;
      const wasConnected = this.status === "connected";
      this.status = "disconnected";
      this.lastDisconnectedAt = new Date();

      if (wasConnected) {
        safeWarn(
          `[Database] Connection lost to database '${env.CRM_DB_NAME}'. Queue processing paused.`
        );
        try {
          broadcast("database_status", { status: "disconnected", dbName: env.CRM_DB_NAME });
        } catch {}
        this.scheduleReconnect();
      }
    });

    mongoose.connection.on("reconnected", () => {
      this.status = "connected";
      this.reconnectAttempts = 0;
      this.lastConnectedAt = new Date();
      this.lastError = null;
      safeLog(
        `[Database] Reconnected to MongoDB Atlas database '${env.CRM_DB_NAME}'. Queue processing resuming.`
      );
      this.executePostConnectHooks();
      try {
        broadcast("database_status", { status: "connected", dbName: env.CRM_DB_NAME });
      } catch {}
    });

    mongoose.connection.on("error", (err: any) => {
      this.lastError = sanitizeLog(err?.message || "Unknown database error");
      safeError(`[Database] Mongoose connection error: ${this.lastError}`);
    });
  }

  public onPostConnect(hook: () => Promise<void>): void {
    this.postConnectHooks.push(hook);
  }

  private async executePostConnectHooks(): Promise<void> {
    try {
      await ensureIndexes();
    } catch (err: any) {
      safeError(`[Database] Index synchronization error: ${sanitizeLog(err?.message)}`);
    }

    for (const hook of this.postConnectHooks) {
      try {
        await hook();
      } catch (err: any) {
        safeError(`[Database] Post-connect hook error: ${sanitizeLog(err?.message)}`);
      }
    }
  }

  /**
   * Primary connection method with initial retry loop.
   * Does not crash the application if initial connection fails.
   */
  public async connect(): Promise<boolean> {
    if (this.status === "connected") return true;
    if (this.isConnecting) return false;

    this.isConnecting = true;
    this.status = this.reconnectAttempts === 0 ? "connecting" : "reconnecting";

    if (mongoose.connection.readyState !== 0) {
      try {
        await mongoose.disconnect();
      } catch {}
    }

    const options: mongoose.ConnectOptions = {
      dbName: env.CRM_DB_NAME,
      maxPoolSize: 10,
      minPoolSize: 1,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
      connectTimeoutMS: 10000,
      heartbeatFrequencyMS: 10000,
      retryWrites: true,
      retryReads: true,
      autoIndex: false,
    };

    try {
      safeLog(
        `[Database] Connecting to MongoDB Atlas (database: ${env.CRM_DB_NAME})...`
      );
      await mongoose.connect(env.MONGODB_URI, options);
      this.isConnecting = false;
      return true;
    } catch (err: any) {
      this.isConnecting = false;
      this.status = "disconnected";
      const rawMessage = err?.message || "Connection failed";
      this.lastError = sanitizeLog(rawMessage);
      this.lastDisconnectedAt = new Date();

      if (rawMessage.includes("whitelist") || rawMessage.includes("ServerSelectionError") || rawMessage.includes("ETIMEDOUT")) {
        safeWarn(
          `[Database] Atlas connection failed: IP address not allowed by Atlas firewall.`
        );
        safeWarn(
          `[Database] Fix: Log into cloud.mongodb.com -> Network Access -> Add IP Address -> '0.0.0.0/0' (or your current IP).`
        );
      } else {
        safeWarn(
          `[Database] Connection attempt failed: ${this.lastError}. Scheduling automatic retry...`
        );
      }
      this.scheduleReconnect();
      return false;
    }
  }

  /**
   * Bounded exponential backoff reconnection scheduler:
   * Delays: 1s, 2s, 4s, 8s, max 15s + jitter
   */
  private scheduleReconnect(): void {
    if (this.isTerminating || this.reconnectTimer || this.isConnecting) return;

    this.reconnectAttempts++;
    // Exponential backoff capped at 15000ms with up to 1000ms random jitter
    const baseDelay = Math.min(15000, 1000 * Math.pow(2, this.reconnectAttempts - 1));
    const jitter = Math.floor(Math.random() * 1000);
    const delay = baseDelay + jitter;

    safeLog(
      `[Database] Reconnect attempt #${this.reconnectAttempts} scheduled in ${Math.round(
        delay / 1000
      )}s...`
    );

    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.status === "connected" || this.isTerminating) return;
      await this.connect();
    }, delay);
  }

  /**
   * Active wire ping to verify MongoDB responsiveness.
   * Returns true only if MongoDB actively responds within timeoutMs.
   */
  public async pingDatabase(
    timeoutMs = 2000
  ): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
    if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
      return { ok: false, latencyMs: -1, error: "Database not connected" };
    }

    const start = Date.now();
    try {
      await mongoose.connection.db.admin().ping({ maxTimeMS: timeoutMs });
      this.latencyMs = Date.now() - start;
      return { ok: true, latencyMs: this.latencyMs };
    } catch (err: any) {
      this.latencyMs = -1;
      const errorMsg = sanitizeLog(err?.message || "Ping timed out");
      return { ok: false, latencyMs: -1, error: errorMsg };
    }
  }

  public isConnected(): boolean {
    return this.status === "connected" && mongoose.connection.readyState === 1;
  }

  public getStatus(): DbManagerStatus {
    return {
      status: this.status,
      connected: this.isConnected(),
      dbName: env.CRM_DB_NAME,
      reconnectAttempts: this.reconnectAttempts,
      lastConnectedAt: this.lastConnectedAt,
      lastDisconnectedAt: this.lastDisconnectedAt,
      lastError: this.lastError,
      latencyMs: this.latencyMs,
    };
  }

  public async close(): Promise<void> {
    this.isTerminating = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    this.status = "disconnected";
  }
}

export const dbManager = new DatabaseManager();

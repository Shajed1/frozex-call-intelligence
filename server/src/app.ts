import express from "express";
import session from "express-session";
import MongoStore from "connect-mongo";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import { env } from "./config/env.ts";
import { dbManager } from "./db/connection.ts";
import { sanitizeLog, safeError } from "./security/sanitizer.ts";
import { ingest } from "./controllers/integrations.ts";
import { login, logout, me, changePassword } from "./controllers/auth.ts";
import * as c from "./controllers/crm.ts";
import { auth, csrf, allow, operational, admins } from "./middleware/auth.ts";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");

  // Configure Express to trust only the intended reverse proxy:
  // In development and ingress testing, this trusts the local loopback proxy (127.0.0.1, ::1).
  // In production, this trusts only the explicitly configured reverse proxy (never boolean true).
  if (env.TRUST_PROXY === false) {
    app.set("trust proxy", false);
  } else if (typeof env.TRUST_PROXY === "number") {
    app.set("trust proxy", env.TRUST_PROXY);
  } else if (typeof env.TRUST_PROXY === "string" && env.TRUST_PROXY.length > 0) {
    app.set("trust proxy", env.TRUST_PROXY);
  } else {
    app.set("trust proxy", "loopback");
  }

  // Header sanitization middleware to prevent IP spoofing and rate-limit bypass:
  // If the incoming connection did NOT originate from our trusted reverse proxy,
  // strip any forwarded headers so untrusted direct callers cannot spoof headers or manipulate rate limits.
  app.use((req, _res, next) => {
    const remote = req.socket.remoteAddress || "";
    const isLoopback =
      remote === "127.0.0.1" ||
      remote === "::1" ||
      remote === "::ffff:127.0.0.1";
    if (
      !isLoopback &&
      (env.TRUST_PROXY === false || env.TRUST_PROXY === "loopback")
    ) {
      delete req.headers["x-forwarded-for"];
      delete req.headers["x-forwarded-proto"];
      delete req.headers["x-forwarded-host"];
      delete req.headers["x-real-ip"];
    }
    next();
  });
  app.use(
    helmet({
      strictTransportSecurity:
        env.NODE_ENV === "production" ? { maxAge: 31536000 } : false,
    }),
  );
  app.use((_req, res, next) => {
    res.set({
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Request-Id": randomUUID(),
    });
    next();
  });
  app.get("/health/live", (_q, r) => r.json({ status: "ok" }));
  app.get("/health/ready", async (_req, res) => {
    const check = await dbManager.pingDatabase(2000);
    if (check.ok) {
      res.status(200).json({
        ready: true,
        database: "connected",
        latencyMs: check.latencyMs,
        dbName: env.CRM_DB_NAME,
        uptime: Math.floor(process.uptime()),
      });
    } else {
      res.status(503).json({
        ready: false,
        database: "disconnected",
        error: check.error || "Database ping failed",
        dbName: env.CRM_DB_NAME,
        uptime: Math.floor(process.uptime()),
      });
    }
  });

  const api = express.Router();
  app.use("/api/v1", api);

  api.post(
    ["/integrations/n8n/events", "/integrations/retell/webhook"],
    rateLimit({
      windowMs: 60000,
      limit: 600,
      standardHeaders: true,
      legacyHeaders: false,
    }),
    express.raw({
      type: "application/json",
      limit: env.WEBHOOK_MAX_BODY_SIZE,
      inflate: false,
    }),
    ingest,
  );

  api.use(
    rateLimit({
      windowMs: 60000,
      limit: 240,
      standardHeaders: true,
      legacyHeaders: false,
    }),
  );
  api.use(express.json({ limit: "64kb" }));

  // Reusable deferred client promise that shares Mongoose's existing MongoClient connection pool
  const sessionClientPromise = new Promise<any>((resolve) => {
    if (mongoose.connection.readyState === 1 && mongoose.connection.getClient()) {
      resolve(mongoose.connection.getClient());
    } else {
      mongoose.connection.once("connected", () => {
        resolve(mongoose.connection.getClient());
      });
    }
  });

  api.use(
    session({
      name: env.NODE_ENV === "production" ? "__Host-frozex.sid" : "frozex.sid",
      secret: env.SESSION_SECRET,
      resave: false,
      saveUninitialized: false,
      store: MongoStore.create({
        clientPromise: sessionClientPromise,
        dbName: env.CRM_DB_NAME,
        collectionName: "sessions",
        ttl: 28800,
      }),
      cookie: {
        httpOnly: true,
        secure: env.NODE_ENV === "production",
        sameSite: "strict",
        maxAge: 28800000,
        path: "/",
      },
    }),
  );

  api.post(
    "/auth/login",
    rateLimit({
      windowMs: 900000,
      limit: 10,
      standardHeaders: true,
      legacyHeaders: false,
    }),
    login,
  );

  api.use(auth, csrf);
  api.get("/auth/me", me);
  api.post("/auth/logout", logout);
  api.post("/auth/change-password", changePassword);

  api.get("/dashboard/overview", allow(...operational, "viewer"), c.dashboard);
  api.get("/dashboard/events", allow(...operational, "viewer", "sales"), c.eventsStream);
  api.get("/notifications", allow(...operational, "sales", "viewer"), c.notifications);

  api.get("/calls", allow(...operational), c.calls);
  api.get("/calls/:id", allow(...operational), c.detail);
  api.get("/calls/:id/recording", allow(...operational), c.recording);
  api.get("/calls/:id/transcript", allow(...admins), c.transcript);
  api.patch(
    "/calls/:id/classification",
    allow(...operational),
    c.classification,
  );

  api.get("/leads", allow(...operational, "sales"), c.listLeads);
  api.post("/leads", allow(...operational), c.createLead);
  api.patch("/leads/:id", allow(...operational, "sales"), c.updateLead);

  api.get("/contacts", allow(...operational), c.listContacts);
  api.post("/contacts", allow(...operational), c.createContact);
  api.patch("/contacts/:id", allow(...operational), c.updateContact);

  api.get("/followups", allow(...operational, "sales"), c.listFollow);
  api.post("/followups", allow(...operational, "sales"), c.createFollow);
  api.patch("/followups/:id", allow(...operational, "sales"), c.completeFollow);

  api.get("/integrations/status", allow(...admins), c.integrations);
  api.post("/integrations/reconcile", allow("super_admin"), c.reconcile);
  api.post("/integrations/events/:id/replay", allow("super_admin"), c.replay);
  api.post("/calls/sync", allow("super_admin"), c.reconcile);

  api.get("/users", allow("super_admin"), c.users);
  api.post("/users", allow("super_admin"), c.createUser);
  api.patch("/users/:id", allow("super_admin"), c.updateUser);

  api.get("/audit-logs", allow("super_admin"), c.audit);
  api.get("/settings", allow(...admins), c.settings);
  api.post("/settings/retention/cleanup", allow(...admins), c.retentionCleanup);

  api.get("/reports", allow(...operational, "viewer"), c.dashboard);
  api.get("/reports/export", allow(...admins), c.report);
  api.get("/reports/pdf", allow(...admins), c.pdfReport);

  api.use((_q, r) => r.status(404).json({ error: "Not found" }));

  app.use(
    (
      err: any,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      const status =
        err instanceof ZodError
          ? 422
          : err.code === 11000
            ? 409
            : [400, 401, 403, 404, 409, 413, 415, 422, 429].includes(err.status)
              ? err.status
              : 500;
      if (status === 500)
        console.error(
          JSON.stringify({
            level: "error",
            requestId: res.get("X-Request-Id"),
            type: err.name ?? "Error",
          }),
        );
      res.status(status).json({
        error:
          status === 500
            ? "Internal server error"
            : status === 422
              ? "Invalid request"
              : status === 409
                ? "Conflict"
                : "Request rejected",
        requestId: res.get("X-Request-Id"),
      });
    },
  );

  return app;
}

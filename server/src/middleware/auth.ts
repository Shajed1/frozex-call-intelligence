import type { Request, Response, NextFunction } from "express";
import { User, Audit } from "../models/index.ts";
import { equal } from "../security/crypto.ts";
import { env } from "../config/env.ts";

declare module "express-session" {
  interface SessionData {
    userId?: string;
    sessionVersion?: number;
    csrf?: string;
    authenticatedAt?: number;
  }
}
export type Actor = { id: string; role: string; name: string; email: string };
declare global {
  namespace Express {
    interface Request {
      actor?: Actor;
    }
  }
}

export function isAllowedOrigin(origin?: string): boolean {
  if (!origin) return false;
  try {
    const configured = new URL(env.APP_URL).origin;
    if (origin === configured) return true;
    if (env.NODE_ENV !== "production") {
      const url = new URL(origin);
      if (["localhost", "127.0.0.1"].includes(url.hostname)) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

export async function auth(req: Request, res: Response, next: NextFunction) {
  const id = req.session.userId;
  if (!id) {
    res.sendStatus(401);
    return;
  }
  const user = await User.findOne({ _id: id, active: true }).lean();
  if (!user || user.sessionVersion !== req.session.sessionVersion) {
    res.sendStatus(401);
    return;
  }
  req.actor = {
    id: String(user._id),
    role: user.role!,
    name: user.name ?? "",
    email: user.email!,
  };
  next();
}

export function allow(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.actor || !roles.includes(req.actor.role)) {
      res.sendStatus(403);
      return;
    }
    next();
  };
}

export const operational = ["super_admin", "admin", "manager"];
export const admins = ["super_admin", "admin"];

export function csrf(req: Request, res: Response, next: NextFunction) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    next();
    return;
  }
  const origin = req.get("origin");
  if (
    !isAllowedOrigin(origin) ||
    !req.session.csrf ||
    !equal(req.get("x-csrf-token") ?? "", req.session.csrf)
  ) {
    res.sendStatus(403);
    return;
  }
  next();
}

export const log = (actor: string, action: string, resource = "") =>
  Audit.create({ actor, action, resource });

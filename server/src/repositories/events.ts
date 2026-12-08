import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { Event, Nonce } from "../models/index.ts";
import { env } from "../config/env.ts";
import { canonical, sha, seal } from "../security/crypto.ts";
import type { Envelope } from "../services/call-domain.ts";
import { spoolEvent } from "./spool.ts";

export async function accept(
  e: Envelope,
  source: string,
  nonce?: string,
  rawDigest?: string,
) {
  const clean = structuredClone(e);
  if (!env.TRANSCRIPT_ENABLED) delete clean.call.transcript;
  const key = sha(canonical(clean));
  const sealedPayload = seal(clean, env.DATA_ENCRYPTION_KEY);

  // If MongoDB is currently disconnected, buffer to durable local disk spool
  if (mongoose.connection.readyState !== 1) {
    spoolEvent({
      key,
      source,
      kind: e.event,
      callId: String(e.call.call_id || ""),
      payload: sealedPayload,
      nonce,
      rawDigest,
    });
    return { duplicate: false, key, spooled: true };
  }

  if (nonce) {
    try {
      await Nonce.create({
        key: sha(nonce),
        digest: rawDigest,
        expiresAt: new Date(Date.now() + 660000),
      });
    } catch (err: any) {
      if (err.code !== 11000) {
        if (
          err.name === "MongoNetworkError" ||
          err.name === "MongoServerSelectionError" ||
          err.name === "MongooseServerSelectionError" ||
          err.name === "MongoTimeoutError"
        ) {
          spoolEvent({
            key,
            source,
            kind: e.event,
            callId: String(e.call.call_id || ""),
            payload: sealedPayload,
            nonce,
            rawDigest,
          });
          return { duplicate: false, key, spooled: true };
        }
        throw err;
      }
      const n = await Nonce.findOne({ key: sha(nonce) }).lean();
      if (!n || n.digest !== rawDigest)
        throw Object.assign(Error("Replay conflict"), { status: 409 });
    }
  }

  try {
    await Event.create(
      [
        {
          key,
          source,
          kind: e.event,
          callId: String(e.call.call_id || ""),
          payload: sealedPayload,
          state: "pending",
        },
      ],
      { writeConcern: { w: "majority", j: true } },
    );
    return { duplicate: false, key };
  } catch (err: any) {
    if (err.code === 11000) {
      await Event.updateOne({ key }, { $inc: { duplicates: 1 } });
      return { duplicate: true, key };
    }
    if (
      err.name === "MongoNetworkError" ||
      err.name === "MongoServerSelectionError" ||
      err.name === "MongooseServerSelectionError" ||
      err.name === "MongoTimeoutError" ||
      mongoose.connection.readyState !== 1
    ) {
      spoolEvent({
        key,
        source,
        kind: e.event,
        callId: String(e.call.call_id || ""),
        payload: sealedPayload,
        nonce,
        rawDigest,
      });
      return { duplicate: false, key, spooled: true };
    }
    throw err;
  }
}

export async function claim() {
  if (mongoose.connection.readyState !== 1) return null;
  const now = new Date();
  const leaseToken = randomUUID();
  const leaseUntil = new Date(Date.now() + 30000); // 30s lease
  try {
    return await Event.findOneAndUpdate(
      {
        $or: [
          { state: "pending", nextAt: { $lte: now } },
          { state: "processing", leaseUntil: { $lt: now } },
        ],
      },
      {
        $set: { state: "processing", leaseToken, leaseUntil },
        $inc: { attempts: 1 },
      },
      { new: true, sort: { nextAt: 1 } }
    );
  } catch {
    return null;
  }
}

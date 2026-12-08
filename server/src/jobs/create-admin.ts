import mongoose from "mongoose";
import argon2 from "argon2";
import { TOTP, Secret } from "otpauth";
import { env } from "../config/env.ts";
import { User, ensureIndexes } from "../models/index.ts";
import { seal } from "../security/crypto.ts";
import { z } from "zod";
const email = z
  .string()
  .email()
  .parse(process.env.BOOTSTRAP_EMAIL)
  .toLowerCase();
const password = z
  .string()
  .min(16)
  .max(256)
  .parse(process.env.BOOTSTRAP_PASSWORD);
await mongoose.connect(env.MONGODB_URI, { dbName: env.CRM_DB_NAME });
await ensureIndexes();
try {
  if (await User.exists({ role: "super_admin" }))
    throw Error("Super admin already exists");
  const secret = new Secret({ size: 20 });
  await User.create({
    email,
    name: "Administrator",
    role: "super_admin",
    password: await argon2.hash(password, { type: argon2.argon2id }),
    mfaSecret: seal(secret.base32, env.DATA_ENCRYPTION_KEY),
  });
  console.log(
    "Store this TOTP enrollment URI privately:",
    new TOTP({ issuer: "FROZEX CRM", label: email, secret }).toString(),
  );
} finally {
  await mongoose.disconnect();
}

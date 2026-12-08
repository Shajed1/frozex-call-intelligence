import type { Request, Response } from "express";
import { env } from "../config/env.ts";
import { verifyForward, sha } from "../security/crypto.ts";
import { envelope } from "../validators/event.ts";
import { accept } from "../repositories/events.ts";
import { verifyRetell } from "../integrations/retell.ts";
export async function ingest(req: Request, res: Response) {
  if (!req.is("application/json") || !Buffer.isBuffer(req.body)) {
    res.sendStatus(415);
    return;
  }
  const raw: Buffer = req.body;
  const fromRetell = req.path.endsWith("/webhook");
  const h = {
    key: req.get("X-Frozex-CRM-Key") ?? "",
    ts: req.get("X-Frozex-Timestamp") ?? "",
    nonce: req.get("X-Frozex-Nonce") ?? "",
    sig: req.get("X-Frozex-Signature") ?? "",
  };
  if (
    fromRetell
      ? !(await verifyRetell(raw, req.get("x-retell-signature") ?? ""))
      : !verifyForward(
          raw,
          h,
          [env.CRM_WEBHOOK_SECRET, env.CRM_WEBHOOK_PREVIOUS_SECRET],
          env.CRM_REQUIRE_HMAC,
        )
  ) {
    res.sendStatus(401);
    return;
  }
  let json;
  try {
    json = JSON.parse(raw.toString("utf8"));
  } catch {
    res.sendStatus(400);
    return;
  }
  const parsed = envelope.safeParse(json);
  if (!parsed.success) {
    res.status(422).json({ error: "Invalid event envelope" });
    return;
  }
  const result = await accept(
    parsed.data,
    fromRetell ? "retell_gateway" : "n8n",
    fromRetell ? undefined : h.nonce || undefined,
    sha(raw),
  );
  res.status(202).json({ accepted: true, duplicate: result.duplicate });
}

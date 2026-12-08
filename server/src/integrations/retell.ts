import { Retell } from "retell-sdk";
import { env } from "../config/env.ts";
import { Sync } from "../models/index.ts";
import { accept } from "../repositories/events.ts";
import { envelope } from "../validators/event.ts";
export async function verifyRetell(raw: Buffer, signature: string) {
  return Boolean(
    env.RETELL_WEBHOOK_VERIFICATION_KEY &&
    signature &&
    (await Retell.verify(
      raw.toString("utf8"),
      env.RETELL_WEBHOOK_VERIFICATION_KEY,
      signature,
    )),
  );
}
export async function syncHistory(from: Date, to: Date) {
  if (!env.RETELL_SYNC_ENABLED)
    throw Object.assign(Error("Retell sync not configured"), { status: 409 });
  const job = await Sync.create({ state: "running", from, to });
  let cursor: string | undefined;
  try {
    for (let page = 0; page < 1000; page++) {
      const response = await fetch("https://api.retellai.com/v3/list-calls", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.RETELL_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          filter_criteria: {
            agent: env.RETELL_ALLOWED_AGENT_IDS.map((agent_id) => ({
              agent_id,
            })),
          },
          limit: 100,
          sort_order: "descending",
          ...(cursor ? { pagination_key: cursor } : {}),
        }),
        signal: AbortSignal.timeout(20000),
      });
      if (response.status === 429) {
        const n = Math.min(
          60,
          Math.max(1, Number(response.headers.get("retry-after")) || 5),
        );
        await new Promise((r) => setTimeout(r, n * 1000));
        continue;
      }
      if (!response.ok) throw Error("Provider rejected sync");
      const data = (await response.json()) as {
        items: Record<string, unknown>[];
        has_more: boolean;
        pagination_key?: string;
      };
      if (!Array.isArray(data.items)) throw Error("Invalid provider response");
      let stop = false;
      for (const call of data.items) {
        const ts = call.start_timestamp;
        if (typeof ts !== "number" || ts > to.getTime()) continue;
        if (ts < from.getTime()) {
          stop = true;
          continue;
        }
        if (
          call.call_type !== "phone_call" ||
          call.direction !== "inbound" ||
          !env.RETELL_ALLOWED_PHONE_NUMBERS.includes(String(call.to_number))
        )
          continue;
        const e = envelope.parse({
          event: call.call_analysis
            ? "call_analyzed"
            : call.call_status === "ongoing"
              ? "call_started"
              : "call_ended",
          call,
        });
        await accept(e, "retell_history");
        await Sync.updateOne({ _id: job._id }, { $inc: { processed: 1 } });
      }
      if (stop || !data.has_more) {
        await Sync.updateOne(
          { _id: job._id },
          { $set: { state: "completed" } },
        );
        return;
      }
      if (!data.pagination_key || data.pagination_key === cursor)
        throw Error("Invalid provider cursor");
      cursor = data.pagination_key;
      await Sync.updateOne({ _id: job._id }, { $set: { cursor } });
    }
    throw Error("Sync page limit reached");
  } catch {
    await Sync.updateOne(
      { _id: job._id },
      {
        $set: {
          state: "failed",
          error: "Provider reconciliation incomplete; retry range",
        },
      },
    );
  }
}

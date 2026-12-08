import { Call, Contact, Lead } from "../models/index.ts";
import { env } from "../config/env.ts";
import { seal, unseal, sha } from "../security/crypto.ts";
import {
  classify,
  merge,
  phone,
  type Envelope,
  type Snapshot,
} from "../services/call-domain.ts";
export async function applyEvent(e: Envelope) {
  const providerCallId = String(e.call.call_id);
  for (let tries = 0; tries < 12; tries++) {
    const old = await Call.findOne({
      provider: "retell",
      providerCallId,
    }).lean();
    const snap = merge(
      old
        ? unseal<Snapshot>(old.snapshot!, env.DATA_ENCRYPTION_KEY)
        : undefined,
      e,
      env.TRANSCRIPT_ENABLED,
    );
    const derived = classify(
      snap,
      env.RETELL_ALLOWED_AGENT_IDS,
      env.RETELL_ALLOWED_PHONE_NUMBERS,
    );
    const effective = old?.override?.category
      ? {
          category: old.override.category,
          qualification: old.override.qualification,
        }
      : {};
    const patch = {
      ...derived,
      ...effective,
      snapshot: seal(snap, env.DATA_ENCRYPTION_KEY),
    };
    let saved;
    if (old) {
      saved = await Call.findOneAndUpdate(
        { _id: old._id, revision: old.revision },
        { $set: patch, $inc: { revision: 1 } },
        { new: true },
      );
      if (!saved) continue;
    } else {
      try {
        saved = await Call.create({
          provider: "retell",
          providerCallId,
          ...patch,
        });
      } catch (err: any) {
        if (err.code === 11000) continue;
        throw err;
      }
    }
    // Intentionally only a strongly identified caller can auto-create an opportunity.
    const a = snap.analysis;
    const confirmed =
      a.phone_confirmed === true ? phone(a.customer_phone) : null;
    const identityPhone = confirmed ?? derived.caller;
    if (
      saved.eligible &&
      saved.qualification === "Qualified" &&
      !derived.simulation &&
      identityPhone
    ) {
      const identity = sha(identityPhone);
      const name =
        typeof a.customer_name === "string" ? a.customer_name : undefined;
      const email =
        typeof a.customer_email === "string" ? a.customer_email : undefined;
      const service =
        typeof a.service_category === "string"
          ? a.service_category
          : "Unspecified";
      const contact = await Contact.findOneAndUpdate(
        { identity },
        {
          $setOnInsert: {
            identity,
            phone: identityPhone,
            name,
            email,
            firstSeen: new Date(),
          },
          $max: { lastSeen: derived.startAt ?? new Date() },
        },
        { upsert: true, new: true },
      );
      const opportunityKey = sha(
        `${contact.id}:${service.trim().toLowerCase()}`,
      );
      const lead = await Lead.findOneAndUpdate(
        { opportunityKey },
        {
          $setOnInsert: {
            contactId: contact.id,
            name,
            phone: identityPhone,
            email,
            service,
            details: a.project_details,
            source: "Retell",
            stage: "New Lead",
          },
          $addToSet: { callIds: providerCallId },
        },
        { upsert: true, new: true },
      );
      await Call.updateOne({ _id: saved._id }, { $set: { leadId: lead.id } });
    }
    return saved;
  }
  throw Error("Concurrent call update exhausted");
}

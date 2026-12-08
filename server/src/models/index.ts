import mongoose, { Schema } from "mongoose";
const S = Schema;
const mixed = S.Types.Mixed;
const opts = { timestamps: true, versionKey: false } as const;
const call = new S(
  {
    provider: { type: String, default: "retell" },
    providerCallId: { type: String, required: true },
    snapshot: { type: String, required: true },
    revision: { type: Number, default: 0 },
    eligible: Boolean,
    connected: Boolean,
    category: String,
    qualification: String,
    simulation: Boolean,
    caller: String,
    destination: String,
    agentId: String,
    startAt: Date,
    endAt: Date,
    durationMs: Number,
    status: String,
    sentiment: String,
    analyzed: Boolean,
    override: { category: String, qualification: String },
    leadId: String,
  },
  opts,
);
call.index({ provider: 1, providerCallId: 1 }, { unique: true });
call.index({ eligible: 1, startAt: -1 });
call.index({ eligible: 1, category: 1, startAt: -1 });
call.index({ caller: 1, startAt: -1 });
call.index({ agentId: 1, startAt: -1 });
const event = new S(
  {
    key: { type: String, unique: true, required: true },
    source: String,
    kind: String,
    callId: String,
    payload: String,
    state: { type: String, default: "pending" },
    attempts: { type: Number, default: 0 },
    duplicates: { type: Number, default: 0 },
    nextAt: { type: Date, default: Date.now },
    leaseUntil: Date,
    leaseToken: String,
    error: String,
    processedAt: Date,
  },
  opts,
);
event.index({ state: 1, nextAt: 1 });
const nonce = new S({
  key: { type: String, unique: true },
  digest: String,
  expiresAt: { type: Date, index: { expires: 0 } },
});
const user = new S(
  {
    email: { type: String, unique: true, required: true },
    name: String,
    password: { type: String, select: false },
    role: {
      type: String,
      enum: ["super_admin", "admin", "manager", "sales", "viewer"],
      required: true,
    },
    active: { type: Boolean, default: true },
    mfaSecret: { type: String, select: false },
    lastTotp: { type: Number, default: 0 },
    sessionVersion: { type: Number, default: 0 },
  },
  opts,
);
const contact = new S(
  {
    identity: { type: String, unique: true },
    name: String,
    phone: String,
    email: String,
    company: String,
    notes: String,
    consent: Boolean,
    doNotContact: { type: Boolean, default: false },
    firstSeen: Date,
    lastSeen: Date,
  },
  opts,
);
const lead = new S(
  {
    opportunityKey: { type: String, unique: true },
    contactId: String,
    name: String,
    phone: String,
    email: String,
    service: String,
    details: String,
    stage: { type: String, default: "New Lead" },
    assignedTo: String,
    callIds: [String],
    notes: String,
    value: Number,
    currency: String,
    source: String,
  },
  opts,
);
lead.index({ stage: 1, assignedTo: 1 });
const follow = new S(
  {
    leadId: String,
    title: String,
    dueAt: Date,
    assignedTo: String,
    completed: { type: Boolean, default: false },
  },
  opts,
);
follow.index({ completed: 1, dueAt: 1 });
const audit = new S({ actor: String, action: String, resource: String }, opts);
audit.index({ createdAt: -1 });
const sync = new S(
  {
    state: String,
    from: Date,
    to: Date,
    cursor: String,
    processed: { type: Number, default: 0 },
    error: String,
    leaseUntil: Date,
  },
  opts,
);
const setting = new S(
  { key: { type: String, unique: true }, value: mixed },
  opts,
);
export const Call = mongoose.model("Call", call),
  Event = mongoose.model("WebhookEvent", event),
  Nonce = mongoose.model("Nonce", nonce),
  User = mongoose.model("User", user),
  Contact = mongoose.model("Contact", contact),
  Lead = mongoose.model("Lead", lead),
  FollowUp = mongoose.model("FollowUp", follow),
  Audit = mongoose.model("AuditLog", audit),
  Sync = mongoose.model("SyncJob", sync),
  Setting = mongoose.model("ApplicationSetting", setting);
export async function ensureIndexes() {
  await Promise.all(
    [
      Call,
      Event,
      Nonce,
      User,
      Contact,
      Lead,
      FollowUp,
      Audit,
      Sync,
      Setting,
    ].map((m) => m.init()),
  );
}

export type EventKind = "call_started" | "call_ended" | "call_analyzed";
export type Envelope = { event: EventKind; call: Record<string, unknown> };
export const fields = [
  "customer_name",
  "customer_email",
  "customer_phone",
  "phone_confirmed",
  "service_category",
  "project_details",
  "customer_address",
  "approximate_area",
  "preferred_time",
  "email_followup_consent",
  "appointment_requested",
  "use_incoming_number",
  "is_sales_call",
  "is_potential_customer",
  "call_category",
  "is_demo_test",
  "customer_intent",
  "qualification_reason",
  "followup_required",
  "objections",
  "lead_temperature",
  "customer_company",
  "flooring_project",
  "qualification_status",
  "appointment_confirmed",
  "call_summary",
] as const;
export const categories = [
  "Potential Customer",
  "General Inquiry",
  "Existing Customer",
  "Demo / Test Call",
  "Sales Solicitation",
  "Spam",
  "Other",
  "Unclassified",
] as const;
export const stages = [
  "New Lead",
  "Contacted",
  "Follow-up Required",
  "Meeting Scheduled",
  "Proposal Sent",
  "Negotiation",
  "Won",
  "Lost",
  "Archived",
] as const;
export type Snapshot = {
  providerCallId: string;
  rank: number;
  fields: Record<string, unknown>;
  ranks: Record<string, number>;
  analysis: Record<string, unknown>;
  analysisRanks: Record<string, number>;
  startedEvidence: boolean;
  analyzed: boolean;
};
const present = (v: unknown) =>
  v !== undefined &&
  v !== null &&
  v !== "" &&
  (!Array.isArray(v) || v.length > 0);
const obj = (x: unknown): Record<string, unknown> =>
  x && typeof x === "object" && !Array.isArray(x)
    ? (x as Record<string, unknown>)
    : {};
export const phone = (x: unknown) =>
  typeof x === "string" && /^\+[1-9]\d{7,14}$/.test(x.replace(/[\s().-]/g, ""))
    ? x.replace(/[\s().-]/g, "")
    : null;
export function merge(
  old: Snapshot | undefined,
  e: Envelope,
  transcripts = false,
): Snapshot {
  const c = e.call;
  const rank = { call_started: 1, call_ended: 2, call_analyzed: 3 }[e.event];
  const s: Snapshot = old
    ? structuredClone(old)
    : {
        providerCallId: String(c.call_id),
        rank: 0,
        fields: {},
        ranks: {},
        analysis: {},
        analysisRanks: {},
        startedEvidence: false,
        analyzed: false,
      };
  s.rank = Math.max(s.rank, rank);
  for (const k of [
    "agent_id",
    "agent_name",
    "call_type",
    "direction",
    "from_number",
    "to_number",
    "call_status",
    "start_timestamp",
    "end_timestamp",
    "duration_ms",
    "disconnection_reason",
    ...(transcripts ? ["transcript"] : []),
  ]) {
    const v = c[k];
    if (present(v) && rank >= (s.ranks[k] ?? 0)) {
      s.fields[k] = v;
      s.ranks[k] = rank;
    }
  }
  s.startedEvidence ||=
    e.event === "call_started" || c.call_status === "ongoing";
  const a = obj(c.call_analysis);
  const custom = obj(a.custom_analysis_data);
  for (const k of fields) {
    const v = custom[k];
    if (
      present(v) &&
      (typeof v === "string" ||
        typeof v === "boolean" ||
        typeof v === "number" ||
        (k === "objections" &&
          Array.isArray(v) &&
          v.every((x) => typeof x === "string"))) &&
      rank >= (s.analysisRanks[k] ?? 0)
    ) {
      s.analysis[k] = v;
      s.analysisRanks[k] = rank;
    }
  }
  for (const k of [
    "call_summary",
    "user_sentiment",
    "call_successful",
    "in_voicemail",
  ]) {
    if (present(a[k]) && rank >= (s.analysisRanks[k] ?? 0)) {
      s.analysis[k] = a[k];
      s.analysisRanks[k] = rank;
    }
  }
  s.analyzed ||= Object.keys(a).length > 0;
  return s;
}
export function classify(s: Snapshot, agents: string[], numbers: string[]) {
  const f = s.fields,
    a = s.analysis;
  const status = String(f.call_status ?? "");
  const failed = [
    "dial_failed",
    "dial_no_answer",
    "dial_busy",
    "invalid_destination",
    "voicemail_reached",
    "registered_call_timeout",
  ].includes(String(f.disconnection_reason));
  const connected =
    !failed &&
    status !== "not_connected" &&
    (s.startedEvidence ||
      ((status === "ended" || status === "error") &&
        typeof f.start_timestamp === "number" &&
        typeof f.duration_ms === "number" &&
        f.duration_ms > 0));
  const eligible =
    connected &&
    f.call_type === "phone_call" &&
    f.direction === "inbound" &&
    agents.includes(String(f.agent_id)) &&
    numbers.includes(phone(f.to_number) ?? "");
  const cat = String(a.call_category ?? "")
    .toLowerCase()
    .replace(/[_-]/g, " ");
  const simulation =
    a.is_demo_test === true || /\b(demo|test|simulat)/.test(cat);
  let category: string = "Unclassified";
  let qualification = "Pending Analysis";
  if (s.analyzed) {
    if (simulation) category = "Demo / Test Call";
    else if (
      a.is_sales_call === true ||
      /sales|solicitation|marketing/.test(cat)
    )
      category = "Sales Solicitation";
    else if (/spam/.test(cat)) category = "Spam";
    else if (/existing/.test(cat)) category = "Existing Customer";
    else if (a.is_potential_customer === true || /potential customer/.test(cat))
      category = "Potential Customer";
    else if (/general|inquiry|enquiry/.test(cat)) category = "General Inquiry";
    else if (cat === "other") category = "Other";
    qualification =
      category === "Potential Customer" &&
      a.is_demo_test === false &&
      a.is_potential_customer === true &&
      a.is_sales_call === false &&
      typeof a.customer_intent === "string" &&
      a.customer_intent.trim() &&
      Boolean(a.service_category || a.project_details)
        ? "Qualified"
        : category === "Potential Customer" || category === "Unclassified"
          ? "Needs Review"
          : "Unqualified";
  }
  const duration =
    typeof f.duration_ms === "number" && f.duration_ms >= 0
      ? f.duration_ms
      : null;
  return {
    eligible,
    connected,
    category,
    qualification,
    simulation,
    caller: phone(f.from_number),
    destination: phone(f.to_number),
    agentId: String(f.agent_id ?? ""),
    startAt:
      typeof f.start_timestamp === "number"
        ? new Date(f.start_timestamp)
        : null,
    endAt:
      typeof f.end_timestamp === "number" ? new Date(f.end_timestamp) : null,
    durationMs: duration,
    status,
    sentiment: typeof a.user_sentiment === "string" ? a.user_sentiment : null,
    analyzed: s.analyzed,
  };
}

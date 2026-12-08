import { DateTime } from "luxon";
import { Call, Lead, FollowUp } from "../models/index.ts";
import { env } from "../config/env.ts";
export function range(
  key: string,
  from?: string,
  to?: string,
  zone = env.APP_TIMEZONE,
) {
  const n = DateTime.now().setZone(zone);
  let a = n.startOf("day"),
    b = a.plus({ days: 1 });
  switch (key) {
    case "yesterday":
      a = a.minus({ days: 1 });
      b = b.minus({ days: 1 });
      break;
    case "week":
      a = n.startOf("week");
      b = a.plus({ weeks: 1 });
      break;
    case "lastweek":
      a = n.startOf("week").minus({ weeks: 1 });
      b = a.plus({ weeks: 1 });
      break;
    case "month":
      a = n.startOf("month");
      b = a.plus({ months: 1 });
      break;
    case "lastmonth":
      a = n.startOf("month").minus({ months: 1 });
      b = a.plus({ months: 1 });
      break;
    case "7d":
      a = a.minus({ days: 6 });
      break;
    case "30d":
      a = a.minus({ days: 29 });
      break;
    case "90d":
      a = a.minus({ days: 89 });
      break;
    case "year":
      a = n.startOf("year");
      b = a.plus({ years: 1 });
      break;
    case "all":
      a = DateTime.fromMillis(0, { zone });
      break;
    case "custom":
      a = DateTime.fromISO(from ?? "", { zone }).startOf("day");
      b = DateTime.fromISO(to ?? "", { zone })
        .startOf("day")
        .plus({ days: 1 });
      break;
  }
  if (!a.isValid || !b.isValid || a >= b)
    throw Object.assign(Error("Invalid date range"), { status: 400 });
  return { startAt: { $gte: a.toJSDate(), $lt: b.toJSDate() } };
}
export async function overview(key: string, from?: string, to?: string) {
  const r = range(key, from, to);
  const match = { eligible: true, ...r };
  const [metrics, trend, classes, sentiment, periods, leadCount, followups] =
    await Promise.all([
      Call.aggregate([
        { $match: match },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            potential: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$category", "Potential Customer"] },
                      { $eq: ["$simulation", false] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            qualifiedCalls: {
              $sum: { $cond: [{ $eq: ["$qualification", "Qualified"] }, 1, 0] },
            },
            pending: { $sum: { $cond: [{ $eq: ["$analyzed", false] }, 1, 0] } },
            active: {
              $sum: { $cond: [{ $eq: ["$status", "ongoing"] }, 1, 0] },
            },
            duration: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$status", "ended"] },
                      { $isNumber: "$durationMs" },
                    ],
                  },
                  "$durationMs",
                  0,
                ],
              },
            },
            average: {
              $avg: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$status", "ended"] },
                      { $isNumber: "$durationMs" },
                    ],
                  },
                  "$durationMs",
                  null,
                ],
              },
            },
          },
        },
        { $project: { _id: 0 } },
      ]),
      Call.aggregate([
        { $match: match },
        {
          $group: {
            _id: {
              $dateToString: {
                date: "$startAt",
                format: "%Y-%m-%d",
                timezone: env.APP_TIMEZONE,
              },
            },
            calls: { $sum: 1 },
            qualified: {
              $sum: { $cond: [{ $eq: ["$qualification", "Qualified"] }, 1, 0] },
            },
            potential: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$category", "Potential Customer"] },
                      { $eq: ["$simulation", false] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            duration: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$status", "ended"] },
                      { $isNumber: "$durationMs" },
                    ],
                  },
                  "$durationMs",
                  0,
                ],
              },
            },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      Call.aggregate([
        { $match: match },
        { $group: { _id: "$category", count: { $sum: 1 } } },
      ]),
      Call.aggregate([
        { $match: match },
        { $group: { _id: "$sentiment", count: { $sum: 1 } } },
      ]),
      Promise.all(
        ["today", "yesterday", "week", "month", "all"].map(async (k) => [
          k,
          await Call.countDocuments({ eligible: true, ...range(k) }),
        ]),
      ),
      Lead.countDocuments({ stage: { $ne: "Archived" } }),
      FollowUp.countDocuments({ completed: false }),
    ]);
  const identities = await Call.aggregate([
    { $match: { ...match, caller: { $type: "string" } } },
    { $group: { _id: "$caller", n: { $sum: 1 } } },
    {
      $group: {
        _id: null,
        unique: { $sum: 1 },
        returning: { $sum: { $cond: [{ $gt: ["$n", 1] }, 1, 0] } },
      },
    },
  ]);
  return {
    metrics: {
      total: 0,
      potential: 0,
      qualifiedCalls: 0,
      pending: 0,
      active: 0,
      duration: 0,
      average: null,
      ...metrics[0],
      unique: identities[0]?.unique ?? 0,
      returning: identities[0]?.returning ?? 0,
      leadCount,
      followups,
    },
    daily: [...trend].reverse(),
    trend,
    classes,
    sentiment,
    periods: Object.fromEntries(periods),
    timezone: env.APP_TIMEZONE,
  };
}

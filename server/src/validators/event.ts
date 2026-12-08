import { z } from "zod";
const time = z.number().int().min(0).max(8640000000000000).nullish();
export const envelope = z.object({
  event: z.enum(["call_started", "call_ended", "call_analyzed"]),
  call: z.object({
    call_id: z.string().regex(/^[\w-]{1,200}$/),
    agent_id: z.string().max(200).nullish(),
    agent_name: z.string().max(300).nullish(),
    call_type: z.string().max(50).nullish(),
    direction: z.string().max(30).nullish(),
    from_number: z.string().max(80).nullish(),
    to_number: z.string().max(80).nullish(),
    call_status: z.string().max(50).nullish(),
    start_timestamp: time,
    end_timestamp: time,
    duration_ms: z.number().int().min(0).max(864000000).nullish(),
    disconnection_reason: z.string().max(200).nullish(),
    transcript: z.string().max(1000000).nullish(),
    call_analysis: z
      .object({
        call_summary: z.string().max(50000).nullish(),
        user_sentiment: z.string().max(100).nullish(),
        call_successful: z.boolean().nullish(),
        in_voicemail: z.boolean().nullish(),
        custom_analysis_data: z
          .record(
            z.string(),
            z.union([
              z.string().max(50000),
              z.boolean(),
              z.number().finite(),
              z.array(z.string().max(4000)).max(100),
              z.null(),
            ]),
          )
          .nullish(),
      })
      .nullish(),
  }),
});

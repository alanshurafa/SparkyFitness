import { z } from 'zod';
import { optionalDateSchema, withDayNote } from './common.js';

/** Longest span one call checks, in days. */
export const SAFETY_FLAGS_MAX_DAYS = 92;
export const SAFETY_FLAGS_DEFAULT_DAYS = 14;

export const safetyFlagsSchema = z
  .object({
    start_date: optionalDateSchema.describe(
      withDayNote(
        `First day (YYYY-MM-DD). Defaults to ${SAFETY_FLAGS_DEFAULT_DAYS} days ending on end_date.`
      )
    ),
    end_date: optionalDateSchema.describe(
      withDayNote('Last day (YYYY-MM-DD). Defaults to today.')
    ),
  })
  .strict();

export type SafetyFlagsInput = z.infer<typeof safetyFlagsSchema>;

// Flat shape published to the LLM as `inputSchema`.
export const safetyFlagsInput = z.object({
  start_date: z
    .string()
    .optional()
    .describe(
      withDayNote(
        `First day (YYYY-MM-DD). Defaults to ${SAFETY_FLAGS_DEFAULT_DAYS} days ending on end_date`
      )
    ),
  end_date: z
    .string()
    .optional()
    .describe(withDayNote('Last day (YYYY-MM-DD). Defaults to today')),
});

import { tool } from 'ai';
import { z } from 'zod';
import { log } from '../../config/logging.js';
import activitySamplesService from '../../services/activitySamplesService.js';
import { ERRORS, formatZodError, toolError } from './errors.js';
import { normalizeDayKeywords } from './dates.js';
import { dateSchema } from './schemas/common.js';

export const activitySamplesInput = z.object({
  exercise_entry_id: z
    .string()
    .optional()
    .describe(
      'The exercise entry id (from the exercise diary). Takes precedence over date.'
    ),
  date: dateSchema
    .optional()
    .describe(
      'Day of the activity (YYYY-MM-DD or "today"/"yesterday"), used when no entry id is given.'
    ),
  exercise_name: z
    .string()
    .optional()
    .describe(
      'Optional name filter used with date, e.g. "treadmill" or "run". Case-insensitive substring.'
    ),
});

export const activitySamplesSchema = activitySamplesInput
  .strict()
  .refine((a) => Boolean(a.exercise_entry_id) || Boolean(a.date), {
    message:
      'Provide exercise_entry_id, or date (optionally with exercise_name).',
  });

function formatLocal(iso: string, tz: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
      timeZoneName: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function buildActivitySamplesTools(userId: string, tz: string) {
  return {
    sparky_get_activity_samples: tool({
      description: `Per-sample heart rate and speed for one synced activity (e.g. a Garmin run or treadmill session), summarized minute by minute: for each minute the average and max heart rate, average speed in mph and the sample count, plus the activity's start time and overall averages. Read-only.

Identify the activity by exercise_entry_id (from the exercise diary), or by date plus an optional exercise_name filter. If a date has several activities with samples, the tool lists them so you can call again with the entry id.`,
      inputSchema: activitySamplesInput,
      execute: async (rawArgs) => {
        const parsed = activitySamplesSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) return formatZodError(parsed.error);
        const args = parsed.data;
        try {
          const lookup = await activitySamplesService.getActivitySamples(
            userId,
            args
          );
          if (lookup.kind === 'not_found') {
            return args.exercise_entry_id
              ? ERRORS.NOT_FOUND('Exercise entry', args.exercise_entry_id)
              : toolError(
                  'NOT_FOUND',
                  `No activity with per-sample data on ${args.date}${args.exercise_name ? ` matching "${args.exercise_name}"` : ''}.`,
                  'Check the exercise diary for that day; only synced activities (e.g. Garmin) carry samples.'
                );
          }
          if (lookup.kind === 'ambiguous') {
            return {
              message:
                'Several activities with samples match. Call again with one exercise_entry_id.',
              candidates: lookup.candidates.map((c) => ({
                exercise_entry_id: c.id,
                exercise_name: c.exercise_name,
                entry_date: c.entry_date,
                entry_time: c.entry_time,
                source: c.source,
                duration_minutes: c.duration_minutes,
              })),
            };
          }
          const { entry, sample_source, summary } = lookup.result;
          if (!summary) {
            return {
              entry,
              sample_source,
              message: 'This entry has no per-sample heart rate or speed data.',
            };
          }
          return {
            entry,
            sample_source,
            start_time: formatLocal(summary.start_time_utc, tz),
            ...summary,
          };
        } catch (error) {
          log('error', '[Activity Samples Tool] Error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}

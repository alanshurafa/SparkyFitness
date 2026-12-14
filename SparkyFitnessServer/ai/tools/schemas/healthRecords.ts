import { z } from 'zod';
import { flagSchema, optionalDateSchema, withDayNote } from './common.js';

export const LAB_RESULTS_ACTIONS = [
  'latest',
  'history',
  'list_markers',
] as const;

const offsetSchema = z.coerce
  .number()
  .int()
  .min(0)
  .optional()
  .describe('Where to continue a long list: the next_offset of the last call.');

const markerSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .describe(
    'The lab marker to read: a name as list_markers gives it ("LDL Cholesterol", "HbA1c"), a built-in key ("ldl") or a common alias ("a1c"). Case does not matter.'
  );

export const labResultsSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('latest'),
      out_of_range_only: flagSchema.describe(
        'true returns only results outside their own reference range.'
      ),
      offset: offsetSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('history'),
      marker: markerSchema,
      start_date: optionalDateSchema.describe(
        withDayNote('First day to include (YYYY-MM-DD). Defaults to all time.')
      ),
      end_date: optionalDateSchema.describe(
        withDayNote('Last day to include (YYYY-MM-DD). Defaults to today.')
      ),
      offset: offsetSchema,
    })
    .strict(),
  z
    .object({ action: z.literal('list_markers'), offset: offsetSchema })
    .strict(),
]);

export type LabResultsInput = z.infer<typeof labResultsSchema>;

// Flat shape published to the LLM as `inputSchema`.
export const labResultsInput = z.object({
  action: z
    .enum(LAB_RESULTS_ACTIONS)
    .optional()
    .describe(
      'latest (default): the most recent result of every marker. history: every result of one marker, newest first. list_markers: the markers that have results, with how many and over which dates.'
    ),
  marker: z
    .string()
    .optional()
    .describe(
      'For history: marker name, built-in key or alias, any case. Giving a marker without an action means history.'
    ),
  start_date: z
    .string()
    .optional()
    .describe(withDayNote('For history: first day (YYYY-MM-DD)')),
  end_date: z
    .string()
    .optional()
    .describe(withDayNote('For history: last day (YYYY-MM-DD)')),
  out_of_range_only: z
    .union([z.boolean(), z.string()])
    .optional()
    .describe('For latest: only results outside their reference range.'),
  offset: z.coerce
    .number()
    .optional()
    .describe('Continue a long list from the next_offset of the last call.'),
});

export const GLUCOSE_SUMMARY_ACTIONS = ['summary', 'daily', 'hourly'] as const;

/** Longest span one call reads, per action, in days. */
export const GLUCOSE_MAX_DAYS = { summary: 366, daily: 92, hourly: 92 };
export const GLUCOSE_DEFAULT_DAYS = 14;

const targetSchema = z.coerce
  .number()
  .min(40)
  .max(400)
  .optional()
  .describe(
    'Target range bound in mg/dL, whatever the display unit. Defaults: 70 and 180.'
  );

const glucoseWindow = {
  start_date: optionalDateSchema.describe(
    withDayNote(
      `First day (YYYY-MM-DD). Defaults to ${GLUCOSE_DEFAULT_DAYS} days ending on end_date.`
    )
  ),
  end_date: optionalDateSchema.describe(
    withDayNote('Last day (YYYY-MM-DD). Defaults to today.')
  ),
  target_low_mg_dl: targetSchema,
  target_high_mg_dl: targetSchema,
};

export const glucoseSummarySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('summary'), ...glucoseWindow }).strict(),
  z.object({ action: z.literal('daily'), ...glucoseWindow }).strict(),
  z.object({ action: z.literal('hourly'), ...glucoseWindow }).strict(),
]);

export type GlucoseSummaryInput = z.infer<typeof glucoseSummarySchema>;

// Flat shape published to the LLM as `inputSchema`.
export const glucoseSummaryInput = z.object({
  action: z
    .enum(GLUCOSE_SUMMARY_ACTIONS)
    .optional()
    .describe(
      'summary (default): one set of figures for the whole span. daily: the same figures per day. hourly: the average by hour of day across the span.'
    ),
  start_date: z
    .string()
    .optional()
    .describe(
      withDayNote(
        `First day (YYYY-MM-DD). Defaults to ${GLUCOSE_DEFAULT_DAYS} days ending on end_date`
      )
    ),
  end_date: z
    .string()
    .optional()
    .describe(withDayNote('Last day (YYYY-MM-DD). Defaults to today')),
  target_low_mg_dl: z.coerce.number().optional(),
  target_high_mg_dl: z.coerce.number().optional(),
});

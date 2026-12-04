import { tool } from 'ai';
import { z } from 'zod';
import { utcToLocalDateTimeInput } from '@workspace/shared';
import { log } from '../../config/logging.js';
import {
  MAX_LOOKBACK_DAYS,
  syncGarminNow,
  type GarminDayFigures,
  type GarminLiveSyncResult,
} from '../../services/garminLiveSyncService.js';
import { normalizeDayKeywords } from './dates.js';
import {
  ERRORS,
  formatZodError,
  isPermissionDenied,
  toolError,
} from './errors.js';
import { optionalDateSchema, withDayNote } from './schemas/common.js';

const garminSyncSchema = z
  .object({
    date: optionalDateSchema.describe(
      withDayNote('One day to sync: YYYY-MM-DD, today or yesterday')
    ),
    start_date: optionalDateSchema.describe(
      withDayNote(
        `First day of a window to sync, at most ${MAX_LOOKBACK_DAYS} days before today`
      )
    ),
    end_date: optionalDateSchema.describe(
      withDayNote('Last day of the window. Defaults to today')
    ),
    check_only: z
      .boolean()
      .optional()
      .describe('Report what Sparky holds without syncing.'),
  })
  .strict();

type Outcome = GarminLiveSyncResult['outcome'];

const OUTCOME_TEXT: Record<Outcome, string> = {
  synced: 'Synced with Garmin Connect just now.',
  synced_with_errors:
    'Synced with Garmin Connect, but part of the sync failed. The figures below are what Sparky holds now.',
  still_running:
    'The Garmin sync is still running in the background. Call again with check_only: true in a minute.',
  already_running:
    'A Garmin sync for this account is already running. Call again with check_only: true in a minute.',
  recently_synced:
    'Garmin was synced or tried in the last 5 minutes, so no new sync was started.',
  check_only: 'No sync requested.',
  not_connected: 'Garmin is not connected for this account.',
  out_of_window: `Only today and the ${MAX_LOOKBACK_DAYS} days before it can be synced from here. Use the Garmin sync in the app for older days.`,
};

function localTime(instant: Date | null, tz: string): string {
  return instant
    ? utcToLocalDateTimeInput(instant.toISOString(), tz).replace('T', ' ')
    : 'never';
}

function figure(value: number | null): string {
  return value === null ? 'none' : String(Math.round(value));
}

function dayLine(
  day: GarminDayFigures,
  before: GarminDayFigures | undefined
): string {
  const change = (key: 'activeCaloriesEntry' | 'steps' | 'totalCalories') =>
    before && before[key] !== day[key]
      ? `${figure(before[key])} -> ${figure(day[key])}`
      : figure(day[key]);
  const workouts =
    before && before.workouts !== day.workouts
      ? `${before.workouts} -> ${day.workouts}`
      : String(day.workouts);
  return `- ${day.date}: Active Calories entry (kcal) ${change('activeCaloriesEntry')}; steps ${change('steps')}; total calories (kcal) ${change('totalCalories')}; workouts ${workouts}`;
}

export function formatGarminSyncResult(
  result: GarminLiveSyncResult,
  tz: string
): string {
  if (!('before' in result)) return OUTCOME_TEXT[result.outcome];

  const { before, after, today, startDate, endDate } = result;
  const current = after ?? before;
  const lines = [
    `# Garmin sync (${startDate === endDate ? startDate : `${startDate} to ${endDate}`})`,
    OUTCOME_TEXT[result.outcome],
    `Last successful Garmin sync: ${localTime(current.lastSyncAt, tz)}`,
    ...current.days.map((day) =>
      dayLine(
        day,
        after && before.days.find((earlier) => earlier.date === day.date)
      )
    ),
  ];
  const openDay = current.days.find((day) => day.date === today);
  if (openDay?.totalCapturedAt) {
    lines.push(
      `Today's total calories run up to ${localTime(openDay.totalCapturedAt, tz)} (the watch's last upload to Garmin Connect). If the watch has recorded more since, sync it in the Garmin Connect app first.`
    );
  }
  if (result.serviceUnreachable) {
    lines.push('The Garmin service could not be reached.');
  } else if (result.failedPhases && result.failedPhases.length > 0) {
    lines.push(`Failed parts: ${result.failedPhases.join(', ')}.`);
  }
  lines.push(
    'The "Active Calories entry" is Garmin\'s whole-day figure in the exercise diary, not a workout.'
  );
  return lines.join('\n');
}

export function buildGarminSyncTools(userId: string, tz: string) {
  return {
    sparky_sync_garmin: tool({
      description: `Sync Garmin Connect into SparkyFitness now instead of waiting for the next scheduled sync, and report Garmin's figures before and after: the whole-day Active Calories entry, steps, total calories and workout count per day, plus when Garmin last synced. Use it when today's burned calories, steps or Garmin workouts matter and may be out of date, or when the user says SparkyFitness is behind Garmin. Defaults to today; reaches back at most ${MAX_LOOKBACK_DAYS} days. Runs the same sync as the app's Garmin sync button, and starts none within 5 minutes of the last one. Waits up to 50 seconds; a longer sync continues in the background. check_only: true only reports.`,
      inputSchema: garminSyncSchema,
      execute: async (rawArgs) => {
        const parsed = garminSyncSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) return formatZodError(parsed.error);
        const { date, start_date, end_date, check_only } = parsed.data;
        try {
          const result = await syncGarminNow(userId, {
            startDate: start_date ?? date,
            endDate: end_date ?? date,
            checkOnly: check_only,
          });
          return formatGarminSyncResult(result, tz);
        } catch (error) {
          log('error', '[Garmin Sync Tool] sparky_sync_garmin error:', error);
          if (isPermissionDenied(error)) return ERRORS.NOT_ALLOWED();
          return toolError(
            'SYNC_FAILED',
            'The Garmin sync did not finish.',
            'Tell the user; they can run the Garmin sync in the app.'
          );
        }
      },
    }),
  };
}

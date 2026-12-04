import { tool } from 'ai';
import { z } from 'zod';
import { log } from '../../config/logging.js';
import garminLiveSyncService, {
  MAX_LOOKBACK_DAYS,
  type GarminDaySnapshot,
  type GarminFreshness,
  type GarminLiveSyncResult,
} from '../../services/garminLiveSyncService.js';
import { ERRORS, formatZodError } from './errors.js';
import { normalizeDayKeywords } from './dates.js';
import { optionalDateSchema } from './schemas/common.js';

export const garminSyncInput = z.object({
  date: optionalDateSchema.describe(
    'Day to pull (YYYY-MM-DD, "today" or "yesterday"). Defaults to today.'
  ),
  start_date: optionalDateSchema.describe(
    `First day of a short window to pull. At most ${MAX_LOOKBACK_DAYS} days before today.`
  ),
  end_date: optionalDateSchema.describe(
    'Last day of the window. Defaults to today.'
  ),
  check_only: z
    .boolean()
    .optional()
    .describe(
      'true: report when Garmin last synced and what Sparky holds, without pulling.'
    ),
});

const garminSyncSchema = garminSyncInput.strict();

function formatLocal(iso: string | null, tz: string): string {
  if (!iso) return 'never';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function fmt(n: number | null): string {
  return n === null ? '—' : String(Math.round(n));
}

function dayLine(
  day: GarminDaySnapshot,
  before: GarminDaySnapshot | undefined,
  tz: string
): string {
  const arrow = (b: number | null | undefined, a: number | null) =>
    before && b !== a ? `${fmt(b ?? null)} → ${fmt(a)}` : fmt(a);
  return (
    `- ${day.date}: Active Calories entry ${arrow(before?.active_calories_entry, day.active_calories_entry)} kcal` +
    ` · steps ${arrow(before?.daily_steps, day.daily_steps)}` +
    ` · Garmin total ${arrow(before?.daily_total_calories, day.daily_total_calories)} kcal` +
    ` · Garmin activities ${arrow(before?.garmin_activities, day.garmin_activities)}` +
    ` · daily row updated ${formatLocal(day.daily_updated_at, tz)}`
  );
}

function freshnessBlock(
  title: string,
  f: GarminFreshness,
  tz: string,
  before?: GarminFreshness
): string {
  const lines = f.days.map((d) =>
    dayLine(
      d,
      before?.days.find((b) => b.date === d.date),
      tz
    )
  );
  return `${title}\nLast successful Garmin sync: ${formatLocal(f.last_sync_at, tz)}\n${lines.join('\n')}`;
}

const OUTCOME_TEXT: Record<GarminLiveSyncResult['outcome'], string> = {
  out_of_window: `That date is outside the window: only today and the ${MAX_LOOKBACK_DAYS} days before it can be pulled from here, so no pull was started.`,
  synced: 'Pulled fresh data from Garmin Connect.',
  synced_with_errors:
    'Pulled from Garmin Connect, but some parts failed (see errors). Figures below are what Sparky holds now.',
  still_running:
    'The Garmin pull is still running in the background. Call again with check_only: true in a minute to see the result.',
  already_running:
    'A Garmin sync for this account is already running (scheduled or from the app). Call again with check_only: true in a minute.',
  throttled:
    'Garmin synced in the last 5 minutes, so no new pull. Figures below are current as of that sync.',
  not_connected: 'Garmin is not connected for this account.',
  check_only: 'No pull requested; current figures below.',
};

export function formatGarminSyncResult(
  r: GarminLiveSyncResult,
  tz: string
): string {
  if (r.outcome === 'out_of_window') return OUTCOME_TEXT[r.outcome];
  const parts = [
    `# Garmin sync (${r.start_date}${r.end_date !== r.start_date ? ` to ${r.end_date}` : ''})`,
    OUTCOME_TEXT[r.outcome] + (r.seconds !== null ? ` (${r.seconds} s)` : ''),
  ];
  if (r.after) {
    parts.push(
      freshnessBlock(
        'Garmin figures in Sparky (before → after):',
        r.after,
        tz,
        r.before
      )
    );
    parts.push(
      r.changed_days.length > 0
        ? `Changed: ${r.changed_days.join(', ')}.`
        : 'Nothing changed. If Garmin Connect on the phone shows a higher figure than this, the pull did not see it; otherwise the watch has not uploaded to Garmin Connect since the last pull (open Garmin Connect on the phone to sync the watch, then call this again).'
    );
  } else {
    parts.push(freshnessBlock('Garmin figures in Sparky:', r.before, tz));
  }
  if (r.phase_errors.length > 0) {
    parts.push(`Errors:\n${r.phase_errors.map((e) => `- ${e}`).join('\n')}`);
  }
  parts.push(
    'The "Active Calories entry" is the whole-day Garmin row in the exercise diary; workouts logged by hand are inside it, so do not add them on top.'
  );
  return parts.join('\n\n');
}

export function buildGarminSyncTools(userId: string, tz: string) {
  return {
    sparky_sync_garmin: tool({
      description: `Pull the latest data from Garmin Connect into Sparky now, instead of waiting for the hourly sync, and report what changed. Use it when today's burned calories, steps or Garmin workouts matter and may be behind (the hourly sync can be up to an hour old), or when the user says Sparky looks behind Garmin. It skips the pull if Garmin synced in the last 5 minutes.

Defaults to today. A short window (start_date/end_date) can reach back at most ${MAX_LOOKBACK_DAYS} days. Waits up to about 50 seconds; a longer pull keeps running in the background. Shows each day's Garmin whole-day Active Calories entry, steps, Garmin total calories and Garmin activity count before and after, plus when Garmin last synced. check_only: true reports those figures without pulling. Writes only Garmin-synced data, exactly as the app's Garmin Sync button does.`,
      inputSchema: garminSyncInput,
      execute: async (rawArgs) => {
        const parsed = garminSyncSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        const { date, start_date, end_date, check_only } = parsed.data;
        try {
          const result = await garminLiveSyncService.syncGarminNow(userId, {
            startDate: start_date ?? date ?? null,
            endDate: end_date ?? date ?? null,
            checkOnly: check_only === true,
          });
          return formatGarminSyncResult(result, tz);
        } catch (error) {
          log('error', '[Garmin Sync Tool] sparky_sync_garmin error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}

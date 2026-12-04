import { addDays, localDateToDay, todayInZone } from '@workspace/shared';
import { log } from '../config/logging.js';
import exerciseEntryDb from '../models/exerciseEntry.js';
import externalProviderRepository from '../models/externalProviderRepository.js';
import { getDailyHealthMetrics } from '../models/genericHealthRepository.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import { recordGarminManualSync } from './garminLastSync.js';
import garminService from './garminService.js';
import {
  GARMIN_SCHEDULED_SYNC_LOOKBACK_DAYS,
  getGarminSyncPhaseErrors,
  isGarminServiceUnreachable,
} from './garminSyncResult.js';
import { startProviderSync } from './providerSyncClaim.js';

/**
 * On-demand Garmin sync for the chat and MCP tools.
 *
 * It runs the same manual sync as the app's Sync button, limited to the window
 * the scheduled sync already re-requests, so a chat call can never rewrite
 * older days. Each call reports Garmin's figures before and after, so the
 * caller can tell "Sparky was behind" from "Garmin has nothing newer".
 */
export const MAX_LOOKBACK_DAYS = GARMIN_SCHEDULED_SYNC_LOOKBACK_DAYS;
/** How long a call waits before answering "still running". */
export const SYNC_WAIT_MS = 50_000;
/**
 * No new pull this soon after a successful sync or an earlier call: each pull
 * is a full three-phase Garmin sync, and a chat can ask many times a minute.
 */
export const MIN_INTERVAL_MS = 5 * 60_000;

export interface GarminDayFigures {
  date: string;
  /** The whole-day "Active Calories" diary entry, in kcal. */
  activeCaloriesEntry: number | null;
  totalCalories: number | null;
  /** How far Garmin's total runs; the watch's last upload for an open day. */
  totalCapturedAt: Date | null;
  steps: number | null;
  /** Other Garmin diary items, one per workout session or standalone entry. */
  workouts: number;
}

export interface GarminSnapshot {
  lastSyncAt: Date | null;
  days: GarminDayFigures[];
}

export type GarminLiveSyncResult =
  | { outcome: 'out_of_window' | 'not_connected' }
  | {
      outcome:
        | 'synced'
        | 'synced_with_errors'
        | 'still_running'
        | 'already_running'
        | 'recently_synced'
        | 'check_only';
      startDate: string;
      endDate: string;
      today: string;
      before: GarminSnapshot;
      after?: GarminSnapshot;
      failedPhases?: string[];
      serviceUnreachable?: boolean;
    };

// When this process last started a pull for a user. Covers a pull that failed
// or is still running, neither of which moves last_sync_at.
const lastStartedAt = new Map<string, number>();

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  const parsed = new Date(value as string | Date);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

// pg returns DATE columns as local-midnight Date objects.
function toDay(value: unknown): string {
  return value instanceof Date ? localDateToDay(value) : String(value);
}

/**
 * The days a call may sync: the request cut to
 * [today - MAX_LOOKBACK_DAYS, today], or null when all of it is older.
 */
export function resolveGarminWindow(
  today: string,
  startDate?: string,
  endDate?: string
): { startDate: string; endDate: string } | null {
  const earliest = addDays(today, -MAX_LOOKBACK_DAYS);
  let start = startDate ?? endDate ?? today;
  let end = endDate ?? today;
  if (start > end) [start, end] = [end, start];
  if (end < earliest) return null;
  if (start < earliest) start = earliest;
  if (end > today) end = today;
  if (start > end) start = end;
  return { startDate: start, endDate: end };
}

/** The caller's own active Garmin connection, if any. */
async function findConnection(userId: string) {
  const provider =
    await externalProviderRepository.getExternalDataProviderByUserIdAndProviderName(
      userId,
      'garmin'
    );
  return provider && provider.is_active && provider.user_id === userId
    ? provider
    : null;
}

/** Garmin's figures for each day of the window, as Sparky holds them now. */
async function readSnapshot(
  userId: string,
  startDate: string,
  endDate: string
): Promise<GarminSnapshot> {
  const [connection, metrics, diary] = await Promise.all([
    findConnection(userId),
    getDailyHealthMetrics(userId, userId, startDate, endDate),
    exerciseEntryDb.getExerciseDiaryRange(userId, startDate, endDate),
  ]);
  const entries = (diary.entries as Record<string, unknown>[]).filter(
    (entry) => entry.source === 'garmin'
  );
  const days: GarminDayFigures[] = [];
  for (let date = startDate; date <= endDate; date = addDays(date, 1)) {
    const daily = metrics.find(
      (row) =>
        row.source_provider === 'garmin' && toDay(row.entry_date) === date
    );
    let activeCaloriesEntry: number | null = null;
    const workouts = new Set<unknown>();
    for (const entry of entries) {
      if (toDay(entry.entry_date) !== date) continue;
      // The same shape upsertExerciseEntryData writes for the day's summary.
      if (
        entry.exercise_name === 'Active Calories' &&
        !entry.source_id &&
        !toNumber(entry.duration_minutes)
      ) {
        activeCaloriesEntry =
          (activeCaloriesEntry ?? 0) + (toNumber(entry.calories_burned) ?? 0);
      } else {
        workouts.add(entry.exercise_preset_entry_id ?? entry.id);
      }
    }
    days.push({
      date,
      activeCaloriesEntry,
      totalCalories: toNumber(daily?.total_calories),
      totalCapturedAt: toDate(daily?.total_calories_captured_at),
      steps: toNumber(daily?.total_steps),
      workouts: workouts.size,
    });
  }
  return { lastSyncAt: toDate(connection?.last_sync_at), days };
}

export async function syncGarminNow(
  userId: string,
  options: { startDate?: string; endDate?: string; checkOnly?: boolean } = {}
): Promise<GarminLiveSyncResult> {
  const today = todayInZone(await loadUserTimezone(userId));
  const window = resolveGarminWindow(today, options.startDate, options.endDate);
  if (!window) return { outcome: 'out_of_window' };
  if (!(await findConnection(userId))) return { outcome: 'not_connected' };

  const { startDate, endDate } = window;
  const before = await readSnapshot(userId, startDate, endDate);
  const base = { startDate, endDate, today, before };
  if (options.checkOnly) return { ...base, outcome: 'check_only' };

  const lastMs = Math.max(
    lastStartedAt.get(userId) ?? 0,
    before.lastSyncAt?.getTime() ?? 0
  );
  if (Date.now() - lastMs < MIN_INTERVAL_MS) {
    return { ...base, outcome: 'recently_synced' };
  }

  // The bookkeeping runs inside the claim, so shutdown waits for it even when
  // this call has already answered "still running".
  const started = await startProviderSync(
    { userId, providerType: 'garmin' },
    async () => {
      const result = await garminService.syncGarminData(
        userId,
        'manual',
        startDate,
        endDate
      );
      await recordGarminManualSync(userId, result);
      return result;
    }
  );
  if (!started) return { ...base, outcome: 'already_running' };
  lastStartedAt.set(userId, Date.now());

  // Logs a sync that fails after the wait is over, so it is never unhandled.
  started.running.catch((error: unknown) =>
    log(
      'warn',
      `[garminLiveSync] On-demand Garmin sync failed for user ${userId}: ${error instanceof Error ? error.message : String(error)}`
    )
  );

  let timer: NodeJS.Timeout | undefined;
  const waitedTooLong = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), SYNC_WAIT_MS);
  });
  try {
    const result = await Promise.race([started.running, waitedTooLong]);
    if (!result) return { ...base, outcome: 'still_running' };
    const failedPhases = getGarminSyncPhaseErrors(result);
    return {
      ...base,
      outcome: failedPhases.length === 0 ? 'synced' : 'synced_with_errors',
      after: await readSnapshot(userId, startDate, endDate),
      failedPhases,
      serviceUnreachable: isGarminServiceUnreachable(result),
    };
  } finally {
    clearTimeout(timer);
  }
}

import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import { todayInZone, addDays } from '@workspace/shared';
import garminService from './garminService.js';
import { getGarminSyncPhaseErrors } from './garminSyncResult.js';
import type { GarminSyncResult } from './garminSyncResult.js';
import externalProviderRepository from '../models/externalProviderRepository.js';
import { startProviderSync } from './providerSyncClaim.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';

/**
 * On-demand Garmin pull for chat and MCP clients.
 *
 * The hourly scheduled sync leaves the day's Garmin figures up to an hour
 * behind Garmin Connect, so a chat reading "how many calories have I burned
 * today?" right after a workout sees the previous pull. This runs the same
 * manual sync the app's Sync button runs, for a short recent window only, and
 * reports each day's Garmin figures before and after so the caller can tell a
 * stale Sparky from a watch that has not uploaded to Garmin Connect yet.
 *
 * The window is capped at MAX_LOOKBACK_DAYS before today: the scheduled sync
 * already re-pulls that window every hour, so an on-demand pull never touches
 * older days (a manual pull over old dates can overwrite imported weights).
 */
export const MAX_LOOKBACK_DAYS = 3;
/** How long the call waits for the sync before answering "still running". */
export const SYNC_WAIT_MS = 50_000;
/**
 * No pull when Garmin synced (on demand, from the app or on the hour) this
 * recently: the figures are already current and each pull is a full
 * three-phase Garmin sync, so repeated chat questions must not hammer Garmin.
 */
export const MIN_INTERVAL_MS = 5 * 60_000;

export interface GarminDaySnapshot {
  date: string;
  active_calories_entry: number | null;
  daily_active_calories: number | null;
  daily_total_calories: number | null;
  daily_steps: number | null;
  daily_updated_at: string | null;
  garmin_activities: number;
}

export interface GarminFreshness {
  connected: boolean;
  last_sync_at: string | null;
  days: GarminDaySnapshot[];
}

export type GarminLiveSyncOutcome =
  | 'synced'
  | 'synced_with_errors'
  | 'still_running'
  | 'already_running'
  | 'throttled'
  | 'not_connected'
  | 'check_only';

export interface GarminWindowResult {
  outcome: GarminLiveSyncOutcome;
  start_date: string;
  end_date: string;
  seconds: number | null;
  failed_phases: string[];
  phase_errors: string[];
  before: GarminFreshness;
  after: GarminFreshness | null;
  changed_days: string[];
}

/** 'out_of_window': every requested day is too old, so nothing was read. */
export type GarminLiveSyncResult =
  { outcome: 'out_of_window' } | GarminWindowResult;

const lastOnDemandSync = new Map<string, number>();

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const d = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function datesBetween(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end && out.length < 31; d = addDays(d, 1)) {
    out.push(d);
  }
  return out;
}

/** Garmin's figures for each day of the window as Sparky holds them now. */
export async function readGarminFreshness(
  userId: string,
  startDate: string,
  endDate: string
): Promise<GarminFreshness> {
  const client = await getClient(userId);
  try {
    const provider = await client.query(
      `SELECT last_sync_at FROM external_data_providers
       WHERE user_id = $1 AND provider_type = 'garmin'
       ORDER BY is_active DESC, updated_at DESC LIMIT 1`,
      [userId]
    );
    const entries = await client.query(
      `SELECT entry_date::text AS date,
              SUM(calories_burned) FILTER (
                WHERE exercise_name = 'Active Calories'
                  AND duration_minutes = 0 AND source_id IS NULL
              ) AS active_kcal,
              COUNT(*) FILTER (
                WHERE NOT (exercise_name = 'Active Calories'
                  AND duration_minutes = 0 AND source_id IS NULL)
              ) AS activities
       FROM exercise_entries
       WHERE user_id = $1 AND source = 'garmin'
         AND entry_date BETWEEN $2 AND $3
       GROUP BY entry_date`,
      [userId, startDate, endDate]
    );
    const daily = await client.query(
      `SELECT entry_date::text AS date, active_calories, total_calories,
              total_steps, updated_at
       FROM daily_health_metrics
       WHERE user_id = $1 AND source_provider = 'garmin'
         AND entry_date BETWEEN $2 AND $3`,
      [userId, startDate, endDate]
    );
    const byDateEntries = new Map(
      entries.rows.map((r: Record<string, unknown>) => [String(r.date), r])
    );
    const byDateDaily = new Map(
      daily.rows.map((r: Record<string, unknown>) => [String(r.date), r])
    );
    const days = datesBetween(startDate, endDate).map((date) => {
      const e = byDateEntries.get(date) as Record<string, unknown> | undefined;
      const m = byDateDaily.get(date) as Record<string, unknown> | undefined;
      return {
        date,
        active_calories_entry: toNumber(e?.active_kcal),
        daily_active_calories: toNumber(m?.active_calories),
        daily_total_calories: toNumber(m?.total_calories),
        daily_steps: toNumber(m?.total_steps),
        daily_updated_at: toIso(m?.updated_at),
        garmin_activities: toNumber(e?.activities) ?? 0,
      };
    });
    return {
      connected: provider.rows.length > 0,
      last_sync_at: toIso(provider.rows[0]?.last_sync_at),
      days,
    };
  } finally {
    client.release();
  }
}

/**
 * The days a call may sync: the request cut to
 * [today - MAX_LOOKBACK_DAYS, today], or null when all of it is older.
 */
export function resolveGarminWindow(
  today: string,
  startDate?: string | null,
  endDate?: string | null
): { startDate: string; endDate: string } | null {
  const earliest = addDays(today, -MAX_LOOKBACK_DAYS);
  let start = startDate || endDate || today;
  let end = endDate || today;
  if (start > end) [start, end] = [end, start];
  if (end < earliest) return null;
  if (start < earliest) start = earliest;
  if (end > today) end = today;
  if (start > end) start = end;
  return { startDate: start, endDate: end };
}

function summarizePhaseErrors(result: GarminSyncResult): string[] {
  const out: string[] = [];
  for (const [phase, value] of Object.entries(result ?? {})) {
    if (!value || typeof value !== 'object') continue;
    const v = value as Record<string, unknown>;
    if (typeof v.error === 'string') out.push(`${phase}: ${v.error}`);
    if (Array.isArray(v.partialErrors)) {
      for (const e of v.partialErrors) out.push(`${phase}: ${String(e)}`);
    }
  }
  return out.map((s) => (s.length > 300 ? `${s.slice(0, 300)}…` : s));
}

function changedDays(before: GarminFreshness, after: GarminFreshness) {
  return after.days
    .filter((a) => {
      const b = before.days.find((d) => d.date === a.date);
      return (
        !b ||
        b.active_calories_entry !== a.active_calories_entry ||
        b.daily_steps !== a.daily_steps ||
        b.daily_total_calories !== a.daily_total_calories ||
        b.garmin_activities !== a.garmin_activities
      );
    })
    .map((d) => d.date);
}

export async function syncGarminNow(
  userId: string,
  opts: {
    startDate?: string | null;
    endDate?: string | null;
    checkOnly?: boolean;
  } = {}
): Promise<GarminLiveSyncResult> {
  const today = todayInZone(await loadUserTimezone(userId));
  const window = resolveGarminWindow(today, opts.startDate, opts.endDate);
  if (!window) return { outcome: 'out_of_window' };
  const { startDate, endDate } = window;
  const before = await readGarminFreshness(userId, startDate, endDate);
  const base = {
    start_date: startDate,
    end_date: endDate,
    seconds: null,
    failed_phases: [] as string[],
    phase_errors: [] as string[],
    before,
    after: null,
    changed_days: [] as string[],
  };
  if (!before.connected) return { ...base, outcome: 'not_connected' };
  if (opts.checkOnly) return { ...base, outcome: 'check_only' };

  const lastSyncMs = before.last_sync_at
    ? Date.parse(before.last_sync_at)
    : NaN;
  const last = Math.max(
    lastOnDemandSync.get(userId) ?? 0,
    Number.isNaN(lastSyncMs) ? 0 : lastSyncMs
  );
  if (Date.now() - last < MIN_INTERVAL_MS) {
    return { ...base, outcome: 'throttled' };
  }

  const started = await startProviderSync(
    { userId, providerType: 'garmin' },
    () => garminService.syncGarminData(userId, 'manual', startDate, endDate)
  );
  if (!started) return { ...base, outcome: 'already_running' };
  lastOnDemandSync.set(userId, Date.now());

  const t0 = Date.now();
  // Same bookkeeping as the app's manual sync route: last_sync_at moves only
  // when every phase succeeded.
  const finish = started.running.then(async (result) => {
    const failed = getGarminSyncPhaseErrors(result);
    if (failed.length === 0) {
      const provider =
        await externalProviderRepository.getExternalDataProviderByUserIdAndProviderName(
          userId,
          'garmin'
        );
      if (provider) {
        await externalProviderRepository.updateProviderLastSync(
          provider.id,
          new Date()
        );
      }
    }
    return { result, failed };
  });
  // Keep a sync that outlives the wait from surfacing as an unhandled rejection.
  finish.catch((error: unknown) =>
    log(
      'warn',
      `[garminLiveSync] On-demand Garmin sync failed for user ${userId}: ${error instanceof Error ? error.message : String(error)}`
    )
  );

  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), SYNC_WAIT_MS);
  });
  try {
    const settled = await Promise.race([finish, timeout]);
    const seconds = Math.round((Date.now() - t0) / 100) / 10;
    if (settled === 'timeout') {
      return { ...base, seconds, outcome: 'still_running' };
    }
    const after = await readGarminFreshness(userId, startDate, endDate);
    return {
      ...base,
      seconds,
      outcome: settled.failed.length === 0 ? 'synced' : 'synced_with_errors',
      failed_phases: settled.failed,
      phase_errors: summarizePhaseErrors(settled.result),
      after,
      changed_days: changedDays(before, after),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export default { syncGarminNow, readGarminFreshness, resolveGarminWindow };

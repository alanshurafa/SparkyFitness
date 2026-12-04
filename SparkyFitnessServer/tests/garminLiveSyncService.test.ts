import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import exerciseEntryDb from '../models/exerciseEntry.js';
import externalProviderRepository from '../models/externalProviderRepository.js';
import { getDailyHealthMetrics } from '../models/genericHealthRepository.js';
import garminService from '../services/garminService.js';
import {
  MIN_INTERVAL_MS,
  resolveGarminWindow,
  SYNC_WAIT_MS,
  syncGarminNow,
} from '../services/garminLiveSyncService.js';
import { startProviderSync } from '../services/providerSyncClaim.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/exerciseEntry.js', () => ({
  default: { getExerciseDiaryRange: vi.fn() },
}));
vi.mock('../models/externalProviderRepository.js', () => ({
  default: {
    getExternalDataProviderByUserIdAndProviderName: vi.fn(),
    updateProviderLastSync: vi.fn(),
  },
}));
vi.mock('../models/genericHealthRepository.js', () => ({
  getDailyHealthMetrics: vi.fn(),
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));
vi.mock('../services/garminService.js', () => ({
  default: { syncGarminData: vi.fn() },
}));
vi.mock('../services/providerSyncClaim.js', () => ({
  startProviderSync: vi.fn(),
}));

const TODAY = '2030-01-10';
const NOW = new Date(`${TODAY}T18:00:00Z`);
const OK = { health: {}, activities: {}, nutrition: {} };

const provider = (overrides: Record<string, unknown> = {}) => ({
  id: 'provider-1',
  user_id: 'user-1',
  is_active: true,
  last_sync_at: new Date(NOW.getTime() - 60 * 60_000),
  ...overrides,
});

const summaryRow = (kcal: number) => ({
  id: 'summary',
  entry_date: TODAY,
  source: 'garmin',
  exercise_name: 'Active Calories',
  duration_minutes: '0',
  source_id: null,
  calories_burned: String(kcal),
});

// Each test uses its own user so the in-memory throttle does not carry over.
let userNumber = 0;
let userId = '';

function connect(overrides: Record<string, unknown> = {}) {
  vi.mocked(
    externalProviderRepository.getExternalDataProviderByUserIdAndProviderName
  ).mockResolvedValue(
    provider({ user_id: userId, ...overrides }) as unknown as Awaited<
      ReturnType<
        typeof externalProviderRepository.getExternalDataProviderByUserIdAndProviderName
      >
    >
  );
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.clearAllMocks();
  userId = `user-${(userNumber += 1)}`;
  connect();
  vi.mocked(getDailyHealthMetrics).mockResolvedValue([]);
  vi.mocked(exerciseEntryDb.getExerciseDiaryRange).mockResolvedValue({
    entries: [],
    sets: [],
  });
  vi.mocked(garminService.syncGarminData).mockResolvedValue(OK);
  vi.mocked(startProviderSync).mockImplementation(async (_target, sync) => ({
    running: sync(),
  }));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('resolveGarminWindow', () => {
  it.each([
    ['nothing given', undefined, undefined, TODAY, TODAY],
    ['one day', '2030-01-09', '2030-01-09', '2030-01-09', '2030-01-09'],
    ['a start only', '2030-01-08', undefined, '2030-01-08', TODAY],
    ['an old start', '2029-12-01', undefined, '2030-01-07', TODAY],
    ['reversed dates', TODAY, '2030-01-08', '2030-01-08', TODAY],
    ['a future day', '2030-02-01', '2030-02-01', TODAY, TODAY],
  ])('%s', (_name, start, end, startDate, endDate) => {
    expect(resolveGarminWindow(TODAY, start, end)).toEqual({
      startDate,
      endDate,
    });
  });

  it('refuses a request that lies wholly before the window', () => {
    expect(resolveGarminWindow(TODAY, '2029-12-01', '2029-12-01')).toBeNull();
  });
});

describe('syncGarminNow', () => {
  it('syncs the window, stamps last_sync_at and returns before and after', async () => {
    vi.mocked(getDailyHealthMetrics).mockResolvedValue([
      {
        entry_date: TODAY,
        source_provider: 'garmin',
        total_steps: 1000,
        total_calories: 1500,
        total_calories_captured_at: NOW,
      },
    ] as unknown as Awaited<ReturnType<typeof getDailyHealthMetrics>>);
    vi.mocked(exerciseEntryDb.getExerciseDiaryRange)
      .mockResolvedValueOnce({ entries: [summaryRow(100)], sets: [] })
      .mockResolvedValueOnce({
        entries: [
          summaryRow(250),
          {
            id: 'a',
            entry_date: TODAY,
            source: 'garmin',
            exercise_preset_entry_id: 'session-1',
          },
          {
            id: 'b',
            entry_date: TODAY,
            source: 'garmin',
            exercise_preset_entry_id: 'session-1',
          },
          { id: 'c', entry_date: TODAY, source: 'manual' },
        ],
        sets: [],
      });

    const result = await syncGarminNow(userId);

    expect(garminService.syncGarminData).toHaveBeenCalledWith(
      userId,
      'manual',
      TODAY,
      TODAY
    );
    expect(startProviderSync).toHaveBeenCalledWith(
      { userId, providerType: 'garmin' },
      expect.any(Function)
    );
    expect(
      externalProviderRepository.updateProviderLastSync
    ).toHaveBeenCalled();
    expect(result).toMatchObject({
      outcome: 'synced',
      before: {
        days: [
          {
            activeCaloriesEntry: 100,
            workouts: 0,
            steps: 1000,
            totalCalories: 1500,
            totalCapturedAt: NOW,
          },
        ],
      },
      after: { days: [{ activeCaloriesEntry: 250, workouts: 1 }] },
    });
  });

  it('reports failed phases and leaves last_sync_at alone', async () => {
    vi.mocked(garminService.syncGarminData).mockResolvedValue({
      ...OK,
      activities: { error: 'boom' },
    });

    const result = await syncGarminNow(userId);

    expect(result).toMatchObject({
      outcome: 'synced_with_errors',
      failedPhases: ['activities'],
      serviceUnreachable: false,
    });
    expect(
      externalProviderRepository.updateProviderLastSync
    ).not.toHaveBeenCalled();
  });

  it.each([
    ['no connection', null],
    ['an inactive connection', { is_active: false }],
    ["someone else's shared connection", { user_id: 'someone-else' }],
  ])('does not sync with %s', async (_name, overrides) => {
    if (overrides) connect(overrides);
    else
      vi.mocked(
        externalProviderRepository.getExternalDataProviderByUserIdAndProviderName
      ).mockResolvedValue(null);

    expect(await syncGarminNow(userId)).toEqual({ outcome: 'not_connected' });
    expect(startProviderSync).not.toHaveBeenCalled();
  });

  it('does not sync days older than the window', async () => {
    const result = await syncGarminNow(userId, {
      startDate: '2029-12-01',
      endDate: '2029-12-01',
    });

    expect(result).toEqual({ outcome: 'out_of_window' });
    expect(startProviderSync).not.toHaveBeenCalled();
  });

  it('only reports when check_only is set', async () => {
    const result = await syncGarminNow(userId, { checkOnly: true });

    expect(result.outcome).toBe('check_only');
    expect(startProviderSync).not.toHaveBeenCalled();
  });

  it('starts no sync soon after a successful one', async () => {
    connect({ last_sync_at: new Date(NOW.getTime() - MIN_INTERVAL_MS + 1000) });

    expect((await syncGarminNow(userId)).outcome).toBe('recently_synced');
    expect(startProviderSync).not.toHaveBeenCalled();
  });

  it('starts no second sync soon after a failed one', async () => {
    vi.mocked(garminService.syncGarminData).mockResolvedValue({
      ...OK,
      health: { error: 'boom' },
    });
    await syncGarminNow(userId);

    expect((await syncGarminNow(userId)).outcome).toBe('recently_synced');
    expect(startProviderSync).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(MIN_INTERVAL_MS);
    await syncGarminNow(userId);
    expect(startProviderSync).toHaveBeenCalledTimes(2);
  });

  it('says so when another sync holds the account', async () => {
    vi.mocked(startProviderSync).mockResolvedValue(null);

    expect((await syncGarminNow(userId)).outcome).toBe('already_running');
  });

  it('answers still_running after the wait and finishes the bookkeeping later', async () => {
    let finish: (value: typeof OK) => void = () => {};
    vi.mocked(garminService.syncGarminData).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );

    const pending = syncGarminNow(userId);
    await vi.advanceTimersByTimeAsync(SYNC_WAIT_MS);

    expect((await pending).outcome).toBe('still_running');
    expect(
      externalProviderRepository.updateProviderLastSync
    ).not.toHaveBeenCalled();
    finish(OK);
    await vi.advanceTimersByTimeAsync(0);
    expect(
      externalProviderRepository.updateProviderLastSync
    ).toHaveBeenCalled();
  });
});

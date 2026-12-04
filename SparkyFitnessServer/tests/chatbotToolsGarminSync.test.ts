import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isToolAvailableReadOnly } from '../ai/mcp/toolAccess.js';
import {
  buildGarminSyncTools,
  formatGarminSyncResult,
} from '../ai/tools/garminSyncTools.js';
import { OWN_ACCOUNT_ONLY_TOOLS } from '../ai/tools/ownAccountOnlyTools.js';
import {
  syncGarminNow,
  type GarminLiveSyncResult,
} from '../services/garminLiveSyncService.js';
import { toolOpts } from './helpers/toolExecutionOptions.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../services/garminLiveSyncService.js', () => ({
  MAX_LOOKBACK_DAYS: 3,
  syncGarminNow: vi.fn(),
}));

const tools = buildGarminSyncTools('user-1', 'America/New_York');
const run = (args: Record<string, unknown>) =>
  tools.sparky_sync_garmin.execute!(args, toolOpts) as Promise<string>;

const day = {
  date: '2030-01-10',
  activeCaloriesEntry: 100,
  totalCalories: 1500,
  totalCapturedAt: new Date('2030-01-10T17:00:00Z'),
  steps: 1000,
  workouts: 0,
};

const synced: GarminLiveSyncResult = {
  outcome: 'synced',
  startDate: '2030-01-10',
  endDate: '2030-01-10',
  today: '2030-01-10',
  before: { lastSyncAt: null, days: [day] },
  after: {
    lastSyncAt: new Date('2030-01-10T18:00:00Z'),
    days: [{ ...day, activeCaloriesEntry: 250, workouts: 1 }],
  },
  failedPhases: [],
  serviceUnreachable: false,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('sparky_sync_garmin', () => {
  it('is withheld from read-only API keys and from family accounts', () => {
    expect(isToolAvailableReadOnly('sparky_sync_garmin')).toBe(false);
    expect(OWN_ACCOUNT_ONLY_TOOLS.has('sparky_sync_garmin')).toBe(true);
  });

  it('passes one date as the whole window', async () => {
    vi.mocked(syncGarminNow).mockResolvedValue({ outcome: 'not_connected' });

    const result = await run({ date: '2030-01-09' });

    expect(syncGarminNow).toHaveBeenCalledWith('user-1', {
      startDate: '2030-01-09',
      endDate: '2030-01-09',
      checkOnly: undefined,
    });
    expect(result).toBe('Garmin is not connected for this account.');
  });

  it('rejects an unknown argument', async () => {
    expect(await run({ days: 30 })).toMatch(/^Error \[VALIDATION\]/);
    expect(syncGarminNow).not.toHaveBeenCalled();
  });

  it('turns a failed sync into a tool error', async () => {
    vi.mocked(syncGarminNow).mockRejectedValue(new Error('secret detail'));

    const result = await run({});

    expect(result).toMatch(/^Error \[SYNC_FAILED\]/);
    expect(result).not.toContain('secret detail');
  });
});

describe('formatGarminSyncResult', () => {
  it('shows what changed, with times in the user timezone', () => {
    const text = formatGarminSyncResult(synced, 'America/New_York');

    expect(text).toContain(
      '- 2030-01-10: Active Calories entry (kcal) 100 -> 250; steps 1000; total calories (kcal) 1500; workouts 0 -> 1'
    );
    expect(text).toContain('Last successful Garmin sync: 2030-01-10 13:00');
    expect(text).toContain("Today's total calories run up to 2030-01-10 12:00");
  });

  it('names the failed parts and nothing else about them', () => {
    const text = formatGarminSyncResult(
      { ...synced, outcome: 'synced_with_errors', failedPhases: ['health'] },
      'UTC'
    );

    expect(text).toContain('Failed parts: health.');
  });
});

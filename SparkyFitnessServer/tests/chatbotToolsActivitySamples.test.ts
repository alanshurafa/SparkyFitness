import { vi, beforeEach, describe, expect, it } from 'vitest';
import {
  samplesFromTrackPoints,
  summarizeSamplesByMinute,
} from '../services/activitySamplesService.js';
import { buildActivitySamplesTools } from '../ai/tools/activitySamplesTools.js';
import { MCP_TOOL_READ_ACCESS } from '../ai/mcp/toolAccess.js';
import { getExerciseEntryById } from '../models/exerciseEntry.js';
import { getActivityDetailsByEntryOrPresetId } from '../models/activityDetailsRepository.js';
import {
  findSampledExerciseEntriesByDate,
  getRawTrackPointsForExerciseEntry,
} from '../models/workoutTelemetryRepository.js';
import { toolOpts } from './helpers/toolExecutionOptions.js';

vi.mock('../models/exerciseEntry.js', () => ({
  getExerciseEntryById: vi.fn(),
  default: {},
}));
vi.mock('../models/activityDetailsRepository.js', () => ({
  getActivityDetailsByEntryOrPresetId: vi.fn(),
  default: {},
}));
vi.mock('../models/workoutTelemetryRepository.js', () => ({
  findSampledExerciseEntriesByDate: vi.fn(),
  getRawTrackPointsForExerciseEntry: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

const USER = 'user-1';
const T0 = Date.parse('2026-01-10T15:00:00.000Z');
const at = (sec: number) => new Date(T0 + sec * 1000).toISOString();
// 2.2352 m/s is exactly 5.0 mph.
const FIVE_MPH = 2.2352;

describe('summarizeSamplesByMinute', () => {
  it('returns null without samples', () => {
    expect(summarizeSamplesByMinute([])).toBeNull();
  });

  it('buckets by whole minutes from the first sample and converts to mph', () => {
    const samples = samplesFromTrackPoints([
      { t: at(0), lat: 0, lon: 0, hr: 100, speed: 1.0 },
      { t: at(30), lat: 0, lon: 0, hr: 110, speed: 1.2 },
      { t: at(60), lat: 0, lon: 0, hr: 140, speed: FIVE_MPH },
      { t: at(119), lat: 0, lon: 0, hr: 150, speed: FIVE_MPH },
      { t: at(185), lat: 0, lon: 0, hr: 120 },
    ]);
    const s = summarizeSamplesByMinute(samples)!;
    expect(s.start_time_utc).toBe('2026-01-10T15:00:00.000Z');
    expect(s.duration_seconds).toBe(185);
    expect(s.sample_count).toBe(5);
    expect(s.minutes).toEqual([
      {
        minute: 1,
        sample_count: 2,
        avg_hr: 105,
        max_hr: 110,
        avg_speed_mph: 2.5,
      },
      {
        minute: 2,
        sample_count: 2,
        avg_hr: 145,
        max_hr: 150,
        avg_speed_mph: 5,
      },
      // A minute with no samples (minute 3) is skipped, not zero-filled, and a
      // missing speed reading leaves the average null rather than 0.
      {
        minute: 4,
        sample_count: 1,
        avg_hr: 120,
        max_hr: 120,
        avg_speed_mph: null,
      },
    ]);
    expect(s.overall.max_hr).toBe(150);
    expect(s.overall.avg_hr).toBe(124);
    expect(s.overall.max_speed_mph).toBe(5);
  });

  it('sorts out-of-order samples and drops unparseable timestamps and zero HR', () => {
    const samples = samplesFromTrackPoints([
      { t: at(70), lat: 0, lon: 0, hr: 130 },
      { t: 'not-a-time', lat: 0, lon: 0, hr: 999 },
      { t: at(0), lat: 0, lon: 0, hr: 0, speed: 1 },
    ]);
    const s = summarizeSamplesByMinute(samples)!;
    expect(s.sample_count).toBe(2);
    expect(s.minutes[0]).toMatchObject({ minute: 1, avg_hr: null });
    expect(s.minutes[1]).toMatchObject({ minute: 2, avg_hr: 130 });
  });
});

describe('sparky_get_activity_samples', () => {
  const entryById = vi.mocked(getExerciseEntryById);
  const details = vi.mocked(getActivityDetailsByEntryOrPresetId);
  const byDate = vi.mocked(findSampledExerciseEntriesByDate);
  const points = vi.mocked(getRawTrackPointsForExerciseEntry);
  const run = (args: Record<string, unknown>) =>
    buildActivitySamplesTools(USER, 'America/New_York')
      .sparky_get_activity_samples.execute!(args as never, toolOpts);

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('is classified read-only for MCP', () => {
    expect(MCP_TOOL_READ_ACCESS.sparky_get_activity_samples).toBe('read');
  });

  it('summarizes stored trackpoints for an entry id', async () => {
    entryById.mockResolvedValue({
      id: 'e1',
      user_id: USER,
      exercise_name: 'Treadmill Running',
      entry_date: '2026-01-10',
      source: 'garmin',
    } as never);
    points.mockResolvedValue([
      { t: at(0), lat: 0, lon: 0, hr: 120, speed: FIVE_MPH },
      { t: at(1), lat: 0, lon: 0, hr: 122, speed: FIVE_MPH },
    ]);
    const out = (await run({ exercise_entry_id: 'e1' })) as Record<
      string,
      unknown
    >;
    expect(out.sample_source).toBe('stored_trackpoints');
    expect(out.start_time).toContain('10:00:00');
    expect(out.minutes).toEqual([
      {
        minute: 1,
        sample_count: 2,
        avg_hr: 121,
        max_hr: 122,
        avg_speed_mph: 5,
      },
    ]);
    expect(details).not.toHaveBeenCalled();
  });

  it('falls back to the raw Garmin payload when no trackpoints are stored', async () => {
    entryById.mockResolvedValue({ id: 'e2', user_id: USER } as never);
    points.mockResolvedValue(null);
    details.mockResolvedValue([
      {
        detail_type: 'full_activity_data',
        detail_data: {
          details: {
            metricDescriptors: [
              { key: 'directTimestamp', metricsIndex: 0 },
              { key: 'directHeartRate', metricsIndex: 1 },
              { key: 'directSpeed', metricsIndex: 2 },
            ],
            activityDetailMetrics: [
              { metrics: [T0, 130, FIVE_MPH] },
              { metrics: [T0 + 1000, 132, FIVE_MPH] },
            ],
          },
        },
      },
    ] as never);
    const out = (await run({ exercise_entry_id: 'e2' })) as Record<
      string,
      unknown
    >;
    expect(out.sample_source).toBe('raw_provider_details');
    expect((out.overall as Record<string, unknown>).avg_hr).toBe(131);
  });

  it("refuses another user's entry", async () => {
    entryById.mockResolvedValue({ id: 'e3', user_id: 'someone-else' } as never);
    const out = await run({ exercise_entry_id: 'e3' });
    expect(String(out)).toContain('NOT_FOUND');
    expect(points).not.toHaveBeenCalled();
  });

  it('lists candidates when a date matches several sampled activities', async () => {
    byDate.mockResolvedValue([
      {
        id: 'a',
        exercise_name: 'Walk',
        entry_date: '2026-01-10',
        entry_time: '08:00:00',
        source: 'garmin',
        duration_minutes: 20,
        has_points: true,
        has_raw_details: true,
      },
      {
        id: 'b',
        exercise_name: 'Run',
        entry_date: '2026-01-10',
        entry_time: '18:00:00',
        source: 'garmin',
        duration_minutes: 30,
        has_points: true,
        has_raw_details: true,
      },
    ]);
    const out = (await run({ date: '2026-01-10' })) as {
      candidates: unknown[];
    };
    expect(out.candidates).toHaveLength(2);
    expect(byDate).toHaveBeenCalledWith(USER, '2026-01-10', undefined);
  });

  it('requires an entry id or a date', async () => {
    const out = await run({ exercise_name: 'run' });
    expect(String(out)).toContain('exercise_entry_id');
  });
});

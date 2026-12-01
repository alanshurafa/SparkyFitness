// Read-only, minute-by-minute view of an activity's per-sample heart rate and
// speed (the data the workout page charts), for the chat and MCP tools.
//
// Samples come from the stored trackpoints (exercise_entry_gps_points). An
// entry synced before trackpoints were stored only has the raw provider dump,
// so that is parsed with the same Garmin extractor the sync uses.
import type { GpsTrackPoint } from '@workspace/shared';
import { getActivityDetailsByEntryOrPresetId } from '../models/activityDetailsRepository.js';
import { getExerciseEntryById } from '../models/exerciseEntry.js';
import {
  findSampledExerciseEntriesByDate,
  getRawTrackPointsForExerciseEntry,
  type SampledExerciseEntryRow,
} from '../models/workoutTelemetryRepository.js';
import {
  asRecord,
  extractGarminGpsPoints,
} from './garmin/garminTelemetryExtractors.js';

export const MPS_TO_MPH = 2.2369362920544;

export interface ActivitySample {
  timestampMs: number;
  heartRate: number | null;
  speedMps: number | null;
}

export interface MinuteSummary {
  /** 1-based: minute 1 covers the first 60 seconds after the first sample. */
  minute: number;
  sample_count: number;
  avg_hr: number | null;
  max_hr: number | null;
  avg_speed_mph: number | null;
}

export interface ActivitySamplesSummary {
  start_time_utc: string;
  end_time_utc: string;
  duration_seconds: number;
  sample_count: number;
  overall: {
    avg_hr: number | null;
    max_hr: number | null;
    avg_speed_mph: number | null;
    max_speed_mph: number | null;
  };
  minutes: MinuteSummary[];
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

function validHr(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function validSpeed(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function samplesFromTrackPoints(
  points: readonly GpsTrackPoint[]
): ActivitySample[] {
  return points.flatMap((p) => {
    const t = Date.parse(p.t);
    if (Number.isNaN(t)) return [];
    return [
      {
        timestampMs: t,
        heartRate: validHr(p.hr),
        speedMps: validSpeed(p.speed),
      },
    ];
  });
}

/**
 * Buckets samples into whole minutes from the first sample. Missing sensor
 * readings are left out of that minute's averages rather than counted as 0.
 * Returns null when no sample carries a timestamp.
 */
export function summarizeSamplesByMinute(
  rawSamples: readonly ActivitySample[]
): ActivitySamplesSummary | null {
  const samples = [...rawSamples]
    .filter((s) => Number.isFinite(s.timestampMs))
    .sort((a, b) => a.timestampMs - b.timestampMs);
  if (samples.length === 0) return null;

  const startMs = samples[0]!.timestampMs;
  const endMs = samples[samples.length - 1]!.timestampMs;

  interface Bucket {
    count: number;
    hrSum: number;
    hrN: number;
    hrMax: number | null;
    spSum: number;
    spN: number;
  }
  const buckets = new Map<number, Bucket>();
  let hrSum = 0;
  let hrN = 0;
  let hrMax: number | null = null;
  let spSum = 0;
  let spN = 0;
  let spMax: number | null = null;

  for (const s of samples) {
    const minute = Math.floor((s.timestampMs - startMs) / 60000) + 1;
    let b = buckets.get(minute);
    if (!b) {
      b = { count: 0, hrSum: 0, hrN: 0, hrMax: null, spSum: 0, spN: 0 };
      buckets.set(minute, b);
    }
    b.count += 1;
    if (s.heartRate !== null) {
      b.hrSum += s.heartRate;
      b.hrN += 1;
      b.hrMax = b.hrMax === null ? s.heartRate : Math.max(b.hrMax, s.heartRate);
      hrSum += s.heartRate;
      hrN += 1;
      hrMax = hrMax === null ? s.heartRate : Math.max(hrMax, s.heartRate);
    }
    if (s.speedMps !== null) {
      b.spSum += s.speedMps;
      b.spN += 1;
      spSum += s.speedMps;
      spN += 1;
      spMax = spMax === null ? s.speedMps : Math.max(spMax, s.speedMps);
    }
  }

  const minutes: MinuteSummary[] = [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([minute, b]) => ({
      minute,
      sample_count: b.count,
      avg_hr: b.hrN > 0 ? Math.round(b.hrSum / b.hrN) : null,
      max_hr: b.hrMax === null ? null : Math.round(b.hrMax),
      avg_speed_mph: b.spN > 0 ? round1((b.spSum / b.spN) * MPS_TO_MPH) : null,
    }));

  return {
    start_time_utc: new Date(startMs).toISOString(),
    end_time_utc: new Date(endMs).toISOString(),
    duration_seconds: Math.round((endMs - startMs) / 1000),
    sample_count: samples.length,
    overall: {
      avg_hr: hrN > 0 ? Math.round(hrSum / hrN) : null,
      max_hr: hrMax === null ? null : Math.round(hrMax),
      avg_speed_mph: spN > 0 ? round1((spSum / spN) * MPS_TO_MPH) : null,
      max_speed_mph: spMax === null ? null : round1(spMax * MPS_TO_MPH),
    },
    minutes,
  };
}

async function loadSamplesForEntry(
  userId: string,
  entryId: string
): Promise<{ samples: ActivitySample[]; sampleSource: string }> {
  const points = await getRawTrackPointsForExerciseEntry(entryId, userId);
  if (points && points.length > 0) {
    return {
      samples: samplesFromTrackPoints(points),
      sampleSource: 'stored_trackpoints',
    };
  }
  const details = (await getActivityDetailsByEntryOrPresetId(
    userId,
    // The repository's untyped defaults pin this parameter to null.
    entryId as unknown as null
  )) as { detail_type?: string; detail_data?: unknown }[];
  const raw = details.find((d) => d.detail_type === 'full_activity_data');
  const payload = asRecord(raw?.detail_data);
  if (payload) {
    const extracted = extractGarminGpsPoints(payload);
    if (extracted.length > 0) {
      return {
        samples: extracted.map((p) => ({
          timestampMs: p.timestampMs,
          heartRate: validHr(p.heart_rate_bpm),
          speedMps: validSpeed(p.speed_mps),
        })),
        sampleSource: 'raw_provider_details',
      };
    }
  }
  return { samples: [], sampleSource: 'none' };
}

export interface ActivitySamplesResult {
  entry: {
    id: string;
    exercise_name: string | null;
    entry_date: string | null;
    source: string | null;
  };
  sample_source: string;
  summary: ActivitySamplesSummary | null;
}

export type ActivitySamplesLookup =
  | { kind: 'found'; result: ActivitySamplesResult }
  | { kind: 'not_found' }
  | { kind: 'ambiguous'; candidates: SampledExerciseEntryRow[] };

function dateOnly(v: unknown): string | null {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'string') return v.slice(0, 10);
  return null;
}

async function getActivitySamplesForEntry(
  userId: string,
  entryId: string
): Promise<ActivitySamplesLookup> {
  const entry = (await getExerciseEntryById(entryId, userId)) as
    Record<string, unknown> | undefined;
  if (!entry || entry.user_id !== userId) return { kind: 'not_found' };
  const { samples, sampleSource } = await loadSamplesForEntry(userId, entryId);
  return {
    kind: 'found',
    result: {
      entry: {
        id: entryId,
        exercise_name: (entry.exercise_name as string | null) ?? null,
        entry_date: dateOnly(entry.entry_date),
        source: (entry.source as string | null) ?? null,
      },
      sample_source: sampleSource,
      summary: summarizeSamplesByMinute(samples),
    },
  };
}

/**
 * Looks an activity up by entry id, or by date plus an optional exercise name.
 * A date that matches several sampled activities returns them for the caller
 * to choose from rather than guessing.
 */
async function getActivitySamples(
  userId: string,
  params: { exercise_entry_id?: string; date?: string; exercise_name?: string }
): Promise<ActivitySamplesLookup> {
  if (params.exercise_entry_id) {
    return getActivitySamplesForEntry(userId, params.exercise_entry_id);
  }
  if (!params.date) return { kind: 'not_found' };
  const candidates = await findSampledExerciseEntriesByDate(
    userId,
    params.date,
    params.exercise_name
  );
  if (candidates.length === 0) return { kind: 'not_found' };
  if (candidates.length > 1) return { kind: 'ambiguous', candidates };
  return getActivitySamplesForEntry(userId, candidates[0]!.id);
}

export { getActivitySamples };
export default { getActivitySamples };

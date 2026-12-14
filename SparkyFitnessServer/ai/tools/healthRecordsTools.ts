import { tool } from 'ai';
import {
  BLOOD_GLUCOSE_MG_DL_PER_MMOL_L,
  addDays,
  compareDays,
  findLabMarkerPreset,
  instantHourMinute,
  isGlucoseUnit,
  labRangeStatus,
  todayInZone,
  LAB_MARKER_PRESETS,
  type GlucoseUnit,
  type LabResultResponse,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import { actorUserIdFor } from '../../db/poolManager.js';
import { getHealthMetricSamples } from '../../models/genericHealthRepository.js';
import {
  listLabMarkers,
  listLabResults,
  listLatestLabResults,
} from '../../models/labResultRepository.js';
import preferenceService from '../../services/preferenceService.js';
import { ERRORS, formatZodError } from './errors.js';
import { dayString, formatJsonResult } from './formatting.js';
import { normalizeActionArgs } from './dates.js';
import {
  GLUCOSE_DEFAULT_DAYS,
  GLUCOSE_MAX_DAYS,
  GLUCOSE_SUMMARY_ACTIONS,
  LAB_RESULTS_ACTIONS,
  glucoseSummaryInput,
  glucoseSummarySchema,
  labResultsInput,
  labResultsSchema,
  type GlucoseSummaryInput,
  type LabResultsInput,
} from './schemas/healthRecords.js';

const LAB_ACTIONS = [...LAB_RESULTS_ACTIONS];
const GLUCOSE_ACTIONS = [...GLUCOSE_SUMMARY_ACTIONS];

/** Every result the lab tables can hold for one user in a single read. */
const LAB_READ_LIMIT = 5000;
/** Characters of result lines per call, under the 8,000 a tool result may hold. */
const LAB_PAGE_CHARACTERS = 6000;

// ---------------------------------------------------------------------------
// Lab results
// ---------------------------------------------------------------------------

interface MarkerRef {
  name: string;
  markerKey?: string;
  markerId?: string;
}

const PRESET_NAME_BY_KEY = new Map(
  LAB_MARKER_PRESETS.map((preset) => [preset.key, preset.displayName])
);

export function markerNameOf(
  result: LabResultResponse,
  customNames: Map<string, string>
): string {
  if (result.marker_key) {
    return PRESET_NAME_BY_KEY.get(result.marker_key) ?? result.marker_key;
  }
  return (
    (result.custom_marker_id && customNames.get(result.custom_marker_id)) ||
    'Unknown marker'
  );
}

export function statusOf(result: LabResultResponse) {
  return result.value_numeric === null
    ? 'unknown'
    : labRangeStatus(
        result.value_numeric,
        result.ref_range_low,
        result.ref_range_high
      );
}

/** "4 to 5.6", "under 99", "over 40", or nothing when no range was stored. */
function rangeText(result: LabResultResponse): string | undefined {
  const { ref_range_low: low, ref_range_high: high } = result;
  if (low !== null && high !== null) return `${low} to ${high}`;
  if (high !== null) return `under ${high}`;
  if (low !== null) return `over ${low}`;
  return undefined;
}

/**
 * One result as one short line. A person can have a couple of hundred markers,
 * and one JSON object per result would run past the result size limit long
 * before the list ended.
 */
export function resultLine(result: LabResultResponse, name?: string): string {
  const value = result.value_numeric ?? result.value_text ?? '?';
  const range = rangeText(result);
  const status = statusOf(result);
  const tail = [
    result.entry_date,
    range ? `range ${range}` : 'no range stored',
    ...(status === 'low' || status === 'high' ? [status.toUpperCase()] : []),
  ].join('; ');
  const unit = result.unit ? ` ${result.unit}` : '';
  return `${name ? `${name}: ` : ''}${value}${unit} (${tail})`;
}

/**
 * The lines from `offset` that fit one result, and where the next call starts.
 * Sized by characters, not by count: marker names run from 3 to 120 characters.
 */
export function pageOfLines(lines: string[], offset: number) {
  const page: string[] = [];
  let used = 0;
  for (let i = offset; i < lines.length; i += 1) {
    const cost = lines[i]!.length + 3;
    if (page.length > 0 && used + cost > LAB_PAGE_CHARACTERS) break;
    page.push(lines[i]!);
    used += cost;
  }
  const next = offset + page.length;
  return {
    page,
    paging:
      next < lines.length
        ? {
            showing: `${offset + 1} to ${next} of ${lines.length}`,
            next_offset: next,
            note: `More follow: call again with offset=${next}.`,
          }
        : offset > 0
          ? { showing: `${offset + 1} to ${next} of ${lines.length}` }
          : {},
  };
}

export async function loadCustomNames(
  userId: string
): Promise<Map<string, string>> {
  const markers = await listLabMarkers(userId, actorUserIdFor(userId));
  return new Map(markers.map((marker) => [marker.id, marker.name]));
}

/**
 * The markers a typed name can mean. An exact name, key or alias wins alone;
 * otherwise every marker whose name contains the text, so the model can offer
 * the choice instead of guessing between "Glucose" and "Glucose (arterial)".
 */
function resolveMarker(
  text: string,
  customNames: Map<string, string>
): MarkerRef[] {
  const needle = text.trim().toLowerCase();
  const custom = [...customNames].map(([id, name]) => ({
    name,
    markerId: id,
  }));
  const exactCustom = custom.filter((m) => m.name.toLowerCase() === needle);
  if (exactCustom.length > 0) return exactCustom;
  const preset = findLabMarkerPreset(needle);
  if (preset) return [{ name: preset.displayName, markerKey: preset.key }];
  const presets = LAB_MARKER_PRESETS.filter(
    (p) =>
      p.displayName.toLowerCase().includes(needle) ||
      p.aliases.some((alias) => alias.includes(needle))
  ).map((p) => ({ name: p.displayName, markerKey: p.key }));
  return [
    ...presets,
    ...custom.filter((m) => m.name.toLowerCase().includes(needle)),
  ];
}

async function latestLabResults(
  userId: string,
  outOfRangeOnly: boolean,
  offset: number
) {
  const [results, customNames] = await Promise.all([
    listLatestLabResults(userId, actorUserIdFor(userId)),
    loadCustomNames(userId),
  ]);
  const named = results
    .map((result) => ({ result, name: markerNameOf(result, customNames) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const outOfRange = named.filter(({ result }) => {
    const status = statusOf(result);
    return status === 'low' || status === 'high';
  });
  const lines = (outOfRangeOnly ? outOfRange : named).map(({ result, name }) =>
    resultLine(result, name)
  );
  const { page, paging } = pageOfLines(lines, offset);
  return {
    markers_with_results: named.length,
    out_of_range: outOfRange.length,
    line_format: 'marker: value unit (date of that result; range; LOW or HIGH)',
    ...paging,
    results: page,
  };
}

async function labHistory(
  userId: string,
  args: Extract<LabResultsInput, { action: 'history' }>
) {
  const customNames = await loadCustomNames(userId);
  const matches = resolveMarker(args.marker, customNames);
  if (matches.length === 0) {
    return ERRORS.VALIDATION(
      `No lab marker matches '${args.marker}'. Call this tool with action list_markers to see the markers that have results.`
    );
  }
  // One read whatever the number of candidates: a loose word can match dozens
  // of markers, and a query apiece would take a connection apiece.
  const [single] = matches;
  const results = await listLabResults(
    userId,
    {
      ...(matches.length === 1
        ? { markerKey: single!.markerKey, markerId: single!.markerId }
        : {}),
      startDate: args.start_date,
      endDate: args.end_date,
      limit: LAB_READ_LIMIT,
    },
    actorUserIdFor(userId)
  );
  const withResults = matches
    .map((match) => ({
      match,
      results: results.filter((result) =>
        match.markerKey
          ? result.marker_key === match.markerKey
          : result.custom_marker_id === match.markerId
      ),
    }))
    .filter((h) => h.results.length > 0);
  if (withResults.length === 0) {
    return {
      marker: matches
        .slice(0, 5)
        .map((m) => m.name)
        .join(', '),
      results: [],
      note: 'No results for this marker in the dates asked for.',
    };
  }
  if (withResults.length > 1) {
    const { page, paging } = pageOfLines(
      withResults.map(
        (h) =>
          `${h.match.name}: ${h.results.length} result${h.results.length === 1 ? '' : 's'}, latest ${h.results[0]!.entry_date}`
      ),
      0
    );
    return {
      note: `'${args.marker}' matches ${withResults.length} markers. Ask which one is meant, then call again with its exact name.`,
      ...(paging.next_offset
        ? { showing: `the first ${page.length}; a longer word narrows it` }
        : {}),
      choices: page,
    };
  }
  const only = withResults[0]!;
  const lines = only.results.map((result) => resultLine(result));
  const { page, paging } = pageOfLines(lines, args.offset ?? 0);
  const labs = [
    ...new Set(only.results.map((r) => r.lab_name).filter(Boolean)),
  ];
  return {
    marker: only.match.name,
    count: lines.length,
    first_date: only.results[only.results.length - 1]!.entry_date,
    last_date: only.results[0]!.entry_date,
    ...(labs.length > 0 ? { labs: labs.slice(0, 5) } : {}),
    line_format: 'value unit (date; range; LOW or HIGH), newest first',
    ...paging,
    results: page,
  };
}

async function labMarkerList(userId: string, offset: number) {
  const [results, customNames] = await Promise.all([
    listLabResults(userId, { limit: LAB_READ_LIMIT }, actorUserIdFor(userId)),
    loadCustomNames(userId),
  ]);
  const byMarker = new Map<
    string,
    {
      marker: string;
      unit: string;
      results: number;
      first: string;
      last: string;
    }
  >();
  for (const result of results) {
    const name = markerNameOf(result, customNames);
    const seen = byMarker.get(name);
    if (!seen) {
      byMarker.set(name, {
        marker: name,
        unit: result.unit,
        results: 1,
        first: result.entry_date,
        last: result.entry_date,
      });
      continue;
    }
    seen.results += 1;
    if (result.entry_date < seen.first) seen.first = result.entry_date;
    if (result.entry_date > seen.last) seen.last = result.entry_date;
  }
  const markers = [...byMarker.values()].sort((a, b) =>
    a.marker.localeCompare(b.marker)
  );
  const { page, paging } = pageOfLines(
    markers.map(
      (m) =>
        `${m.marker}${m.unit ? ` (${m.unit})` : ''}: ${m.results} result${m.results === 1 ? '' : 's'}, ${m.first === m.last ? m.first : `${m.first} to ${m.last}`}`
    ),
    offset
  );
  return {
    marker_count: markers.length,
    result_count: results.length,
    ...(results.length >= LAB_READ_LIMIT
      ? { note: `Only the newest ${LAB_READ_LIMIT} results were counted.` }
      : {}),
    ...paging,
    markers: page,
  };
}

// ---------------------------------------------------------------------------
// Glucose
// ---------------------------------------------------------------------------

const DEFAULT_TARGET_LOW = 70;
const DEFAULT_TARGET_HIGH = 180;
const VERY_LOW = 54;
const VERY_HIGH = 250;
const DEFAULT_CADENCE_MINUTES = 5;

export interface Reading {
  day: string;
  ms: number;
  mgDl: number;
}

export interface GlucoseBucket {
  entry_date: unknown;
  source_provider?: string | null;
  samples: Array<{ t: string; mmol_l: number }>;
}

/**
 * One source per day. Two apps can both hold a day (the sensor's own app and a
 * phone health store that copies it); counting both would double every
 * reading, so the fuller one stands for the day.
 */
export function readingsByDay(buckets: GlucoseBucket[]) {
  const best = new Map<string, GlucoseBucket>();
  for (const bucket of buckets) {
    const day = dayString(bucket.entry_date);
    const held = best.get(day);
    if (!held || bucket.samples.length > held.samples.length) {
      best.set(day, bucket);
    }
  }
  const readings: Reading[] = [];
  const sources = new Set<string>();
  for (const [day, bucket] of best) {
    if (bucket.samples.length === 0) continue;
    if (bucket.source_provider) sources.add(bucket.source_provider);
    for (const sample of bucket.samples) {
      const ms = Date.parse(sample.t);
      const mmol = Number(sample.mmol_l);
      if (!Number.isFinite(ms) || !Number.isFinite(mmol)) continue;
      // Stored as mmol/L to four decimals, so a sensor's 70 mg/dL comes back
      // as 69.99993. Snapped to a hundredth, a reading on a range boundary
      // counts on the side its own number says.
      const mgDl =
        Math.round(mmol * BLOOD_GLUCOSE_MG_DL_PER_MMOL_L * 100) / 100;
      readings.push({ day, ms, mgDl });
    }
  }
  readings.sort((a, b) => a.ms - b.ms);
  return { readings, sources: [...sources].sort() };
}

/** Typical minutes between readings, from the data itself (5 for most sensors). */
export function cadenceMinutes(readings: Reading[]): number {
  const gaps: number[] = [];
  for (let i = 1; i < readings.length; i += 1) {
    const gap = (readings[i]!.ms - readings[i - 1]!.ms) / 60000;
    if (gap >= 0.5 && gap <= 30) gaps.push(gap);
  }
  if (gaps.length === 0) return DEFAULT_CADENCE_MINUTES;
  gaps.sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)]!;
  return Math.min(15, Math.max(1, Math.round(median)));
}

const percent = (part: number, whole: number) =>
  whole === 0 ? 0 : Math.round((part / whole) * 1000) / 10;

export function glucoseFigures(
  readings: Reading[],
  unit: GlucoseUnit,
  low: number,
  high: number
) {
  // The nudge keeps a value that is a half step only by float error (an
  // average of identical readings) on the same side as the readings themselves.
  const show = (mgDl: number) =>
    unit === 'mg/dL'
      ? Math.round(mgDl + 1e-6)
      : Math.round((mgDl / BLOOD_GLUCOSE_MG_DL_PER_MMOL_L) * 10 + 1e-6) / 10;
  const n = readings.length;
  if (n === 0) return { readings: 0 };
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  let inRange = 0;
  let below = 0;
  let veryLow = 0;
  let above = 0;
  let veryHigh = 0;
  for (const { mgDl } of readings) {
    sum += mgDl;
    if (mgDl < min) min = mgDl;
    if (mgDl > max) max = mgDl;
    if (mgDl < low) below += 1;
    else if (mgDl > high) above += 1;
    else inRange += 1;
    if (mgDl < VERY_LOW) veryLow += 1;
    if (mgDl > VERY_HIGH) veryHigh += 1;
  }
  const mean = sum / n;
  const variance =
    n > 1
      ? readings.reduce((acc, r) => acc + (r.mgDl - mean) ** 2, 0) / (n - 1)
      : 0;
  const sd = Math.sqrt(variance);
  return {
    readings: n,
    average: show(mean),
    lowest: show(min),
    highest: show(max),
    standard_deviation: show(sd),
    variability_cv_percent: percent(sd, mean),
    time_in_range_percent: percent(inRange, n),
    time_below_range_percent: percent(below, n),
    time_very_low_percent: percent(veryLow, n),
    time_above_range_percent: percent(above, n),
    time_very_high_percent: percent(veryHigh, n),
  };
}

/** The stored glucose readings of a span, one source per day, oldest first. */
export async function loadGlucoseReadings(
  userId: string,
  start: string,
  end: string
) {
  const buckets = (await getHealthMetricSamples(
    userId,
    actorUserIdFor(userId),
    'blood_glucose',
    start,
    end
  )) as GlucoseBucket[];
  return readingsByDay(buckets);
}

/**
 * The figures of a span with readings: wear, the range shares and the glucose
 * management indicator. Shared with the health summary so both report the
 * same numbers for the same days.
 */
export function glucoseSpanFigures(
  readings: Reading[],
  start: string,
  end: string,
  tz: string,
  unit: GlucoseUnit,
  low: number = DEFAULT_TARGET_LOW,
  high: number = DEFAULT_TARGET_HIGH
) {
  let days = 0;
  for (let day = start; compareDays(day, end) <= 0; day = addDays(day, 1)) {
    days += 1;
  }
  const cadence = cadenceMinutes(readings);
  // Today is only as long as the clock says, so a full sensor day so far is
  // not reported as half a day of gaps.
  const now = instantHourMinute(new Date(), tz);
  const minutesInSpan =
    end === todayInZone(tz)
      ? (days - 1) * 1440 + Math.max(cadence, now.hour * 60 + now.minute)
      : days * 1440;
  const mean = readings.reduce((acc, r) => acc + r.mgDl, 0) / readings.length;
  return {
    days_in_span: days,
    days_with_readings: new Set(readings.map((r) => r.day)).size,
    minutes_between_readings: cadence,
    sensor_coverage_percent: Math.min(
      100,
      percent(readings.length * cadence, minutesInSpan)
    ),
    ...glucoseFigures(readings, unit, low, high),
    // Glucose management indicator (Bergenstal 2018): an estimate of HbA1c
    // from the average, meant for 14 days or more of mostly complete wear.
    gmi_percent: Math.round((3.31 + 0.02392 * mean) * 10) / 10,
  };
}

async function glucoseReport(
  userId: string,
  tz: string,
  args: GlucoseSummaryInput
) {
  const today = todayInZone(tz);
  const askedEnd = args.end_date ?? today;
  const end = compareDays(askedEnd, today) > 0 ? today : askedEnd;
  const start = args.start_date ?? addDays(end, -(GLUCOSE_DEFAULT_DAYS - 1));
  if (compareDays(start, end) > 0) {
    return ERRORS.VALIDATION('start_date must not be after end_date.');
  }
  const maxDays = GLUCOSE_MAX_DAYS[args.action];
  if (compareDays(addDays(start, maxDays - 1), end) < 0) {
    return ERRORS.VALIDATION(
      `The ${args.action} action reads at most ${maxDays} days in one call. Ask for a shorter span, or several spans.`
    );
  }
  const low = args.target_low_mg_dl ?? DEFAULT_TARGET_LOW;
  const high = args.target_high_mg_dl ?? DEFAULT_TARGET_HIGH;
  if (low >= high) {
    return ERRORS.VALIDATION(
      'target_low_mg_dl must be below target_high_mg_dl.'
    );
  }

  const [{ readings, sources }, prefs] = await Promise.all([
    loadGlucoseReadings(userId, start, end),
    preferenceService
      .getUserPreferences(actorUserIdFor(userId), userId)
      .catch(() => null),
  ]);
  const prefUnit = (prefs as { default_glucose_unit?: unknown } | null)
    ?.default_glucose_unit;
  const unit: GlucoseUnit = isGlucoseUnit(prefUnit) ? prefUnit : 'mmol/L';

  const header = {
    start_date: start,
    end_date: end,
    unit,
    target_range_mg_dl: `${low} to ${high}`,
    very_low_below_mg_dl: VERY_LOW,
    very_high_above_mg_dl: VERY_HIGH,
  };
  if (readings.length === 0) {
    return {
      ...header,
      readings: 0,
      note: 'No glucose readings in these dates.',
    };
  }

  const summary = {
    ...header,
    sources,
    ...glucoseSpanFigures(readings, start, end, tz, unit, low, high),
  };

  if (args.action === 'summary') return summary;

  if (args.action === 'daily') {
    const byDay = new Map<string, Reading[]>();
    for (const reading of readings) {
      const list = byDay.get(reading.day);
      if (list) list.push(reading);
      else byDay.set(reading.day, [reading]);
    }
    return {
      ...summary,
      daily_columns: [
        'date',
        'readings',
        'average',
        'lowest',
        'highest',
        'in range %',
        'below range %',
        'above range %',
      ],
      daily: [...byDay.keys()].sort().map((day) => {
        const figures = glucoseFigures(byDay.get(day)!, unit, low, high);
        return [
          day,
          figures.readings,
          figures.average,
          figures.lowest,
          figures.highest,
          figures.time_in_range_percent,
          figures.time_below_range_percent,
          figures.time_above_range_percent,
        ];
      }),
    };
  }

  const byHour = new Map<number, Reading[]>();
  for (const reading of readings) {
    const { hour } = instantHourMinute(reading.ms, tz);
    const list = byHour.get(hour);
    if (list) list.push(reading);
    else byHour.set(hour, [reading]);
  }
  return {
    ...summary,
    hourly: [...byHour.keys()]
      .sort((a, b) => a - b)
      .map((hour) => {
        const figures = glucoseFigures(byHour.get(hour)!, unit, low, high);
        return {
          hour: `${String(hour).padStart(2, '0')}:00`,
          readings: figures.readings,
          average: figures.average,
          lowest: figures.lowest,
          highest: figures.highest,
          time_in_range_percent: figures.time_in_range_percent,
        };
      }),
  };
}

// ---------------------------------------------------------------------------

export function buildHealthRecordsTools(userId: string, tz: string) {
  return {
    sparky_get_lab_results: tool({
      description:
        'Reads the user\'s stored lab results (blood and urine tests entered by hand or imported from lab reports). Read-only. latest (default) gives the most recent result of every marker; history gives every result of one marker, newest first; list_markers gives the markers that have results, how many and over which dates. Results come one per line in the form line_format names: the value with its own unit, the day, and the reference range the report printed; LOW or HIGH is marked against that printed range only, and "no range stored" means the value was not compared, not that it is normal. A long list comes in parts: when next_offset is present, call again with that offset for the rest before saying anything is missing. Dates are the day the report gives for the draw. Report the figures and their trend as stored; do not diagnose, and leave treatment or medication decisions to the user\'s clinician.',
      inputSchema: labResultsInput,
      execute: async (rawArgs) => {
        const normalized = normalizeActionArgs(
          rawArgs as Record<string, unknown>,
          tz,
          LAB_ACTIONS,
          (args) => (args.marker ? 'history' : 'latest')
        );
        const parsed = labResultsSchema.safeParse(normalized);
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        const args: LabResultsInput = parsed.data;
        try {
          switch (args.action) {
            case 'latest':
              return formatJsonResult(
                await latestLabResults(
                  userId,
                  args.out_of_range_only === true,
                  args.offset ?? 0
                )
              );
            case 'history': {
              const result = await labHistory(userId, args);
              return typeof result === 'string'
                ? result
                : formatJsonResult(result);
            }
            case 'list_markers':
              return formatJsonResult(
                await labMarkerList(userId, args.offset ?? 0)
              );
            default:
              return ERRORS.INVALID_ACTION(
                String((args as LabResultsInput).action),
                LAB_ACTIONS
              );
          }
        } catch (error) {
          log('error', '[Lab Results Tool] Error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_get_glucose_summary: tool({
      description:
        "Summarizes the user's continuous glucose monitor (CGM) readings over a span of days. Read-only. summary (default, the last 14 days) gives the average, lowest and highest reading, variability, the share of readings in, below and above the target range, sensor coverage, and the glucose management indicator (gmi_percent, an estimate of HbA1c from the average glucose; it is not a lab HbA1c and is only meaningful with about 14 days or more of mostly complete wear, so check days_with_readings and sensor_coverage_percent before quoting it). daily gives one row per day in the order daily_columns names; hourly gives the average by hour of day. Glucose values come in the user's display unit, named in unit; the target range and the very-low and very-high cut-offs are always stated in mg/dL (70 to 180, 54 and 250 unless a target is passed). Percentages are shares of readings. Report the figures as measured; do not diagnose, and leave treatment or medication decisions to the user's clinician.",
      inputSchema: glucoseSummaryInput,
      execute: async (rawArgs) => {
        const normalized = normalizeActionArgs(
          rawArgs as Record<string, unknown>,
          tz,
          GLUCOSE_ACTIONS,
          () => 'summary'
        );
        const parsed = glucoseSummarySchema.safeParse(normalized);
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        const args: GlucoseSummaryInput = parsed.data;
        try {
          const result = await glucoseReport(userId, tz, args);
          return typeof result === 'string' ? result : formatJsonResult(result);
        } catch (error) {
          log('error', '[Glucose Summary Tool] Error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}

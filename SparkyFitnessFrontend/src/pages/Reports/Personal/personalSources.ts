/**
 * Where a reading came from. The server stores a free-text source with each
 * custom measurement; this turns it into a name a person recognises, and
 * gives each source in a chart its own marker so two sources never have to be
 * told apart by colour.
 */
import type { SeriesPoint } from './personalSeries';

/** A check-in value saved by hand, or whose source is unknown. */
export const CHECKIN_SOURCE = 'Sparky check-in';
export const CALCULATED_SOURCE = 'Calculated';
export const UNKNOWN_SOURCE = 'Source not recorded';

/** Stored source text, lower case, to the name shown. First match wins. */
const SOURCE_NAMES: [RegExp, string][] = [
  [/withings/, 'Withings'],
  [/garmin/, 'Garmin'],
  [/whoop/, 'WHOOP'],
  [/fitbit/, 'Fitbit'],
  [/oura/, 'Oura'],
  [/polar/, 'Polar'],
  [/strava/, 'Strava'],
  [/dexcom|clarity/, 'Dexcom CGM'],
  [/libre/, 'FreeStyle Libre'],
  [/nightscout/, 'Nightscout'],
  [/keto.?mojo/, 'Keto-Mojo'],
  [/kardia/, 'Kardia'],
  [/health.?connect|android/, 'Health Connect'],
  [/health.?kit|apple/, 'Apple Health'],
  [/google.?fit/, 'Google Fit'],
  [/clinic|mychart|epic|healthex|ehr/, 'Clinic records'],
  [/\blabs?\b/, 'Lab results'],
  [/\b(manual|user|web|ui)\b/, 'Entered by hand'],
  [/\b(mcp|assistant|chat)\b/, 'Logged by assistant'],
  [/cronometer/, 'Cronometer'],
  [/\b(import|csv|file)\b/, 'File import'],
];

/**
 * Names that say how a reading was entered, not what measured it. A source
 * read off the category's name is more telling than one of these.
 */
export const GENERIC_SOURCES: ReadonlySet<string> = new Set([
  'Entered by hand',
  'Logged by assistant',
  'File import',
  'Cronometer',
]);

/**
 * Sources that pass readings along from somewhere else. Where one of these
 * repeats a reading a device or record also reports, the device's stands.
 */
export const RELAY_SOURCES: ReadonlySet<string> = new Set([
  CHECKIN_SOURCE,
  UNKNOWN_SOURCE,
  'Health Connect',
  'Apple Health',
  'Google Fit',
  ...GENERIC_SOURCES,
]);

const titleCase = (text: string): string =>
  text
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());

/** The name shown for a stored source, or null when none was stored. */
export const sourceName = (raw: string | null | undefined): string | null => {
  const text = (raw ?? '').trim();
  if (!text) return null;
  const lower = text.toLowerCase().replace(/[_-]+/g, ' ');
  for (const [pattern, name] of SOURCE_NAMES) {
    if (pattern.test(lower)) return name;
  }
  return titleCase(text);
};

/** A source read off a category's name, for rows that store none. */
export const sourceFromCategory = (name: string): string | null => {
  if (/\(lab\)\s*$/i.test(name)) return 'Lab results';
  if (/\(clinic\)\s*$/i.test(name)) return 'Clinic records';
  const tag = /\(([^()]+)\)\s*$/.exec(name)?.[1];
  if (tag) {
    const named = sourceName(tag);
    if (named && SOURCE_NAMES.some(([, label]) => label === named)) {
      return named;
    }
  }
  if (/whoop/i.test(name)) return 'WHOOP';
  if (/garmin/i.test(name)) return 'Garmin';
  if (/withings/i.test(name)) return 'Withings';
  if (/\bcgm\b/i.test(name)) return 'CGM';
  return null;
};

/**
 * `Distance (Withings)` is the Withings readings of `Distance`: the measure
 * and the source, for a category named after a device or service.
 */
export const splitSourceTag = (
  name: string
): { base: string; source: string } | null => {
  const match = /^(.*\S)\s*\(([^()]+)\)\s*$/.exec(name);
  if (!match) return null;
  const source = sourceName(match[2]);
  if (
    !source ||
    RELAY_SOURCES.has(source) ||
    source === 'Lab results' ||
    source === 'Clinic records' ||
    !SOURCE_NAMES.some(([, label]) => label === source)
  ) {
    return null;
  }
  return { base: match[1] ?? name, source };
};

export interface SourceSummary {
  name: string;
  count: number;
  first: number;
  last: number;
}

/** The sources behind a set of points, the busiest first. */
export const summarizeSources = (points: SeriesPoint[]): SourceSummary[] => {
  const byName = new Map<string, SourceSummary>();
  for (const point of points) {
    const name = point.s ?? UNKNOWN_SOURCE;
    const entry = byName.get(name);
    if (!entry) {
      byName.set(name, { name, count: 1, first: point.t, last: point.t });
    } else {
      entry.count++;
      if (point.t < entry.first) entry.first = point.t;
      if (point.t > entry.last) entry.last = point.t;
    }
  }
  return [...byName.values()].sort(
    (a, b) => b.count - a.count || (a.name < b.name ? -1 : 1)
  );
};

/** Marker shapes, in the order sources take them. */
export const MARK_COUNT = 5;

/** The marker a source takes, given the chart's sources in order. */
export const markOf = (
  order: readonly string[],
  source: string | undefined
): number => {
  const index = order.indexOf(source ?? UNKNOWN_SOURCE);
  return index < 0 ? MARK_COUNT - 1 : Math.min(index, MARK_COUNT - 1);
};

const n = (value: number): string => value.toFixed(2);

/**
 * SVG path for marker `shape`, centred on the origin, about `r` in radius:
 * circle, diamond, triangle, square, then a plus for every later source.
 */
export const markPath = (shape: number, r: number): string => {
  switch (shape) {
    case 0:
      return `M${n(-r)},0a${n(r)},${n(r)} 0 1,0 ${n(2 * r)},0a${n(r)},${n(r)} 0 1,0 ${n(-2 * r)},0Z`;
    case 1: {
      const d = r * 1.3;
      return `M0,${n(-d)}L${n(d)},0L0,${n(d)}L${n(-d)},0Z`;
    }
    case 2: {
      const w = r * 1.25;
      return `M0,${n(-r * 1.3)}L${n(w)},${n(r * 0.95)}L${n(-w)},${n(r * 0.95)}Z`;
    }
    case 3: {
      const s = r * 0.95;
      return `M${n(-s)},${n(-s)}h${n(2 * s)}v${n(2 * s)}h${n(-2 * s)}Z`;
    }
    default: {
      const a = r * 0.45;
      const b = r * 1.25;
      return `M${n(-a)},${n(-b)}h${n(2 * a)}v${n(2 * b)}h${n(-2 * a)}ZM${n(-b)},${n(-a)}h${n(2 * b)}v${n(2 * a)}h${n(-2 * b)}Z`;
    }
  }
};

/**
 * One weigh-in often reaches the record twice: once from the device's own
 * history and once through a sync that kept no source. Where a reading with
 * no named source falls on the same day as a named one and agrees with it
 * within `tolerance` (a fraction of the value), the named one stands for both.
 */
export const dropEchoes = (
  points: SeriesPoint[],
  tolerance: number,
  unnamed: ReadonlySet<string> = RELAY_SOURCES
): SeriesPoint[] => {
  const dayOf = (t: number) => {
    const d = new Date(t);
    return d.getFullYear() * 10_000 + d.getMonth() * 100 + d.getDate();
  };
  const named = new Map<number, number[]>();
  for (const point of points) {
    if (point.s !== undefined && !unnamed.has(point.s)) {
      const day = dayOf(point.t);
      const values = named.get(day);
      if (values) values.push(point.v);
      else named.set(day, [point.v]);
    }
  }
  return points.filter((point) => {
    if (point.s !== undefined && !unnamed.has(point.s)) return true;
    const values = named.get(dayOf(point.t));
    return !values?.some(
      (value) =>
        Math.abs(value - point.v) <= Math.max(0.11, Math.abs(value) * tolerance)
    );
  });
};

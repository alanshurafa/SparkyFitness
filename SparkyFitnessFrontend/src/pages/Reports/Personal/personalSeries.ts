/**
 * Pure helpers for the personal reports tab: turning measurement rows into
 * plottable points, choosing ranges and axes, and smoothing for display.
 * Nothing here touches React or the network.
 */

export interface SeriesPoint {
  /** Milliseconds since the epoch, in the browser's local time. */
  t: number;
  v: number;
  /** Where the reading came from, as a name to show. */
  s?: string;
}

export interface RawMeasurementRow {
  date: string;
  hour?: number | null;
  value?: string | number | null;
  /** The source stored with the row, when the server sends one. */
  source?: string | null;
}

export const DAY_MS = 86_400_000;

export type RangePreset =
  '30d' | '3m' | '6m' | '1y' | '3y' | '5y' | '10y' | 'all';

export type RangeSelection =
  | { kind: 'preset'; preset: RangePreset }
  | { kind: 'custom'; start: string; end: string };

export const RANGE_PRESETS: { id: RangePreset; label: string }[] = [
  { id: '30d', label: '30D' },
  { id: '3m', label: '3M' },
  { id: '6m', label: '6M' },
  { id: '1y', label: '1Y' },
  { id: '3y', label: '3Y' },
  { id: '5y', label: '5Y' },
  { id: '10y', label: '10Y' },
  { id: 'all', label: 'All' },
];

const PRESET_MONTHS: Record<Exclude<RangePreset, '30d' | 'all'>, number> = {
  '3m': 3,
  '6m': 6,
  '1y': 12,
  '3y': 36,
  '5y': 60,
  '10y': 120,
};

/** A calendar day ('YYYY-MM-DD') at the given local hour, as a timestamp. */
export const dayToTime = (day: string, hour = 12): number => {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const date = Number(day.slice(8, 10));
  return new Date(year, month - 1, date, hour).getTime();
};

export const timeToDay = (t: number): string => {
  const d = new Date(t);
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const date = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${date}`;
};

const endOfToday = (now: number): number => {
  const d = new Date(now);
  return new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    23,
    59,
    59
  ).getTime();
};

/**
 * Rows from the measurement range endpoints, as sorted points. The stored
 * timestamp is a placeholder for many imported rows, so the calendar day and
 * hour place the point: noon when no hour was recorded. Identical readings at
 * the same moment are imports of the same reading and are kept once.
 */
export const rowsToPoints = (
  rows: RawMeasurementRow[],
  transform?: (value: number) => number,
  sourceOf?: (row: RawMeasurementRow) => string | undefined
): SeriesPoint[] => {
  const seen = new Set<string>();
  const points: SeriesPoint[] = [];
  for (const row of rows) {
    if (row.value === null || row.value === undefined || row.value === '') {
      continue;
    }
    const value = Number(row.value);
    if (!Number.isFinite(value) || typeof row.date !== 'string') continue;
    const hour =
      typeof row.hour === 'number' && row.hour >= 0 && row.hour <= 23
        ? row.hour
        : 12;
    const t = dayToTime(row.date, hour);
    if (!Number.isFinite(t)) continue;
    const key = `${t}|${value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const point: SeriesPoint = { t, v: transform ? transform(value) : value };
    const source = sourceOf?.(row);
    if (source) point.s = source;
    points.push(point);
  }
  return points.sort((a, b) => a.t - b.t);
};

/** The [start, end] a selection covers, given the data it will show. */
export const resolveRange = (
  selection: RangeSelection,
  firstPoint: number | null,
  now: number
): [number, number] => {
  const end = endOfToday(now);
  if (selection.kind === 'custom') {
    const start = dayToTime(selection.start, 0);
    const stop = dayToTime(selection.end, 23) + 59 * 60_000;
    return start <= stop ? [start, stop] : [stop, start];
  }
  if (selection.preset === 'all') {
    const start = firstPoint ?? end - 365 * DAY_MS;
    // A little air before the first reading so it does not sit on the axis.
    const pad = Math.max(DAY_MS, (end - start) * 0.01);
    return [start - pad, end];
  }
  if (selection.preset === '30d') return [end - 30 * DAY_MS, end];
  const d = new Date(end);
  d.setMonth(d.getMonth() - PRESET_MONTHS[selection.preset]);
  return [d.getTime(), end];
};

const lowerBound = (points: SeriesPoint[], t: number): number => {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (points[middle]!.t < t) low = middle + 1;
    else high = middle;
  }
  return low;
};

export const pointsInRange = (
  points: SeriesPoint[],
  start: number,
  end: number
): SeriesPoint[] =>
  points.slice(lowerBound(points, start), lowerBound(points, end + 1));

/** The point nearest in time to `t`, or null for an empty series. */
export const nearestPoint = (
  points: SeriesPoint[],
  t: number
): SeriesPoint | null => {
  if (points.length === 0) return null;
  const index = lowerBound(points, t);
  const after = points[Math.min(index, points.length - 1)]!;
  const before = points[Math.max(index - 1, 0)]!;
  return Math.abs(after.t - t) < Math.abs(before.t - t) ? after : before;
};

/** Days of smoothing that suit a visible span, so long views read as a trend. */
export const smoothingDays = (spanMs: number): number => {
  const days = spanMs / DAY_MS;
  if (days <= 35) return 5;
  if (days <= 100) return 7;
  if (days <= 200) return 14;
  if (days <= 400) return 21;
  if (days <= 1200) return 30;
  return 60;
};

/**
 * Centered rolling mean in runs: a new run starts wherever readings stop for
 * long enough that the average has nothing to stand on, and a lone reading is
 * a run of one. Display only: statistics use the readings themselves.
 */
export const rollingMeanRuns = (
  points: SeriesPoint[],
  windowMs: number
): SeriesPoint[][] => {
  const segments: SeriesPoint[][] = [];
  if (points.length === 0) return segments;
  const half = windowMs / 2;
  const gap = Math.max(windowMs * 2, 21 * DAY_MS);
  let left = 0;
  let right = 0;
  let sum = 0;
  let current: SeriesPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    const point = points[i]!;
    if (i > 0 && point.t - points[i - 1]!.t > gap) {
      segments.push(current);
      current = [];
    }
    while (right < points.length && points[right]!.t <= point.t + half) {
      sum += points[right]!.v;
      right++;
    }
    while (points[left]!.t < point.t - half) {
      sum -= points[left]!.v;
      left++;
    }
    current.push({ t: point.t, v: sum / (right - left) });
  }
  segments.push(current);
  return segments;
};

/**
 * The runs of the rolling mean that hold an average of their own (two points
 * or more). What a value is read from; drawing joins every run instead.
 */
export const rollingMean = (
  points: SeriesPoint[],
  windowMs: number
): SeriesPoint[][] =>
  rollingMeanRuns(points, windowMs).filter((segment) => segment.length > 1);

/**
 * The part of `runs` a view of [from, to] needs: every point inside it, plus
 * the nearest point on each side, so a line runs off the edge of the plot
 * instead of stopping short of it. Run boundaries are kept.
 */
export const runsNear = (
  runs: SeriesPoint[][],
  from: number,
  to: number
): SeriesPoint[][] => {
  const near: SeriesPoint[][] = [];
  let before: { point: SeriesPoint; run: number } | null = null;
  let lastRun = -1;
  const add = (point: SeriesPoint, run: number) => {
    if (run !== lastRun) {
      near.push([]);
      lastRun = run;
    }
    near[near.length - 1]!.push(point);
  };
  for (let run = 0; run < runs.length; run++) {
    for (const point of runs[run]!) {
      if (point.t < from) {
        before = { point, run };
        continue;
      }
      if (before) {
        add(before.point, before.run);
        before = null;
      }
      add(point, run);
      if (point.t > to) return near;
    }
  }
  return near;
};

export interface JoinedLine {
  /** SVG path data for the whole line. */
  d: string;
  head: SeriesPoint;
  tail: SeriesPoint;
}

/**
 * One continuous line through every run. Inside a run the points are joined
 * directly. Across a break an S-shaped curve eases from the end of one run to
 * the start of the next: it is drawn, not measured, and it never rises above
 * or dips below the two values it joins. Nothing is drawn before the first
 * point or after the last. Null when there are not two points to join.
 */
export const joinedLine = (
  runs: SeriesPoint[][],
  x: (t: number) => number,
  y: (v: number) => number
): JoinedLine | null => {
  let d = '';
  let head: SeriesPoint | null = null;
  let tail: SeriesPoint | null = null;
  for (const run of runs) {
    for (let i = 0; i < run.length; i++) {
      const point = run[i]!;
      const px = x(point.t).toFixed(1);
      const py = y(point.v).toFixed(1);
      if (!tail) {
        d = `M${px},${py}`;
      } else if (i > 0) {
        d += `L${px},${py}`;
      } else {
        const middle = ((x(tail.t) + x(point.t)) / 2).toFixed(1);
        d += `C${middle},${y(tail.v).toFixed(1)} ${middle},${py} ${px},${py}`;
      }
      head ??= point;
      tail = point;
    }
  }
  if (!head || !tail || head === tail) return null;
  return { d, head, tail };
};

const quantile = (sorted: number[], q: number): number => {
  const position = (sorted.length - 1) * q;
  const base = Math.floor(position);
  const rest = position - base;
  const next = sorted[Math.min(base + 1, sorted.length - 1)]!;
  return sorted[base]! + rest * (next - sorted[base]!);
};

/**
 * The value range the Y axis should cover. With enough readings the default
 * trims the most extreme 1% at each end, so one mistyped reading cannot
 * flatten the rest; `fitAll` shows everything.
 */
export const valueDomain = (
  values: number[],
  mustInclude: number[],
  fitAll: boolean
): [number, number] => {
  if (values.length === 0 && mustInclude.length === 0) return [0, 1];
  const sorted = [...values].sort((a, b) => a - b);
  let low: number;
  let high: number;
  if (sorted.length === 0) {
    low = Math.min(...mustInclude);
    high = Math.max(...mustInclude);
  } else if (fitAll || sorted.length < 20) {
    low = sorted[0]!;
    high = sorted[sorted.length - 1]!;
  } else {
    low = quantile(sorted, 0.01);
    high = quantile(sorted, 0.99);
  }
  for (const value of mustInclude) {
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  if (low === high) {
    const bump = Math.abs(low) * 0.05 || 1;
    low -= bump;
    high += bump;
  }
  const pad = (high - low) * 0.08;
  return [low - pad, high + pad];
};

/** Round tick values covering a domain, about `target` of them. */
export const niceTicks = (low: number, high: number, target = 5): number[] => {
  const span = high - low;
  if (!(span > 0)) return [low];
  const rough = span / target;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const ratio = rough / magnitude;
  const step =
    (ratio >= 7.5 ? 10 : ratio >= 3.5 ? 5 : ratio >= 1.5 ? 2 : 1) * magnitude;
  const ticks: number[] = [];
  for (let v = Math.ceil(low / step) * step; v <= high + step * 1e-9; v += step)
    ticks.push(Number(v.toFixed(10)));
  return ticks;
};

export interface TimeTick {
  t: number;
  label: string;
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** How many dates fit under a chart this wide; a phone packs them closer. */
export const timeTickLimit = (plotWidth: number): number =>
  Math.max(2, Math.floor(plotWidth / (plotWidth < 480 ? 50 : 90)));

/** Calendar-aligned ticks: days for short spans, then months, then years. */
export const timeTicks = (
  start: number,
  end: number,
  maxTicks: number
): TimeTick[] => {
  const ticks: TimeTick[] = [];
  const spanDays = (end - start) / DAY_MS;
  const limit = Math.max(2, maxTicks);
  if (spanDays <= 62) {
    const step = Math.max(1, Math.ceil(spanDays / limit));
    const first = new Date(start);
    first.setHours(0, 0, 0, 0);
    if (first.getTime() < start) first.setDate(first.getDate() + 1);
    for (const d = first; d.getTime() <= end; d.setDate(d.getDate() + step)) {
      ticks.push({
        t: d.getTime(),
        label: `${MONTHS[d.getMonth()]} ${d.getDate()}`,
      });
    }
    return ticks;
  }
  const spanMonths = spanDays / 30.44;
  if (spanMonths <= limit * 6) {
    const options = [1, 2, 3, 6];
    const step = options.find((option) => spanMonths / option <= limit) ?? 6;
    const first = new Date(start);
    first.setDate(1);
    first.setHours(0, 0, 0, 0);
    while (first.getTime() < start || first.getMonth() % step !== 0) {
      first.setMonth(first.getMonth() + 1);
    }
    for (const d = first; d.getTime() <= end; d.setMonth(d.getMonth() + step)) {
      const year = String(d.getFullYear()).slice(2);
      ticks.push({
        t: d.getTime(),
        label:
          d.getMonth() === 0 || ticks.length === 0
            ? `${MONTHS[d.getMonth()]} '${year}`
            : MONTHS[d.getMonth()]!,
      });
    }
    return ticks;
  }
  const spanYears = spanDays / 365.25;
  const step = Math.max(1, Math.ceil(spanYears / limit));
  const first = new Date(new Date(start).getFullYear(), 0, 1);
  while (first.getTime() < start || first.getFullYear() % step !== 0) {
    first.setFullYear(first.getFullYear() + 1);
  }
  for (
    const d = first;
    d.getTime() <= end;
    d.setFullYear(d.getFullYear() + step)
  ) {
    ticks.push({ t: d.getTime(), label: String(d.getFullYear()) });
  }
  return ticks;
};

export const formatValue = (value: number, decimals: number): string =>
  value.toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

export const formatDay = (t: number): string => {
  const d = new Date(t);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
};

export interface SeriesStats {
  count: number;
  latest: SeriesPoint;
  first: SeriesPoint;
  mean: number;
  min: number;
  max: number;
}

export const seriesStats = (points: SeriesPoint[]): SeriesStats | null => {
  if (points.length === 0) return null;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const point of points) {
    sum += point.v;
    min = Math.min(min, point.v);
    max = Math.max(max, point.v);
  }
  return {
    count: points.length,
    latest: points[points.length - 1]!,
    first: points[0]!,
    mean: sum / points.length,
    min,
    max,
  };
};

const GKI_KETONE_FLOOR = 0.2;

/**
 * Glucose-ketone index: glucose in mmol/L over ketones in mmol/L, for each
 * ketone reading with a glucose reading taken within two hours of it. Ketone
 * readings under 0.2 are skipped: dividing by next to nothing gives an index
 * in the hundreds that says only "not in ketosis" and swamps every average.
 */
export const glucoseKetoneIndex = (
  glucoseMgDl: SeriesPoint[],
  ketones: SeriesPoint[]
): SeriesPoint[] => {
  const points: SeriesPoint[] = [];
  for (const ketone of ketones) {
    if (!(ketone.v >= GKI_KETONE_FLOOR)) continue;
    const glucose = nearestPoint(glucoseMgDl, ketone.t);
    if (!glucose || Math.abs(glucose.t - ketone.t) > 2 * 3_600_000) continue;
    points.push({ t: ketone.t, v: glucose.v / 18.016 / ketone.v });
  }
  return points;
};

/** Days of smoothing a chart showing [start, end] uses. */
export const trendWindowDays = (start: number, end: number): number =>
  smoothingDays(Math.max(end - start, DAY_MS));

export type ZoneTone = 'muted' | 'cool' | 'good' | 'watch' | 'high' | 'alert';

export interface ZoneStep {
  /** Values below this fall in the step; null for the open-ended last step. */
  upTo: number | null;
  label: string;
  tone: ZoneTone;
}

/** Named value ranges for a metric, and the span its gauge covers. */
export interface ChartZones {
  min: number;
  max: number;
  steps: ZoneStep[];
}

/** Zone colours, chosen for the tab's dark surface; always shown with a label. */
export const ZONE_COLORS: Record<ZoneTone, string> = {
  muted: '#7c8aa0',
  cool: '#38bdf8',
  good: '#34d399',
  watch: '#fbbf24',
  high: '#fb923c',
  alert: '#f87171',
};

export const zoneFor = (zones: ChartZones, value: number): ZoneStep =>
  zones.steps.find((step) => step.upTo === null || value < step.upTo) ??
  zones.steps[zones.steps.length - 1]!;

/** Each step as a [from, to] span clipped to [low, high]. */
export const zoneSpans = (
  zones: ChartZones,
  low: number,
  high: number
): { step: ZoneStep; from: number; to: number }[] => {
  const spans: { step: ZoneStep; from: number; to: number }[] = [];
  let from = -Infinity;
  for (const step of zones.steps) {
    const to = step.upTo ?? Infinity;
    const clippedFrom = Math.max(from, low);
    const clippedTo = Math.min(to, high);
    if (clippedTo > clippedFrom) {
      spans.push({ step, from: clippedFrom, to: clippedTo });
    }
    from = to;
  }
  return spans;
};

/** The reading closest to `t`, if one lies within `toleranceMs` of it. */
export const readingNear = (
  points: SeriesPoint[],
  t: number,
  toleranceMs: number
): SeriesPoint | null => {
  const point = nearestPoint(points, t);
  return point && Math.abs(point.t - t) <= toleranceMs ? point : null;
};

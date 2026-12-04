/**
 * Pure helpers for the Reports > History tab: measurement rows to plottable
 * points, each chart's range, its axes, and the display trend line. Nothing
 * here touches React or the network.
 *
 * Calendar days stay `YYYY-MM-DD` strings until a point is placed on the time
 * axis; a point's position is the local noon of its day, for drawing only.
 */
import { addDays, dayToPickerDate, localDateToDay } from '@workspace/shared';

export interface SeriesPoint {
  /** Where the point sits on the time axis (local noon of its day). */
  t: number;
  v: number;
}

export const DAY_MS = 86_400_000;

export const HISTORY_RANGE_PRESETS = [
  '30d',
  '90d',
  '6m',
  '1y',
  '2y',
  '5y',
  'all',
] as const;
export type HistoryRangePreset = (typeof HISTORY_RANGE_PRESETS)[number];

export type RangeSelection =
  | { kind: 'preset'; preset: HistoryRangePreset }
  | { kind: 'custom'; start: string; end: string };

const PRESET_SPANS: Record<
  Exclude<HistoryRangePreset, 'all'>,
  { days?: number; months?: number }
> = {
  '30d': { days: 30 },
  '90d': { days: 90 },
  '6m': { months: 6 },
  '1y': { months: 12 },
  '2y': { months: 24 },
  '5y': { months: 60 },
};

/** A calendar day at the given local hour, as a position on the time axis. */
export const dayToTime = (day: string, hour = 12): number => {
  const date = dayToPickerDate(day);
  date.setHours(hour);
  return date.getTime();
};

/** The calendar day a time-axis position falls on. */
export const timeToDay = (t: number): string => localDateToDay(new Date(t));

/** The same day `months` months earlier, clamped to the end of a short month. */
export const monthsBefore = (day: string, months: number): string => {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7)) - 1 - months;
  const date = Number(day.slice(8, 10));
  const target = new Date(year, month, 1);
  const lastDay = new Date(
    target.getFullYear(),
    target.getMonth() + 1,
    0
  ).getDate();
  target.setDate(Math.min(date, lastDay));
  return localDateToDay(target);
};

const DAY_PREFIX = /^\d{4}-\d{2}-\d{2}/;

/**
 * Rows as sorted points, one per calendar day and value: the same reading
 * imported twice on one day is kept once. Rows without a day or a number are
 * skipped.
 */
export const dayValuesToPoints = (
  rows: readonly {
    day: string | null | undefined;
    value: string | number | null | undefined;
  }[],
  transform?: (value: number) => number
): SeriesPoint[] => {
  const seen = new Set<string>();
  const points: SeriesPoint[] = [];
  for (const row of rows) {
    const day = DAY_PREFIX.exec(row.day ?? '')?.[0];
    if (!day || row.value === null || row.value === undefined) continue;
    if (row.value === '') continue;
    const value = Number(row.value);
    if (!Number.isFinite(value)) continue;
    const key = `${day}|${value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    points.push({
      t: dayToTime(day),
      v: transform ? transform(value) : value,
    });
  }
  return points.sort((a, b) => a.t - b.t);
};

/**
 * The [start, end] time span a selection covers, ending with `today`. "All"
 * starts a little before the first reading so it does not sit on the axis.
 */
export const resolveRange = (
  selection: RangeSelection,
  firstPoint: number | null,
  today: string
): [number, number] => {
  const end = dayToTime(today, 23) + 59 * 60_000;
  if (selection.kind === 'custom') {
    const from = dayToTime(selection.start, 0);
    const to = dayToTime(selection.end, 23) + 59 * 60_000;
    return from <= to ? [from, to] : [to, from];
  }
  if (selection.preset === 'all') {
    const start = firstPoint ?? dayToTime(addDays(today, -365), 0);
    const pad = Math.max(DAY_MS, (end - start) * 0.01);
    return [start - pad, end];
  }
  const span = PRESET_SPANS[selection.preset];
  const startDay =
    span.days !== undefined
      ? addDays(today, -span.days)
      : monthsBefore(today, span.months ?? 0);
  return [dayToTime(startDay, 0), end];
};

const lowerBound = (points: readonly SeriesPoint[], t: number): number => {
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
  points: readonly SeriesPoint[],
  start: number,
  end: number
): SeriesPoint[] =>
  points.slice(lowerBound(points, start), lowerBound(points, end + 1));

/** The point nearest in time to `t`, or null for an empty series. */
export const nearestPoint = (
  points: readonly SeriesPoint[],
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
 * Centred rolling mean, in runs: a new run starts wherever readings stop for
 * long enough that the average has nothing to stand on, and a lone reading is
 * a run of one. For drawing only: the tiles use the readings themselves.
 */
export const rollingMeanRuns = (
  points: readonly SeriesPoint[],
  windowMs: number
): SeriesPoint[][] => {
  const runs: SeriesPoint[][] = [];
  if (points.length === 0) return runs;
  const half = windowMs / 2;
  const gap = Math.max(windowMs * 2, 21 * DAY_MS);
  let left = 0;
  let right = 0;
  let sum = 0;
  let current: SeriesPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    const point = points[i]!;
    if (i > 0 && point.t - points[i - 1]!.t > gap) {
      runs.push(current);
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
  runs.push(current);
  return runs;
};

/**
 * The part of `runs` a view of [from, to] needs: every point inside it plus
 * the nearest point on each side, so the line runs off the edge of the plot
 * instead of stopping short of it. Run boundaries are kept.
 */
export const runsNear = (
  runs: readonly SeriesPoint[][],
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
 * directly; across a break an S-shaped curve eases from the end of one run to
 * the start of the next. The curve is drawn, not measured, and never rises
 * above or dips below the two values it joins. Null when there are not two
 * points to join.
 */
export const joinedLine = (
  runs: readonly SeriesPoint[][],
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

const quantile = (sorted: readonly number[], q: number): number => {
  const position = (sorted.length - 1) * q;
  const base = Math.floor(position);
  const rest = position - base;
  const next = sorted[Math.min(base + 1, sorted.length - 1)]!;
  return sorted[base]! + rest * (next - sorted[base]!);
};

/**
 * The value range the Y axis covers. With 20 readings or more it leaves out
 * the most extreme 1% at each end, so one mistyped reading cannot flatten the
 * rest; `fitAll` shows everything. `mustInclude` values are always covered.
 */
export const valueDomain = (
  values: readonly number[],
  mustInclude: readonly number[],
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

/**
 * Calendar-aligned ticks for [start, end]: days for short spans, then months,
 * then years, at most about `maxTicks` of them, labelled in `locale`.
 */
export const timeTicks = (
  start: number,
  end: number,
  maxTicks: number,
  locale: string
): TimeTick[] => {
  const ticks: TimeTick[] = [];
  const spanDays = (end - start) / DAY_MS;
  const limit = Math.max(2, maxTicks);
  if (spanDays <= 62) {
    const dayLabel = new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
    });
    const step = Math.max(1, Math.ceil(spanDays / limit));
    const first = new Date(start);
    first.setHours(0, 0, 0, 0);
    if (first.getTime() < start) first.setDate(first.getDate() + 1);
    for (const d = first; d.getTime() <= end; d.setDate(d.getDate() + step)) {
      ticks.push({ t: d.getTime(), label: dayLabel.format(d) });
    }
    return ticks;
  }
  const spanMonths = spanDays / 30.44;
  if (spanMonths <= limit * 6) {
    const monthLabel = new Intl.DateTimeFormat(locale, { month: 'short' });
    const monthYearLabel = new Intl.DateTimeFormat(locale, {
      month: 'short',
      year: '2-digit',
    });
    const options = [1, 2, 3, 6];
    const step = options.find((option) => spanMonths / option <= limit) ?? 6;
    const first = new Date(start);
    first.setDate(1);
    first.setHours(0, 0, 0, 0);
    while (first.getTime() < start || first.getMonth() % step !== 0) {
      first.setMonth(first.getMonth() + 1);
    }
    for (const d = first; d.getTime() <= end; d.setMonth(d.getMonth() + step)) {
      ticks.push({
        t: d.getTime(),
        label:
          d.getMonth() === 0 || ticks.length === 0
            ? monthYearLabel.format(d)
            : monthLabel.format(d),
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

export const formatValue = (
  value: number,
  decimals: number,
  locale?: string
): string =>
  value.toLocaleString(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

export interface SeriesStats {
  count: number;
  latest: SeriesPoint;
  first: SeriesPoint;
  mean: number;
  min: number;
  max: number;
}

export const seriesStats = (
  points: readonly SeriesPoint[]
): SeriesStats | null => {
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

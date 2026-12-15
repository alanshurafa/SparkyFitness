import {
  LAB_MARKER_PRESETS,
  type LabMarkerLabels,
  type LabMarkerResponse,
  type LabResultResponse,
  buildLabMarkers,
  builtinMarkerId,
  customMarkerId,
  labPlottedResults,
  sameLabUnit,
} from '@workspace/shared';
import type { BuiltChart, LeftOutResults } from './PersonalChartCard';
import type { CategoryData } from './buildPersonalCharts';
import type { ChartRefLine } from './TrendChart';
import { decimalsFor } from './personalCatalog';
import { SLOT_COLORS } from './personalChartConfig';
import { type SeriesPoint, rowsToPoints, timeToDay } from './personalSeries';

/**
 * Charts for the lab tables (results saved or imported on the Lab Results
 * page), one per marker, in the labs section beside the lab categories.
 */

const LAB_COLOR = SLOT_COLORS[4] ?? '#338ced';

/** The source named for a result saved without its laboratory. */
const LAB_SOURCE = 'Lab results';

const nameKey = (name: string): string => name.trim().toLowerCase();

const markerIdOf = (result: LabResultResponse): string | null =>
  result.marker_key !== null
    ? builtinMarkerId(result.marker_key)
    : result.custom_marker_id !== null
      ? customMarkerId(result.custom_marker_id)
      : null;

/** The range the newest result that carries one was reported with, if any. */
const rangeLines = (plotted: LabResultResponse[]): ChartRefLine[] => {
  for (let index = plotted.length - 1; index >= 0; index--) {
    const result = plotted[index]!;
    if (result.ref_range_low === null && result.ref_range_high === null) {
      continue;
    }
    const lines: ChartRefLine[] = [];
    if (result.ref_range_low !== null) {
      lines.push({
        value: result.ref_range_low,
        label: `Low ${result.ref_range_low}`,
      });
    }
    if (result.ref_range_high !== null) {
      lines.push({
        value: result.ref_range_high,
        label: `High ${result.ref_range_high}`,
      });
    }
    return lines;
  }
  return [];
};

/** A marker's chart, with what is needed to tell which category repeats it. */
export interface LabChart {
  chart: BuiltChart;
  markerKey: string | null;
  points: SeriesPoint[];
  /** Every name the marker goes by, trimmed and lowercased. */
  names: ReadonlySet<string>;
}

/** The marker's own names: what it is called here, and its preset's aliases. */
const namesOf = (
  name: string,
  markerKey: string | null
): ReadonlySet<string> => {
  const own = nameKey(name);
  const names = new Set([own]);
  for (const preset of LAB_MARKER_PRESETS) {
    const known = [preset.displayName, ...preset.aliases].map(nameKey);
    if (preset.key === markerKey || (!markerKey && known.includes(own))) {
      for (const alias of known) names.add(alias);
    }
  }
  return names;
};

/** The unit most of a marker's numeric results are in; a tie goes to the newest. */
const commonUnit = (newestFirst: LabResultResponse[]): string | null => {
  const groups: { unit: string; count: number }[] = [];
  for (const result of newestFirst) {
    if (result.value_numeric === null || result.unit.trim() === '') continue;
    const group = groups.find((item) =>
      sameLabUnit(item.unit, result.unit, result.marker_key)
    );
    if (group) group.count += 1;
    else groups.push({ unit: result.unit, count: 1 });
  }
  return (
    groups.reduce<{ unit: string; count: number } | null>(
      (best, group) => (best && best.count >= group.count ? best : group),
      null
    )?.unit ?? null
  );
};

const leftOutOf = (
  results: LabResultResponse[],
  plotted: LabResultResponse[]
): LeftOutResults | undefined => {
  const drawn = new Set(plotted.map((result) => result.id));
  const rest = results.filter(
    (result) => result.value_numeric !== null && !drawn.has(result.id)
  );
  if (rest.length === 0) return undefined;
  const lastDay = (rows: LabResultResponse[]): string =>
    rows.reduce((last, { entry_date: day }) => (day > last ? day : last), '');
  const newest = lastDay(rest);
  return {
    count: rest.length,
    units: [...new Set(rest.map((result) => result.unit.trim()))].filter(
      Boolean
    ),
    ...(newest > lastDay(plotted) ? { newest: newest.slice(0, 10) } : {}),
  };
};

/**
 * One chart per lab marker with at least two numeric results in one unit.
 * Each point sits at its collection date, in the unit most of the marker's
 * results are in; text-only results are left out, and so are results in
 * another unit, which the chart counts in a note. A range is drawn only when
 * a result was saved with one, never from a default.
 */
export const buildLabCharts = (
  customMarkers: LabMarkerResponse[],
  results: LabResultResponse[],
  labels: LabMarkerLabels = {}
): LabChart[] => {
  const byMarker = new Map<string, LabResultResponse[]>();
  for (const result of Array.isArray(results) ? results : []) {
    const id = markerIdOf(result);
    if (!id) continue;
    byMarker.set(id, [...(byMarker.get(id) ?? []), result]);
  }
  for (const rows of byMarker.values()) {
    rows.sort(
      (a, b) =>
        b.entry_date.localeCompare(a.entry_date) ||
        b.created_at.localeCompare(a.created_at)
    );
  }
  // The newest result of each marker, as the Lab Results page reads it.
  const markers = buildLabMarkers(
    Array.isArray(customMarkers) ? customMarkers : [],
    [...byMarker.values()].map((rows) => rows[0]!),
    labels
  );

  const charts: LabChart[] = [];
  for (const marker of markers) {
    const rows = byMarker.get(marker.id) ?? [];
    const unit = commonUnit(rows) ?? marker.unit;
    const plotted = labPlottedResults(rows, unit, marker.ref_range_unit);
    const points = rowsToPoints(
      plotted.map((result) => ({
        date: result.entry_date.slice(0, 10),
        value: result.value_numeric,
        source: result.lab_name,
      })),
      undefined,
      (row) => row.source?.trim() || LAB_SOURCE
    );
    if (points.length < 2) continue;
    const refLines = rangeLines(plotted);
    const leftOut = leftOutOf(rows, plotted);
    charts.push({
      markerKey: marker.markerKey,
      points,
      names: namesOf(marker.name, marker.markerKey),
      chart: {
        id: `lab-${marker.id.replace(':', '-')}`,
        group: 'labs',
        featured: false,
        title: marker.name,
        description: 'Lab results.',
        unit,
        decimals: decimalsFor(points),
        ...(refLines.length > 0 ? { refLines } : {}),
        ...(leftOut ? { leftOut } : {}),
        series: [
          {
            id: 'value',
            label: marker.name,
            color: LAB_COLOR,
            mode: 'line',
            points,
          },
        ],
      },
    });
  }
  return charts.sort((a, b) => a.chart.title.localeCompare(b.chart.title));
};

const LAB_TAG = /\s*\(lab\)\s*$/i;

/** Two same-day values this close (as a fraction) are one result. */
const SAME_VALUE = 0.004;
/** Of the days both hold a result for, how many must agree. */
const MOST = 0.8;
/** Different values that must agree before readings alone settle it. */
const ENOUGH_VALUES = 4;

const sameValue = (a: number, b: number): boolean =>
  Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * SAME_VALUE;

const byDay = (points: SeriesPoint[]): Map<string, number[]> => {
  const days = new Map<string, number[]>();
  for (const point of points) {
    const day = timeToDay(point.t);
    days.set(day, [...(days.get(day) ?? []), point.v]);
  }
  return days;
};

/** The points of `from` that `base` has no equal of on the same day. */
const missingFrom = (
  base: SeriesPoint[],
  from: SeriesPoint[]
): SeriesPoint[] => {
  const days = byDay(base);
  return from.filter(
    (point) =>
      !(days.get(timeToDay(point.t)) ?? []).some((v) => sameValue(v, point.v))
  );
};

const merged = (base: SeriesPoint[], extra: SeriesPoint[]): SeriesPoint[] =>
  [...base, ...extra].sort((a, b) => a.t - b.t);

/**
 * How surely a "(lab)" category holds the same test as a marker: 0 when it
 * does not or cannot be told, else higher for a better match. A shared name
 * or alias counts only when the readings agree on the days both have; without
 * one, nearly every reading must be in both, over several different values.
 */
const matchScore = (
  category: CategoryData,
  points: SeriesPoint[],
  lab: LabChart
): number => {
  const unit = category.unit?.trim() ?? '';
  if (unit && !sameLabUnit(unit, lab.chart.unit, lab.markerKey)) return 0;
  const days = byDay(lab.points);
  const shared = points.filter((point) => days.has(timeToDay(point.t)));
  const missing = new Set(missingFrom(lab.points, shared));
  const agreed = shared.filter((point) => !missing.has(point));
  const base = nameKey(category.name.replace(LAB_TAG, ''));
  const exact = base === nameKey(lab.chart.title);
  // One name and one unit, with no day to compare, is one test that moved.
  if (shared.length === 0) return exact && unit ? 1 : 0;
  if (agreed.length < shared.length * MOST) return 0;
  const known =
    exact ||
    lab.names.has(base) ||
    (agreed.length >= points.length * MOST &&
      new Set(agreed.map((point) => point.v)).size >= ENOUGH_VALUES);
  return known ? agreed.length + (exact ? 1.5 : 1) : 0;
};

export interface LabMatches {
  /** The markers' charts, with readings only a category held added. */
  charts: BuiltChart[];
  /** Categories a marker's chart now shows; they get no chart of their own. */
  omitted: ReadonlySet<string>;
  /**
   * For each category a hand-built chart reads: the marker's results the
   * category lacks, and what the marker could not draw.
   */
  added: ReadonlyMap<
    string,
    { points: SeriesPoint[]; leftOut: LeftOutResults | undefined }
  >;
}

/**
 * Shows each lab test once. A "(lab)" category that repeats a marker joins
 * the marker's chart. A category a hand-built chart reads takes in the
 * marker's results instead, and the marker's own chart becomes optional: it
 * starts out unticked. Nothing is dropped; what cannot be told apart from a
 * different test keeps its own chart.
 */
export const matchLabCategories = (
  categories: ReadonlyMap<string, CategoryData>,
  labs: LabChart[],
  /** Categories the hand-built charts read. */
  claimed: ReadonlySet<string>
): LabMatches => {
  const omitted = new Set<string>();
  const added = new Map<
    string,
    { points: SeriesPoint[]; leftOut: LeftOutResults | undefined }
  >();
  const covered = new Set<LabChart>();
  const points = new Map(labs.map((lab) => [lab, lab.points]));

  const pairs: { name: string; own: SeriesPoint[]; lab: LabChart }[] = [];
  for (const category of categories.values()) {
    if (!LAB_TAG.test(category.name)) continue;
    const own = rowsToPoints(category.rows, undefined, () => LAB_SOURCE);
    if (own.length === 0) continue;
    let best: LabChart | null = null;
    let bestScore = 0;
    for (const lab of labs) {
      const score = matchScore(category, own, lab);
      if (score > bestScore) {
        best = lab;
        bestScore = score;
      }
    }
    if (best) pairs.push({ name: category.name, own, lab: best });
  }

  // The plain categories first, so a hand-built chart also gets theirs.
  for (const { name, own, lab } of pairs) {
    if (claimed.has(name)) continue;
    const now = points.get(lab) ?? [];
    points.set(lab, merged(now, missingFrom(now, own)));
    omitted.add(name);
  }
  for (const { name, own, lab } of pairs) {
    if (!claimed.has(name)) continue;
    const now = points.get(lab) ?? [];
    added.set(name, {
      points: missingFrom(own, now),
      leftOut: lab.chart.leftOut,
    });
    points.set(lab, merged(now, missingFrom(now, own)));
    covered.add(lab);
  }

  return {
    omitted,
    added,
    charts: labs.map((lab) => ({
      ...lab.chart,
      ...(covered.has(lab) ? { optional: true } : {}),
      series: lab.chart.series.map((series) => ({
        ...series,
        points: points.get(lab) ?? series.points,
      })),
    })),
  };
};

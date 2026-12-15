import type { BuiltChart, LeftOutResults } from './PersonalChartCard';
import {
  type CategoryMeta,
  type PlanConversion,
  decimalsFor,
  modeFor,
  planCharts,
} from './personalCatalog';
import {
  type CheckInField,
  GLUCOSE_MMOL_TO_MGDL,
  PERSONAL_CHARTS,
  SLOT_COLORS,
  type SeriesSource,
  personalCategoryNames,
} from './personalChartConfig';
import type { ChartEvent } from './personalEvents';
import type { LabMatches } from './personalLabs';
import {
  type RawMeasurementRow,
  type SeriesPoint,
  glucoseKetoneIndex,
  rowsToPoints,
  timeToDay,
} from './personalSeries';
import {
  CALCULATED_SOURCE,
  CHECKIN_SOURCE,
  GENERIC_SOURCES,
  UNKNOWN_SOURCE,
  dropEchoes,
  sourceFromCategory,
  sourceName,
} from './personalSources';

export type CheckInRow = { entry_date: string } & Partial<
  Record<CheckInField, string | number | null>
> & {
    /** The source of each value, by field; a field left out is unknown. */
    sources?: Record<string, string> | null;
  };

export interface CategoryData {
  name: string;
  displayName: string | null;
  /** The unit the category is stored in, e.g. `mg/dL`. */
  unit: string | null;
  rows: RawMeasurementRow[];
}

export interface WeightDisplay {
  unit: string;
  /** Kilograms to the unit above. */
  fromKg: (value: number) => number;
}

/** Categories the hand-built charts read; the rest get a chart by rule. */
const CLAIMED = new Set(personalCategoryNames());

const colorOf = (slot: number): string => SLOT_COLORS[slot - 1] ?? '#338ced';

/** Two same-day readings this close (as a fraction) are one reading. */
const ECHO_TOLERANCE = 0.004;

/**
 * Every chart the tab can show: the hand-built ones first, then one for each
 * remaining category. Charts with no readings come back with no series.
 */
export const buildPersonalCharts = (
  checkIns: CheckInRow[],
  categories: ReadonlyMap<string, CategoryData>,
  weight: WeightDisplay,
  /** Lab results to add to a category, and categories to leave out. */
  { omitted, added }: Pick<LabMatches, 'omitted' | 'added'>
): BuiltChart[] => {
  const categoryPoints = (
    name: string,
    conversion: PlanConversion
  ): SeriesPoint[] => {
    const category = categories.get(name);
    if (!category || omitted.has(name)) return [];
    const fromName = sourceFromCategory(category.name);
    // What the category is named for says more than how a row was entered.
    const sourceOf = (row: RawMeasurementRow) => {
      const stored = sourceName(row.source);
      return stored && !GENERIC_SOURCES.has(stored)
        ? stored
        : (fromName ?? stored ?? UNKNOWN_SOURCE);
    };
    if (conversion === 'weight') {
      return rowsToPoints(
        category.rows,
        (value) => weight.fromKg(value),
        sourceOf
      );
    }
    // Glucose is shown in mg/dL whatever unit the category is stored in.
    const inMmol =
      conversion === 'glucose' &&
      (category.unit ?? '').toLowerCase().includes('mmol');
    const convert = inMmol
      ? (value: number) => value * GLUCOSE_MMOL_TO_MGDL
      : undefined;
    const own = rowsToPoints(category.rows, convert, sourceOf);
    const fromLabs = added.get(name)?.points ?? [];
    if (fromLabs.length === 0) return own;
    return [
      ...own,
      ...fromLabs.map((point) =>
        convert ? { ...point, v: convert(point.v) } : point
      ),
    ].sort((a, b) => a.t - b.t);
  };

  /** Lab results in another unit that a hand-built chart cannot draw. */
  const leftOutOf = (names: string[]): LeftOutResults | undefined => {
    const all = names.flatMap((name) => added.get(name)?.leftOut ?? []);
    if (all.length === 0) return undefined;
    return {
      count: all.reduce((sum, item) => sum + item.count, 0),
      units: [...new Set(all.flatMap((item) => item.units))],
      newest: all
        .flatMap((item) => item.newest ?? [])
        .sort()
        .at(-1),
    };
  };

  /** Categories holding one measure, as one series without repeats. */
  const mergedPoints = (
    own: SeriesPoint[],
    names: string[],
    conversion: PlanConversion
  ): SeriesPoint[] => {
    const all = [
      ...own,
      ...names.flatMap((name) => categoryPoints(name, conversion)),
    ].sort((a, b) => a.t - b.t);
    return own.length > 0 || names.length > 1
      ? dropEchoes(all, ECHO_TOLERANCE)
      : all;
  };

  const sourcePoints = (
    source: SeriesSource,
    conversion: PlanConversion
  ): SeriesPoint[] => {
    if (source.kind === 'checkin') {
      const rows: RawMeasurementRow[] = checkIns.map((row) => ({
        date: row.entry_date.slice(0, 10),
        value: row[source.field],
      }));
      const fromCheckIn = () => CHECKIN_SOURCE;
      const others = [...(source.names ?? []), ...(source.shared ?? [])];
      const isWeight = source.field === 'weight';
      // A zero step count is a day the tracker was not worn, not a reading.
      const own = rowsToPoints(
        rows,
        isWeight ? (value) => weight.fromKg(value) : undefined,
        fromCheckIn
      ).filter((point) => source.field !== 'steps' || point.v > 0);
      const synced = new Map<string, string>();
      for (const row of checkIns) {
        const name = sourceName(row.sources?.[source.field]);
        if (name && !GENERIC_SOURCES.has(name)) {
          synced.set(row.entry_date.slice(0, 10), name);
        }
      }
      // Named only after repeats are dropped, which a check-in gives way in.
      return mergedPoints(own, others, isWeight ? 'weight' : 'none').map(
        (point) => {
          const name =
            point.s === CHECKIN_SOURCE && synced.get(timeToDay(point.t));
          return name ? { ...point, s: name } : point;
        }
      );
    }
    if (source.kind === 'gki') {
      return glucoseKetoneIndex(
        categoryPoints(source.glucose, 'glucose'),
        categoryPoints(source.ketones, 'none')
      ).map((point) => ({ ...point, s: CALCULATED_SOURCE }));
    }
    return mergedPoints(
      [],
      [...source.names, ...(source.shared ?? [])],
      conversion
    );
  };

  const curated: BuiltChart[] = PERSONAL_CHARTS.map((definition) => {
    const conversion: PlanConversion =
      definition.unit.kind === 'glucose' ? 'glucose' : 'none';
    return {
      id: definition.id,
      group: definition.group,
      featured: true,
      title: definition.title,
      description: definition.description,
      unit:
        definition.unit.kind === 'weight'
          ? weight.unit
          : definition.unit.kind === 'glucose'
            ? 'mg/dL'
            : definition.unit.label,
      decimals: definition.decimals,
      refLines: definition.refLines,
      zones: definition.zones,
      leftOut: leftOutOf(
        definition.series.flatMap(({ source }) =>
          source.kind === 'category' ? source.names : []
        )
      ),
      series: definition.series
        .map((series) => ({
          id: series.id,
          label: series.label,
          color: colorOf(series.slot),
          mode: series.mode,
          points: sourcePoints(series.source, conversion),
        }))
        // A device that never reported is not a series worth a legend entry.
        .filter((series) => series.points.length > 0),
    };
  });

  const metas: CategoryMeta[] = [...categories.values()].map((category) => ({
    name: category.name,
    displayName: category.displayName,
    unit: category.unit,
  }));

  const planned: BuiltChart[] = planCharts(metas, CLAIMED).map((plan) => {
    const series = plan.series
      .map((item) => ({
        id: item.id,
        label: item.label,
        color: colorOf(item.slot),
        points: mergedPoints(
          [],
          [item.category, ...item.also],
          item.conversion
        ),
      }))
      .filter((item) => item.points.length > 0);
    const longest = series.reduce<SeriesPoint[]>(
      (best, item) => (item.points.length > best.length ? item.points : best),
      []
    );
    const mode = modeFor(longest);
    return {
      id: plan.id,
      group: plan.group,
      featured: false,
      title: plan.title,
      description: '',
      unit:
        plan.conversion === 'weight'
          ? weight.unit
          : plan.conversion === 'glucose'
            ? 'mg/dL'
            : plan.unit,
      decimals: decimalsFor(series.flatMap((item) => item.points)),
      series: series.map((item) => ({ ...item, mode })),
    };
  });

  return [...curated, ...planned];
};

export interface ChartExtras {
  /** The viewer's logged injections, oldest first. */
  events: readonly ChartEvent[];
  /** The viewer's goal weight in the unit the weight chart shows. */
  goalWeight: number | null;
}

const DEFINITIONS = new Map(
  PERSONAL_CHARTS.map((definition) => [definition.id, definition])
);

/**
 * Adds what arrives apart from the measurements (injections and the goal
 * weight) to the charts that ask for it. The charts themselves are not
 * rebuilt, so these can land late, or not at all, without costing anything.
 */
export const decorateCharts = (
  charts: BuiltChart[],
  extras: ChartExtras
): BuiltChart[] => {
  const goal =
    extras.goalWeight !== null &&
    Number.isFinite(extras.goalWeight) &&
    extras.goalWeight > 0
      ? extras.goalWeight
      : null;
  if (extras.events.length === 0 && goal === null) return charts;
  return charts.map((chart) => {
    const definition = DEFINITIONS.get(chart.id);
    const events =
      definition?.injections && extras.events.length > 0
        ? extras.events
        : undefined;
    const chartGoal =
      definition?.goal === 'weight' && goal !== null ? goal : undefined;
    return events || chartGoal !== undefined
      ? { ...chart, events, goal: chartGoal }
      : chart;
  });
};

import type { BuiltChart } from './PersonalChartCard';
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
import {
  type RawMeasurementRow,
  type SeriesPoint,
  glucoseKetoneIndex,
  rowsToPoints,
} from './personalSeries';

export type CheckInRow = { entry_date: string } & Partial<
  Record<CheckInField, string | number | null>
>;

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

/**
 * Every chart the tab can show: the hand-built ones first, then one for each
 * remaining category. Charts with no readings come back with no series.
 */
export const buildPersonalCharts = (
  checkIns: CheckInRow[],
  categories: ReadonlyMap<string, CategoryData>,
  weight: WeightDisplay
): BuiltChart[] => {
  const categoryPoints = (
    name: string,
    conversion: PlanConversion
  ): SeriesPoint[] => {
    const category = categories.get(name);
    if (!category) return [];
    if (conversion === 'weight') {
      return rowsToPoints(category.rows, (value) => weight.fromKg(value));
    }
    // Glucose is shown in mg/dL whatever unit the category is stored in.
    const inMmol =
      conversion === 'glucose' &&
      (category.unit ?? '').toLowerCase().includes('mmol');
    return rowsToPoints(
      category.rows,
      inMmol ? (value) => value * GLUCOSE_MMOL_TO_MGDL : undefined
    );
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
      if (source.field === 'weight') {
        return rowsToPoints(rows, (value) => weight.fromKg(value));
      }
      // A zero step count is a day the tracker was not worn, not a reading.
      return rowsToPoints(rows).filter(
        (point) => source.field !== 'steps' || point.v > 0
      );
    }
    if (source.kind === 'gki') {
      return glucoseKetoneIndex(
        categoryPoints(source.glucose, 'glucose'),
        categoryPoints(source.ketones, 'none')
      );
    }
    return source.names
      .flatMap((name) => categoryPoints(name, conversion))
      .sort((a, b) => a.t - b.t);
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
        points: categoryPoints(item.category, item.conversion),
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

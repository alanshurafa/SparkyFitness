/**
 * Turns whatever a person has on record into History charts, by rule: one
 * chart per standard check-in measurement with readings, and one per numeric
 * custom category. Nothing here names a particular device or import.
 */
import type {
  CheckInMeasurementsResponse,
  CustomCategoriesResponse,
} from '@workspace/shared';
import { seriesColor } from '@/pages/Reports/CustomReports/customReportPalette';
import { type SeriesPoint, dayValuesToPoints } from './historySeries';

export type HistorySection = 'body' | 'custom';

export interface HistoryChart {
  /** `checkin:<field>` or `custom:<category id>`; stable across visits. */
  id: string;
  section: HistorySection;
  title: string;
  /** Empty when the stored unit says nothing useful. */
  unit: string;
  decimals: number;
  /** trend: dots under a rolling-average line; line: readings joined directly. */
  mode: 'trend' | 'line';
  color: string;
  points: SeriesPoint[];
}

/** The check-in columns History charts, in the order they are listed. */
export const CHECK_IN_FIELDS = [
  'weight',
  'body_fat_percentage',
  'muscle_mass_kg',
  'bone_mass_kg',
  'body_water_percentage',
  'waist',
  'hips',
  'neck',
  'height',
  'resting_heart_rate',
  'steps',
  'bmr',
] as const;
export type CheckInField = (typeof CHECK_IN_FIELDS)[number];

/** How a check-in column is converted and labelled; supplied by the page. */
export interface FieldDisplay {
  title: string;
  unit: string;
  /** From the stored unit to the one shown. */
  convert?: (value: number) => number;
}

/** A custom category with every reading it holds. */
export interface CategoryReadings {
  category: Pick<
    CustomCategoriesResponse,
    'id' | 'name' | 'display_name' | 'measurement_type' | 'data_type'
  >;
  rows: readonly {
    date?: string | null;
    entry_date?: string | null;
    value: string | number;
  }[];
}

export interface CategoryDisplay {
  title: (category: CategoryReadings['category']) => string;
  unit: (category: CategoryReadings['category']) => string;
  /** Kilograms to the person's weight unit, for categories stored in kg. */
  fromKg: (value: number) => number;
  weightUnit: string;
}

/** Categories that hold free text or raw payloads have nothing to chart. */
const UNCHARTABLE_TYPES = new Set(['text', 'json']);

/** Units some integrations fill in that are not units. */
const EMPTY_UNITS = new Set(['', 'n/a', 'na', 'none']);

export const isChartableCategory = (
  category: Pick<CustomCategoriesResponse, 'data_type'>
): boolean => !UNCHARTABLE_TYPES.has((category.data_type ?? '').toLowerCase());

export const cleanUnit = (unit: string | null | undefined): string => {
  const text = (unit ?? '').trim();
  return EMPTY_UNITS.has(text.toLowerCase()) ? '' : text;
};

/** Decimals that suit a series: none for whole numbers, more for small values. */
export const decimalsFor = (points: readonly SeriesPoint[]): number => {
  if (points.length === 0) return 0;
  let whole = true;
  let peak = 0;
  for (const point of points) {
    if (!Number.isInteger(point.v)) whole = false;
    peak = Math.max(peak, Math.abs(point.v));
  }
  if (whole) return 0;
  return peak < 10 ? 2 : 1;
};

/** Dense series read best as a trend line; sparse ones as joined readings. */
export const modeFor = (points: readonly SeriesPoint[]): 'trend' | 'line' =>
  points.length >= 40 ? 'trend' : 'line';

/**
 * Every chart with at least one reading: check-in measurements first in
 * `CHECK_IN_FIELDS` order, then custom categories by title.
 */
export const buildHistoryCharts = (
  checkIns: readonly CheckInMeasurementsResponse[],
  fields: Readonly<Record<CheckInField, FieldDisplay>>,
  categories: readonly CategoryReadings[],
  display: CategoryDisplay
): HistoryChart[] => {
  const body: HistoryChart[] = [];
  for (const field of CHECK_IN_FIELDS) {
    const shown = fields[field];
    const points = dayValuesToPoints(
      checkIns.map((row) => ({
        day: row.entry_date,
        // A zero is an empty day (no steps synced, no scale reading), not a
        // reading of zero.
        value: row[field] ? row[field] : null,
      })),
      shown.convert
    );
    if (points.length === 0) continue;
    body.push({
      id: `checkin:${field}`,
      section: 'body',
      title: shown.title,
      unit: shown.unit,
      decimals: field === 'steps' ? 0 : decimalsFor(points),
      mode: modeFor(points),
      color: seriesColor(0),
      points,
    });
  }

  const custom: HistoryChart[] = [];
  for (const { category, rows } of categories) {
    if (!isChartableCategory(category)) continue;
    const storedUnit = cleanUnit(category.measurement_type);
    const inKg = storedUnit.toLowerCase() === 'kg';
    const points = dayValuesToPoints(
      rows.map((row) => ({
        day: row.date ?? row.entry_date,
        value: row.value,
      })),
      inKg ? display.fromKg : undefined
    );
    if (points.length === 0) continue;
    custom.push({
      id: `custom:${category.id}`,
      section: 'custom',
      title: display.title(category),
      unit: inKg ? display.weightUnit : display.unit(category),
      decimals: decimalsFor(points),
      mode: modeFor(points),
      color: seriesColor(1),
      points,
    });
  }
  custom.sort((a, b) => a.title.localeCompare(b.title));

  return [...body, ...custom];
};

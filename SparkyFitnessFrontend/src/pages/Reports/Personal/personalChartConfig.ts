import type { ChartRefLine } from './TrendChart';
import type { ChartZones } from './personalSeries';

/**
 * The charts on the personal reports tab. Custom measurement series are found
 * by category name at runtime, so a chart whose categories do not exist for
 * the signed-in user, or hold no readings, simply is not shown.
 */

export type CheckInField = 'weight' | 'steps' | 'body_fat_percentage';

export type SeriesSource =
  /**
   * A check-in field, plus the same measure from named sources: `names` are
   * categories this chart owns, `shared` ones that keep a chart of their own.
   */
  | {
      kind: 'checkin';
      field: CheckInField;
      names?: string[];
      shared?: string[];
    }
  /** Readings of every named category, merged into one series. */
  | { kind: 'category'; names: string[]; shared?: string[] }
  /** Glucose-ketone index, computed from two categories. */
  | { kind: 'gki'; glucose: string; ketones: string };

export interface SeriesDefinition {
  id: string;
  label: string;
  source: SeriesSource;
  mode: 'trend' | 'line';
  /** Colour slot 1 to 8 of the tab's palette. */
  slot: number;
}

export type ChartUnit =
  /** Stored in kg, shown in the user's weight unit. */
  | { kind: 'weight' }
  /** Shown in mg/dL; categories stored in mmol/L are converted. */
  | { kind: 'glucose' }
  | { kind: 'plain'; label: string };

/** The sections the tab lists its charts under, in page order. */
export type ChartGroupId =
  | 'metabolic'
  | 'body'
  | 'heart'
  | 'clinic'
  | 'labs'
  | 'activity'
  | 'recovery'
  | 'other';

export const CHART_GROUPS: { id: ChartGroupId; label: string }[] = [
  { id: 'metabolic', label: 'Metabolic' },
  { id: 'body', label: 'Body' },
  { id: 'heart', label: 'Heart' },
  { id: 'clinic', label: 'Clinic visits' },
  { id: 'labs', label: 'Lab results' },
  { id: 'activity', label: 'Activity' },
  { id: 'recovery', label: 'Sleep and recovery' },
  { id: 'other', label: 'Everything else' },
];

export interface ChartDefinition {
  id: string;
  group: ChartGroupId;
  title: string;
  description: string;
  unit: ChartUnit;
  decimals: number;
  series: SeriesDefinition[];
  refLines?: ChartRefLine[];
  /**
   * Conventional reference ranges. They colour the chart and drive the gauge;
   * they describe the reading, not a personal target.
   */
  zones?: ChartZones;
  /** Mark the viewer's logged injections along the top of the chart. */
  injections?: boolean;
  /** Draw the viewer's goal weight as a line, with the pace toward it. */
  goal?: 'weight';
}

export const GLUCOSE_MMOL_TO_MGDL = 18.016;

/** The panel colour marks sit on; rings around dots are drawn in it. */
export const CHART_SURFACE = '#0c1524';

/** The tab's eight series colours, stepped for its dark surface. */
export const SLOT_COLORS = [
  '#338ced',
  '#e76624',
  '#00a888',
  '#d28e05',
  '#e24d8b',
  '#0aac23',
  '#9887ef',
  '#eb6263',
];

export const PERSONAL_CHARTS: ChartDefinition[] = [
  {
    id: 'weight',
    group: 'body',
    title: 'Weight',
    description:
      'Every weigh-in from every source, with a rolling average through them.',
    unit: { kind: 'weight' },
    decimals: 1,
    injections: true,
    goal: 'weight',
    series: [
      {
        id: 'weight',
        label: 'Weight',
        source: {
          kind: 'checkin',
          field: 'weight',
          names: ['Weight (Withings)', 'Weight (Garmin)'],
          shared: ['Weight (clinic)'],
        },
        mode: 'trend',
        slot: 1,
      },
    ],
  },
  {
    id: 'glucose',
    group: 'metabolic',
    title: 'Glucose',
    description:
      'Finger-stick readings, daily CGM averages and lab results on one scale.',
    unit: { kind: 'glucose' },
    decimals: 0,
    injections: true,
    series: [
      {
        id: 'meter',
        label: 'Meter readings',
        source: { kind: 'category', names: ['blood_glucose_meter'] },
        mode: 'trend',
        slot: 1,
      },
      {
        id: 'cgm',
        label: 'CGM daily average',
        source: {
          kind: 'category',
          names: [
            'cgm_glucose_avg',
            'blood_glucose_avg',
            'CGM Glucose Avg (Dexcom)',
          ],
        },
        mode: 'trend',
        slot: 2,
      },
      {
        id: 'lab',
        label: 'Lab glucose',
        source: { kind: 'category', names: ['Glucose (lab)'] },
        mode: 'line',
        slot: 3,
      },
    ],
    zones: {
      min: 40,
      max: 220,
      steps: [
        { upTo: 70, label: 'Low', tone: 'alert' },
        { upTo: 140, label: 'In range', tone: 'good' },
        { upTo: 180, label: 'Elevated', tone: 'watch' },
        { upTo: null, label: 'High', tone: 'high' },
      ],
    },
  },
  {
    id: 'ketones',
    group: 'metabolic',
    title: 'Ketones',
    description: 'Blood ketone readings.',
    unit: { kind: 'plain', label: 'mmol/L' },
    decimals: 1,
    series: [
      {
        id: 'ketones',
        label: 'Blood ketones',
        source: { kind: 'category', names: ['blood_ketones'] },
        mode: 'trend',
        slot: 7,
      },
    ],
    zones: {
      min: 0,
      max: 4,
      steps: [
        { upTo: 0.5, label: 'Below ketosis', tone: 'muted' },
        { upTo: 1.5, label: 'Light ketosis', tone: 'cool' },
        { upTo: 3, label: 'Optimal ketosis', tone: 'good' },
        { upTo: null, label: 'High ketones', tone: 'watch' },
      ],
    },
  },
  {
    id: 'gki',
    group: 'metabolic',
    title: 'Glucose-ketone index',
    description:
      'Glucose divided by ketones (both in mmol/L) for readings taken within two hours of each other. Lower means deeper ketosis. Ketone readings under 0.2 are left out.',
    unit: { kind: 'plain', label: 'GKI' },
    decimals: 1,
    series: [
      {
        id: 'gki',
        label: 'GKI',
        source: {
          kind: 'gki',
          glucose: 'blood_glucose_meter',
          ketones: 'blood_ketones',
        },
        mode: 'trend',
        slot: 2,
      },
    ],
    zones: {
      min: 0,
      max: 12,
      steps: [
        { upTo: 3, label: 'High ketosis', tone: 'good' },
        { upTo: 6, label: 'Moderate ketosis', tone: 'cool' },
        { upTo: 9, label: 'Low ketosis', tone: 'watch' },
        { upTo: null, label: 'Not in ketosis', tone: 'muted' },
      ],
    },
  },
  {
    id: 'a1c',
    group: 'metabolic',
    title: 'Hemoglobin A1c',
    description: 'Lab results.',
    unit: { kind: 'plain', label: '%' },
    decimals: 1,
    series: [
      {
        id: 'a1c',
        label: 'A1c',
        source: { kind: 'category', names: ['Hemoglobin A1c (lab)'] },
        mode: 'line',
        slot: 5,
      },
    ],
    zones: {
      min: 4,
      max: 8,
      steps: [
        { upTo: 5.7, label: 'Normal range', tone: 'good' },
        { upTo: 6.5, label: 'Prediabetes range', tone: 'watch' },
        { upTo: null, label: 'Diabetes range', tone: 'high' },
      ],
    },
  },
  {
    id: 'blood-pressure',
    group: 'heart',
    title: 'Blood pressure',
    description:
      'Home and clinic readings from every source, with rolling averages.',
    unit: { kind: 'plain', label: 'mmHg' },
    decimals: 0,
    series: [
      {
        id: 'systolic',
        label: 'Systolic',
        source: {
          kind: 'category',
          names: ['bp_systolic', 'Blood Pressure Systolic (Withings)'],
          shared: ['Blood Pressure Systolic (clinic)'],
        },
        mode: 'trend',
        slot: 1,
      },
      {
        id: 'diastolic',
        label: 'Diastolic',
        source: {
          kind: 'category',
          names: ['bp_diastolic', 'Blood Pressure Diastolic (Withings)'],
          shared: ['Blood Pressure Diastolic (clinic)'],
        },
        mode: 'trend',
        slot: 2,
      },
    ],
    refLines: [
      { value: 120, label: '120' },
      { value: 80, label: '80' },
    ],
  },
  {
    id: 'clinic-blood-pressure',
    group: 'clinic',
    title: 'Blood pressure at the clinic',
    description: 'Readings taken at appointments and hospital stays.',
    unit: { kind: 'plain', label: 'mmHg' },
    decimals: 0,
    series: [
      {
        id: 'systolic',
        label: 'Systolic',
        source: {
          kind: 'category',
          names: ['Blood Pressure Systolic (clinic)'],
        },
        mode: 'trend',
        slot: 1,
      },
      {
        id: 'diastolic',
        label: 'Diastolic',
        source: {
          kind: 'category',
          names: ['Blood Pressure Diastolic (clinic)'],
        },
        mode: 'trend',
        slot: 2,
      },
    ],
    refLines: [
      { value: 120, label: '120' },
      { value: 80, label: '80' },
    ],
  },
  {
    id: 'resting-heart-rate',
    group: 'heart',
    title: 'Resting heart rate',
    description: 'Daily resting heart rate, one line per device.',
    unit: { kind: 'plain', label: 'bpm' },
    decimals: 0,
    series: [
      {
        id: 'watch',
        label: 'Garmin',
        source: { kind: 'category', names: ['Resting Heart Rate'] },
        mode: 'trend',
        slot: 1,
      },
      {
        id: 'other',
        label: 'WHOOP and other devices',
        source: { kind: 'category', names: ['resting_heart_rate'] },
        mode: 'trend',
        slot: 2,
      },
    ],
  },
  {
    id: 'hrv',
    group: 'heart',
    title: 'Heart rate variability',
    description: 'Devices measure HRV differently, so each keeps its own line.',
    unit: { kind: 'plain', label: 'ms' },
    decimals: 0,
    series: [
      {
        id: 'garmin-overnight',
        label: 'Garmin overnight',
        source: { kind: 'category', names: ['Average Overnight HRV'] },
        mode: 'trend',
        slot: 1,
      },
      {
        id: 'garmin-daily',
        label: 'Garmin daily average',
        source: { kind: 'category', names: ['hrv_daily_avg'] },
        mode: 'trend',
        slot: 2,
      },
      {
        id: 'phone',
        label: 'Phone health data',
        source: { kind: 'category', names: ['HRV_avg'] },
        mode: 'trend',
        slot: 3,
      },
      {
        id: 'whoop',
        label: 'WHOOP',
        source: { kind: 'category', names: ['whoop_hrv'] },
        mode: 'trend',
        slot: 4,
      },
    ],
  },
  {
    id: 'steps',
    group: 'activity',
    title: 'Steps',
    description: 'Daily steps, with a rolling average.',
    unit: { kind: 'plain', label: 'steps' },
    decimals: 0,
    series: [
      {
        id: 'steps',
        label: 'Steps',
        source: {
          kind: 'checkin',
          field: 'steps',
          names: ['Steps (Withings)'],
        },
        mode: 'trend',
        slot: 3,
      },
    ],
  },
  {
    id: 'body-fat',
    group: 'body',
    title: 'Body fat',
    description: 'Body fat percentage from scale and scan readings.',
    unit: { kind: 'plain', label: '%' },
    decimals: 1,
    series: [
      {
        id: 'body-fat',
        label: 'Body fat',
        source: {
          kind: 'checkin',
          field: 'body_fat_percentage',
          names: ['Body Fat (Withings)'],
        },
        mode: 'trend',
        slot: 4,
      },
    ],
  },
  {
    id: 'lipids',
    group: 'labs',
    title: 'Cholesterol panel',
    description: 'Lab results.',
    unit: { kind: 'plain', label: 'mg/dL' },
    decimals: 0,
    series: [
      {
        id: 'total',
        label: 'Total',
        source: { kind: 'category', names: ['Total Cholesterol (lab)'] },
        mode: 'line',
        slot: 1,
      },
      {
        id: 'ldl',
        label: 'LDL',
        source: { kind: 'category', names: ['LDL Cholesterol (lab)'] },
        mode: 'line',
        slot: 2,
      },
      {
        id: 'hdl',
        label: 'HDL',
        source: { kind: 'category', names: ['HDL Cholesterol (lab)'] },
        mode: 'line',
        slot: 3,
      },
      {
        id: 'triglycerides',
        label: 'Triglycerides',
        source: { kind: 'category', names: ['Triglycerides (lab)'] },
        mode: 'line',
        slot: 4,
      },
    ],
  },
  {
    id: 'vo2-max',
    group: 'activity',
    title: 'VO2 max',
    description: 'Watch estimates.',
    unit: { kind: 'plain', label: 'mL/kg/min' },
    decimals: 0,
    series: [
      {
        id: 'vo2-max',
        label: 'VO2 max',
        source: { kind: 'category', names: ['VO2 Max'] },
        mode: 'line',
        slot: 6,
      },
    ],
  },
];

/** Every custom category any chart reads, without repeats. */
export const personalCategoryNames = (): string[] => {
  const names = new Set<string>();
  for (const chart of PERSONAL_CHARTS) {
    for (const series of chart.series) {
      if (series.source.kind === 'category') {
        for (const name of series.source.names) names.add(name);
      } else if (series.source.kind === 'checkin') {
        for (const name of series.source.names ?? []) names.add(name);
      } else if (series.source.kind === 'gki') {
        names.add(series.source.glucose);
        names.add(series.source.ketones);
      }
    }
  }
  return [...names];
};

/** The DOM id of a chart's card, so the overview can scroll to it. */
export const chartAnchor = (id: string): string => `personal-chart-${id}`;

/** The DOM id of a section heading, so the jump links can scroll to it. */
export const groupAnchor = (id: ChartGroupId): string => `personal-group-${id}`;

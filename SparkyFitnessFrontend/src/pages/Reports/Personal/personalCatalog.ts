import type { ChartGroupId } from './personalChartConfig';
import type { SeriesPoint } from './personalSeries';
import { splitSourceTag } from './personalSources';

/**
 * Turns whatever custom measurement categories the signed-in user has into
 * charts, by rule. Nothing here names a particular person's categories: the
 * hand-built charts in personalChartConfig claim theirs first, and every
 * other numeric category gets a chart of its own from these rules.
 */

export interface CategoryMeta {
  name: string;
  displayName: string | null;
  unit: string | null;
}

export type PlanConversion = 'none' | 'glucose' | 'weight';

export interface PlannedSeries {
  id: string;
  label: string;
  /** Colour slot 1 to 8 of the tab's palette. */
  slot: number;
  category: string;
  /** Categories holding the same measure from other sources. */
  also: string[];
  conversion: PlanConversion;
}

export interface PlannedChart {
  id: string;
  group: ChartGroupId;
  title: string;
  /** Empty when the category's unit says nothing useful. */
  unit: string;
  /** The chart shows glucose in mg/dL or weight in the user's unit. */
  conversion: PlanConversion;
  series: PlannedSeries[];
}

/** First match wins, so the narrower words come before the broad ones. */
const GROUP_RULES: [RegExp, ChartGroupId][] = [
  [/\(lab\)\s*$/i, 'labs'],
  [/\(clinic\)\s*$/i, 'clinic'],
  [/glucose|ketone|insulin/i, 'metabolic'],
  [
    /hrv|heart|pulse|blood.?pressure|\bbp\b|spo2|oxygen|respirat|vascular/i,
    'heart',
  ],
  [/sleep|recovery|readiness|battery|stress|strain|skin.?temp/i, 'recovery'],
  [
    /step|distance|floor|active|minutes|sedentary|cadence|training|vo2|fitness|energy|calorie/i,
    'activity',
  ],
  [/weight|fat|mass|bmi|body|water|hydration|metabol|lean|visceral/i, 'body'],
];

/** One colour per section for charts that hold a single series. */
const GROUP_SLOT: Record<ChartGroupId, number> = {
  metabolic: 2,
  body: 1,
  heart: 8,
  clinic: 3,
  labs: 5,
  activity: 6,
  recovery: 7,
  other: 4,
};

/** Units some integrations fill in that are not units. */
const EMPTY_UNITS = new Set([
  '',
  'health',
  'n/a',
  'na',
  'none',
  'json',
  'text',
]);

const WORDS: Record<string, string> = {
  hrv: 'HRV',
  spo2: 'SpO2',
  cgm: 'CGM',
  bmi: 'BMI',
  bp: 'BP',
  vo2: 'VO2',
  whoop: 'WHOOP',
  garmin: 'Garmin',
  avg: 'average',
  min: 'low',
  max: 'high',
};

/** `hrv_daily_avg` reads as "HRV daily average"; names with capitals are kept. */
export const readableName = (name: string): string => {
  if (!name.includes('_') && name !== name.toLowerCase()) return name;
  const words = name
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((word) => WORDS[word.toLowerCase()] ?? word.toLowerCase());
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const groupOf = (name: string): ChartGroupId =>
  GROUP_RULES.find(([pattern]) => pattern.test(name))?.[1] ?? 'other';

const slug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const cleanUnit = (unit: string | null): string => {
  const text = (unit ?? '').trim();
  return EMPTY_UNITS.has(text.toLowerCase()) ? '' : text;
};

const conversionOf = (name: string, unit: string): PlanConversion => {
  if (/glucose/i.test(name) && /mmol/i.test(unit)) return 'glucose';
  if (unit.toLowerCase() === 'kg') return 'weight';
  return 'none';
};

const SPREAD = /^(.*?)[\s_-]+(avg|average|min|max|lowest|highest|low|high)$/i;
const SPREAD_ALIAS: Record<string, string> = {
  average: 'avg',
  low: 'min',
  lowest: 'min',
  high: 'max',
  highest: 'max',
};
const SPREAD_ORDER = ['avg', 'min', 'max'];
const SPREAD_PART: Record<string, { label: string; slot: number }> = {
  avg: { label: 'Average', slot: 1 },
  min: { label: 'Low', slot: 3 },
  max: { label: 'High', slot: 2 },
};

/**
 * A chart for each category in `categories` that no hand-built chart claims.
 * A category's daily low, high and average, stored as three categories
 * sharing a name, share one chart.
 */
export const planCharts = (
  categories: CategoryMeta[],
  claimed: ReadonlySet<string>
): PlannedChart[] => {
  // In name order, so two names that slug alike always get the same ids
  // whatever order the server lists them in.
  const all = categories
    .filter((category) => !claimed.has(category.name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  // A category named for its source, such as `Distance (Withings)`, joins
  // the category it is a source of when the two share a unit. With no such
  // category it stands for the measure itself.
  const keyOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const plain = new Map<string, CategoryMeta>();
  for (const category of all) {
    if (!splitSourceTag(category.name)) {
      const key = keyOf(category.name);
      if (!plain.has(key)) plain.set(key, category);
    }
  }
  const also = new Map<string, string[]>();
  const measure = new Map<string, string>();
  const joined = new Set<string>();
  for (const category of all) {
    const tag = splitSourceTag(category.name);
    if (!tag) continue;
    const key = keyOf(tag.base);
    const main = plain.get(key);
    if (!main) {
      plain.set(key, category);
      measure.set(category.name, tag.base);
    } else if (
      cleanUnit(main.unit).toLowerCase() ===
      cleanUnit(category.unit).toLowerCase()
    ) {
      also.set(main.name, [...(also.get(main.name) ?? []), category.name]);
      joined.add(category.name);
    }
  }
  const free = all.filter((category) => !joined.has(category.name));
  const nameOf = (category: CategoryMeta): string =>
    measure.get(category.name) ?? category.name;
  const alsoOf = (category: CategoryMeta): string[] =>
    also.get(category.name) ?? [];

  const families = new Map<
    string,
    { part: string; category: CategoryMeta }[]
  >();
  for (const category of free) {
    const match = SPREAD.exec(nameOf(category));
    if (!match) continue;
    const stem = (match[1] ?? '').toLowerCase();
    const word = (match[2] ?? '').toLowerCase();
    const part = SPREAD_ALIAS[word] ?? word;
    const family = families.get(stem) ?? [];
    family.push({ part, category });
    families.set(stem, family);
  }

  const used = new Set<string>();
  const ids = new Set<string>();
  const uniqueId = (name: string): string => {
    const base = `m-${slug(name) || 'measurement'}`;
    let id = base;
    for (let n = 2; ids.has(id); n++) id = `${base}-${n}`;
    ids.add(id);
    return id;
  };

  const charts: PlannedChart[] = [];

  for (const family of families.values()) {
    const units = new Set(family.map((item) => cleanUnit(item.category.unit)));
    const parts = new Set(family.map((item) => item.part));
    // Only a clean set shares a chart: one unit, and no part twice.
    if (family.length < 2 || units.size > 1 || parts.size < family.length) {
      continue;
    }
    const first = family[0]!.category;
    const firstName = nameOf(first);
    const stemName = SPREAD.exec(firstName)?.[1] ?? firstName;
    const unit = cleanUnit(first.unit);
    const conversion = conversionOf(firstName, unit);
    charts.push({
      id: uniqueId(stemName),
      group: groupOf(firstName),
      title: parts.has('avg')
        ? readableName(stemName)
        : `${readableName(stemName)} low and high`,
      unit,
      conversion,
      series: [...family]
        .sort(
          (a, b) => SPREAD_ORDER.indexOf(a.part) - SPREAD_ORDER.indexOf(b.part)
        )
        .map((item) => ({
          id: item.part,
          label: SPREAD_PART[item.part]?.label ?? item.part,
          slot: SPREAD_PART[item.part]?.slot ?? 4,
          category: item.category.name,
          also: alsoOf(item.category),
          conversion,
        })),
    });
    for (const item of family) used.add(item.category.name);
  }

  for (const category of free) {
    if (used.has(category.name)) continue;
    const name = nameOf(category);
    const unit = cleanUnit(category.unit);
    const conversion = conversionOf(name, unit);
    const group = groupOf(name);
    const title = category.displayName?.trim() || readableName(name);
    charts.push({
      id: uniqueId(name),
      group,
      title,
      unit,
      conversion,
      series: [
        {
          id: 'value',
          label: title,
          slot: GROUP_SLOT[group],
          category: category.name,
          also: alsoOf(category),
          conversion,
        },
      ],
    });
  }

  return charts.sort((a, b) => a.title.localeCompare(b.title));
};

/** Decimals that suit a series: none for whole numbers, more for small values. */
export const decimalsFor = (points: SeriesPoint[]): number => {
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

/** Dense series read best as a trend line; sparse ones as joined results. */
export const modeFor = (points: SeriesPoint[]): 'trend' | 'line' =>
  points.length >= 40 ? 'trend' : 'line';

import {
  type LabMarkerLabels,
  type LabMarkerResponse,
  type LabResultResponse,
  buildLabMarkers,
  builtinMarkerId,
  customMarkerId,
  labPlottedResults,
} from '@workspace/shared';
import type { BuiltChart } from './PersonalChartCard';
import type { ChartRefLine } from './TrendChart';
import { decimalsFor } from './personalCatalog';
import { SLOT_COLORS } from './personalChartConfig';
import { rowsToPoints } from './personalSeries';

/**
 * Charts for the lab tables (results saved or imported on the Lab Results
 * page), one per marker, in the labs section beside the lab categories.
 */

export interface LabCharts {
  charts: BuiltChart[];
  /** The charted markers' names, trimmed and lowercased. */
  names: ReadonlySet<string>;
}

const LAB_COLOR = SLOT_COLORS[4] ?? '#338ced';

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

/**
 * One chart per lab marker with at least two numeric results in one unit.
 * Each point sits at its collection date in the unit of the newest result;
 * text-only results and results in another unit are left out. A range is
 * drawn only when a result was saved with one, never from a default.
 */
export const buildLabCharts = (
  customMarkers: LabMarkerResponse[],
  results: LabResultResponse[],
  labels: LabMarkerLabels = {}
): LabCharts => {
  const byMarker = new Map<string, LabResultResponse[]>();
  for (const result of Array.isArray(results) ? results : []) {
    const id = markerIdOf(result);
    if (!id) continue;
    byMarker.set(id, [...(byMarker.get(id) ?? []), result]);
  }
  // The newest result of each marker, as the Lab Results page reads it.
  const latest = [...byMarker.values()].map(
    (rows) =>
      [...rows].sort(
        (a, b) =>
          b.entry_date.localeCompare(a.entry_date) ||
          b.created_at.localeCompare(a.created_at)
      )[0]!
  );
  const markers = buildLabMarkers(
    Array.isArray(customMarkers) ? customMarkers : [],
    latest,
    labels
  );

  const charts: BuiltChart[] = [];
  const names = new Set<string>();
  for (const marker of markers) {
    const plotted = labPlottedResults(
      byMarker.get(marker.id) ?? [],
      marker.unit,
      marker.ref_range_unit
    );
    const points = rowsToPoints(
      plotted.map((result) => ({
        date: result.entry_date.slice(0, 10),
        value: result.value_numeric,
        source: result.lab_name,
      })),
      undefined,
      (row) => row.source?.trim() || undefined
    );
    if (points.length < 2) continue;
    const refLines = rangeLines(plotted);
    charts.push({
      id: `lab-${marker.id.replace(':', '-')}`,
      group: 'labs',
      featured: false,
      title: marker.name,
      description: 'Lab results.',
      unit: marker.unit,
      decimals: decimalsFor(points),
      ...(refLines.length > 0 ? { refLines } : {}),
      series: [
        {
          id: 'value',
          label: marker.name,
          color: LAB_COLOR,
          mode: 'line',
          points,
        },
      ],
    });
    names.add(nameKey(marker.name));
  }
  charts.sort((a, b) => a.title.localeCompare(b.title));
  return { charts, names };
};

const LAB_TAG = /\s*\(lab\)\s*$/i;

/**
 * Categories named "X (lab)" whose marker X has a lab-table chart: the
 * lab-table chart shows those results, so the category is left out. A
 * category a hand-built chart draws is kept, so that chart stays whole.
 */
export const labDoubles = (
  categoryNames: Iterable<string>,
  labNames: ReadonlySet<string>,
  kept: Iterable<string> = []
): ReadonlySet<string> => {
  const doubles = new Set<string>();
  if (labNames.size === 0) return doubles;
  const keep = new Set(kept);
  for (const name of categoryNames) {
    if (
      !keep.has(name) &&
      LAB_TAG.test(name) &&
      labNames.has(nameKey(name.replace(LAB_TAG, '')))
    ) {
      doubles.add(name);
    }
  }
  return doubles;
};

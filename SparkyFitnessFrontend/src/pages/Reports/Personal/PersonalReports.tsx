import { useMemo, useState } from 'react';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  type PersonalCategoryData,
  usePersonalReportsData,
} from '@/hooks/Reports/usePersonalReports';
import type { BuiltChart } from './PersonalChartCard';
import { PersonalReportsView } from './PersonalReportsView';
import {
  type ChartDefinition,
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

const CATEGORY_NAMES = personalCategoryNames();

/** The Reports > personal tab: loads full history and charts it. */
export const PersonalReports = () => {
  const { activeUserId } = useActiveUser();
  const { formatDateInUserTimezone, convertWeight, weightUnit } =
    usePreferences();
  const [now] = useState(() => Date.now());
  const today = formatDateInUserTimezone(new Date(now), 'yyyy-MM-dd');

  const { checkIns, categories, isLoading, isError } = usePersonalReportsData(
    activeUserId,
    today,
    CATEGORY_NAMES
  );

  const charts = useMemo<BuiltChart[]>(() => {
    const categoryPoints = (
      name: string,
      definition: ChartDefinition
    ): SeriesPoint[] => {
      const category: PersonalCategoryData | undefined = categories.get(name);
      if (!category) return [];
      const inMmol =
        definition.unit.kind === 'glucose' &&
        (category.unit ?? '').toLowerCase().includes('mmol');
      return rowsToPoints(
        category.rows,
        inMmol ? (value) => value * GLUCOSE_MMOL_TO_MGDL : undefined
      );
    };

    const sourcePoints = (
      source: SeriesSource,
      definition: ChartDefinition
    ): SeriesPoint[] => {
      if (source.kind === 'checkin') {
        const rows: RawMeasurementRow[] = checkIns.map((row) => ({
          date: row.entry_date.slice(0, 10),
          value: row[source.field],
        }));
        if (source.field === 'weight') {
          return rowsToPoints(rows, (value) =>
            convertWeight(value, 'kg', weightUnit)
          );
        }
        // A zero step count is a day the tracker was not worn, not a reading.
        return rowsToPoints(rows).filter(
          (point) => source.field !== 'steps' || point.v > 0
        );
      }
      if (source.kind === 'gki') {
        // The index needs glucose in mg/dL whatever unit it is stored in.
        const glucoseChart: ChartDefinition = {
          ...definition,
          unit: { kind: 'glucose' },
        };
        return glucoseKetoneIndex(
          categoryPoints(source.glucose, glucoseChart),
          categoryPoints(source.ketones, definition)
        );
      }
      return source.names
        .flatMap((name) => categoryPoints(name, definition))
        .sort((a, b) => a.t - b.t);
    };

    return PERSONAL_CHARTS.map((definition) => ({
      id: definition.id,
      title: definition.title,
      description: definition.description,
      unit:
        definition.unit.kind === 'weight'
          ? weightUnit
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
          color: SLOT_COLORS[series.slot - 1] ?? '#338ced',
          mode: series.mode,
          points: sourcePoints(series.source, definition),
        }))
        // A device that never reported is not a series worth a legend entry.
        .filter((series) => series.points.length > 0),
    }));
  }, [checkIns, categories, convertWeight, weightUnit]);

  return (
    <PersonalReportsView
      charts={charts}
      isLoading={isLoading}
      isError={isError}
      now={now}
    />
  );
};

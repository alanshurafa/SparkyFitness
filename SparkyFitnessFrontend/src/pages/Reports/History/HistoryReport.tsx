import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { todayInZone } from '@workspace/shared';
import { HIDDEN_CUSTOM_METRICS } from '@/constants/reports';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useHistoryReportData } from '@/hooks/Reports/useHistoryReport';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import {
  healthMetricLabel,
  healthMetricUnitLabel,
} from '@/utils/healthMetricLabels';
import {
  type CheckInField,
  type FieldDisplay,
  type HistorySection,
  buildHistoryCharts,
  cleanUnit,
} from './buildHistoryCharts';
import { HistoryChartCard } from './HistoryChartCard';
import { type PickerGroup, HistoryChartPicker } from './HistoryChartPicker';
import { HistoryRangeControl } from './HistoryRangeControl';
import { resolveRange, timeToDay } from './historySeries';
import {
  type HistoryView,
  loadHistoryView,
  saveHistoryView,
} from './historyView';

const SECTIONS: HistorySection[] = ['body', 'custom'];

/**
 * Reports > History: every measurement on record, one chart each, over its
 * whole history. One control sets the range for every chart and any chart can
 * take its own; a picker chooses which charts are listed. The choices are
 * remembered per person, and the page is keyed on the person shown, so a
 * family member taking over starts from their own.
 */
export const HistoryReport = () => {
  const { activeUserId } = useActiveUser();
  return <HistoryReportFor key={activeUserId ?? ''} userId={activeUserId} />;
};

const HistoryReportFor = ({ userId }: { userId: string | null }) => {
  const { t } = useTranslation();
  const { hiddenCustomCategories } = useWebFeatures();
  const {
    timezone,
    formatDate,
    weightUnit,
    measurementUnit,
    energyUnit,
    convertWeight,
    convertMeasurement,
    convertEnergy,
    getEnergyUnitString,
  } = usePreferences();
  const [today] = useState(() => todayInZone(timezone));
  const [current, setCurrent] = useState<HistoryView>(() =>
    loadHistoryView(userId)
  );
  useEffect(() => saveHistoryView(userId, current), [userId, current]);

  const excluded = useMemo(
    () => new Set([...HIDDEN_CUSTOM_METRICS, ...hiddenCustomCategories]),
    [hiddenCustomCategories]
  );
  const { checkIns, categories, isLoading, isError } = useHistoryReportData(
    userId,
    today,
    excluded
  );

  const fields = useMemo<Record<CheckInField, FieldDisplay>>(() => {
    const massUnit = weightUnit === 'st_lbs' ? 'lbs' : weightUnit;
    const lengthUnit = measurementUnit === 'ft_in' ? 'inches' : measurementUnit;
    const mass = (value: number) => convertWeight(value, 'kg', massUnit);
    const length = (value: number) =>
      convertMeasurement(value, 'cm', lengthUnit);
    return {
      weight: {
        title: t('reports.weight', 'Weight'),
        unit: massUnit,
        convert: mass,
      },
      body_fat_percentage: {
        title: t('reports.bodyFatPercentage', 'Body Fat %'),
        unit: '%',
      },
      muscle_mass_kg: {
        title: t('reports.history.muscleMass', 'Muscle Mass'),
        unit: massUnit,
        convert: mass,
      },
      bone_mass_kg: {
        title: t('reports.history.boneMass', 'Bone Mass'),
        unit: massUnit,
        convert: mass,
      },
      body_water_percentage: {
        title: t('reports.history.bodyWaterPercentage', 'Body Water %'),
        unit: '%',
      },
      waist: {
        title: t('reports.waist', 'Waist'),
        unit: lengthUnit,
        convert: length,
      },
      hips: {
        title: t('reports.hips', 'Hips'),
        unit: lengthUnit,
        convert: length,
      },
      neck: {
        title: t('reports.neck', 'Neck'),
        unit: lengthUnit,
        convert: length,
      },
      height: {
        title: t('reports.height', 'Height'),
        unit: lengthUnit,
        convert: length,
      },
      resting_heart_rate: {
        title: t('reports.history.restingHeartRate', 'Resting heart rate'),
        unit: t('reports.history.bpm', 'bpm'),
      },
      steps: { title: t('reports.dailySteps', 'Daily Steps'), unit: '' },
      bmr: {
        title: t('reports.history.bmr', 'BMR'),
        unit: getEnergyUnitString(energyUnit),
        convert: (value) => convertEnergy(value, 'kcal', energyUnit),
      },
    };
  }, [
    t,
    weightUnit,
    measurementUnit,
    energyUnit,
    convertWeight,
    convertMeasurement,
    convertEnergy,
    getEnergyUnitString,
  ]);

  // Built once every request has landed: with one request per measurement,
  // rebuilding every chart as each one arrives would stall the page.
  const charts = useMemo(() => {
    if (isLoading) return [];
    const massUnit = weightUnit === 'st_lbs' ? 'lbs' : weightUnit;
    return buildHistoryCharts(checkIns, fields, categories, {
      title: (category) =>
        healthMetricLabel(category.name, category.display_name, t),
      unit: (category) => {
        const unit = cleanUnit(category.measurement_type);
        return unit ? healthMetricUnitLabel(unit, t) : '';
      },
      fromKg: (value) => convertWeight(value, 'kg', massUnit),
      weightUnit: massUnit,
    });
  }, [isLoading, checkIns, categories, fields, weightUnit, convertWeight, t]);

  const formatDay = useCallback(
    (time: number) => formatDate(timeToDay(time)),
    [formatDate]
  );

  const hidden = useMemo(() => new Set(current.hidden), [current.hidden]);
  const shown = charts.filter((chart) => !hidden.has(chart.id));
  const sectionLabel: Record<HistorySection, string> = {
    body: t('reports.history.sections.body', 'Body measurements'),
    custom: t('reports.history.sections.custom', 'Custom measurements'),
  };

  const pickerGroups: PickerGroup[] = SECTIONS.map((section) => ({
    id: section,
    label: sectionLabel[section],
    items: charts
      .filter((chart) => chart.section === section)
      .map((chart) => ({
        id: chart.id,
        label: chart.title,
        detail: chart.points.length.toLocaleString(),
      })),
  })).filter((group) => group.items.length > 0);

  const setShown = (ids: string[], show: boolean) =>
    setCurrent((previous) => {
      const next = new Set(previous.hidden);
      for (const id of ids) {
        if (show) next.delete(id);
        else next.add(id);
      }
      return { ...previous, hidden: [...next] };
    });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">
            {t('reports.history.title', 'History')}
          </h2>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">
            {t(
              'reports.history.subtitle',
              'Every measurement on record. Set one range for every chart, or give any chart its own.'
            )}
          </p>
        </div>
        <HistoryRangeControl
          value={current.all}
          onChange={(all) =>
            setCurrent((previous) => ({ ...previous, all, charts: {} }))
          }
          shown={resolveRange(current.all, null, today)}
          label={t('reports.history.range.every', 'Date range for every chart')}
        />
      </div>

      {isError && (
        <p role="alert" className="text-sm text-destructive">
          {t(
            'reports.history.loadError',
            'Some measurements could not be loaded, so charts may be incomplete. Reload to try again.'
          )}
        </p>
      )}

      {charts.length === 0 ? (
        <p className="py-16 text-center text-sm text-muted-foreground">
          {isLoading
            ? t('reports.history.loading', 'Loading your history…')
            : t(
                'reports.history.empty',
                'No measurements on record yet. Log a check-in or a custom measurement and it will chart here.'
              )}
        </p>
      ) : (
        <>
          <HistoryChartPicker
            groups={pickerGroups}
            shown={new Set(shown.map((chart) => chart.id))}
            onSetShown={setShown}
          />
          {shown.length === 0 && (
            <p className="py-10 text-center text-sm text-muted-foreground">
              {t(
                'reports.history.allHidden',
                'Every measurement is hidden. Open Measurements above to bring some back.'
              )}
            </p>
          )}
          {SECTIONS.map((section) => {
            const sectionCharts = shown.filter(
              (chart) => chart.section === section
            );
            if (sectionCharts.length === 0) return null;
            return (
              <section key={section} className="space-y-4">
                <h3 className="text-sm font-semibold text-muted-foreground">
                  {sectionLabel[section]}
                </h3>
                {sectionCharts.map((chart) => (
                  <HistoryChartCard
                    key={chart.id}
                    chart={chart}
                    selection={current.charts[chart.id] ?? current.all}
                    onSelectionChange={(selection) =>
                      setCurrent((previous) => ({
                        ...previous,
                        charts: { ...previous.charts, [chart.id]: selection },
                      }))
                    }
                    today={today}
                    formatDay={formatDay}
                  />
                ))}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
};

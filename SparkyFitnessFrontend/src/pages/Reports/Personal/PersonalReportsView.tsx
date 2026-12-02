import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type BuiltChart, PersonalChartCard } from './PersonalChartCard';
import { chartAnchor } from './personalChartConfig';
import { RangeControl } from './RangeControl';
import { SparkTile } from './SparkTile';
import { ZoneGauge } from './ZoneGauge';
import {
  RANGE_PRESETS,
  type RangeSelection,
  formatDay,
  resolveRange,
} from './personalSeries';

interface PersonalReportsViewProps {
  charts: BuiltChart[];
  isLoading: boolean;
  isError: boolean;
  /** Fixed for the life of the view so every chart agrees on "today". */
  now: number;
}

interface StoredRanges {
  all: RangeSelection;
  charts: Record<string, RangeSelection>;
}

const STORAGE_KEY = 'personalReports.ranges';
const DEFAULT_RANGE: RangeSelection = { kind: 'preset', preset: 'all' };
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const isSelection = (value: unknown): value is RangeSelection => {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  if (candidate['kind'] === 'preset') {
    return RANGE_PRESETS.some((preset) => preset.id === candidate['preset']);
  }
  return (
    candidate['kind'] === 'custom' &&
    typeof candidate['start'] === 'string' &&
    typeof candidate['end'] === 'string' &&
    DAY_PATTERN.test(candidate['start']) &&
    DAY_PATTERN.test(candidate['end'])
  );
};

const loadRanges = (): StoredRanges => {
  const fallback: StoredRanges = { all: DEFAULT_RANGE, charts: {} };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return fallback;
    const stored = parsed as Record<string, unknown>;
    const charts: Record<string, RangeSelection> = {};
    if (typeof stored['charts'] === 'object' && stored['charts'] !== null) {
      for (const [id, value] of Object.entries(stored['charts'])) {
        if (isSelection(value)) charts[id] = value;
      }
    }
    return {
      all: isSelection(stored['all']) ? stored['all'] : DEFAULT_RANGE,
      charts,
    };
  } catch {
    return fallback;
  }
};

const scrollToChart = (id: string) => {
  document
    .getElementById(chartAnchor(id))
    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

const SectionLabel = ({ children }: { children: string }) => (
  <h3 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">
    {children}
  </h3>
);

/**
 * The personal reports tab, given its data. It always draws on its own dark
 * panel, whatever the app theme: gauges for the metrics with reference
 * ranges, headline tiles for the rest, then one chart per metric. One control
 * at the top sets the range for every chart; each chart can take its own.
 */
export const PersonalReportsView = ({
  charts,
  isLoading,
  isError,
  now,
}: PersonalReportsViewProps) => {
  const { t } = useTranslation();
  const [ranges, setRanges] = useState<StoredRanges>(loadRanges);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ranges));
    } catch {
      // Private browsing or a full quota: the ranges just do not persist.
    }
  }, [ranges]);

  const withData = charts.filter((chart) => chart.series.length > 0);
  const gauged = withData.filter((chart) => chart.zones);
  const plain = withData.filter((chart) => !chart.zones);

  return (
    <div className="dark relative overflow-hidden rounded-3xl border border-white/10 bg-[#070b14] p-3 text-slate-100 sm:rounded-[2rem] sm:p-8">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_45%_at_0%_0%,rgba(51,140,237,0.22),transparent_70%),radial-gradient(45%_35%_at_100%_0%,rgba(0,168,136,0.18),transparent_70%),radial-gradient(50%_40%_at_60%_100%,rgba(152,135,239,0.12),transparent_70%)]"
      />
      <div className="relative space-y-8">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-sky-300/80">
              {t('personalReports.eyebrow', {
                defaultValue: 'Everything on record · as of {{date}}',
                date: formatDay(now),
              })}
            </p>
            <h2 className="mt-1 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
              {t('personalReports.title', "Alan's Reports")}
            </h2>
            <p className="mt-2 max-w-xl text-sm text-slate-400">
              {t(
                'personalReports.subtitle',
                'Set one date range for every chart here, or give any chart its own.'
              )}
            </p>
          </div>
          <RangeControl
            value={ranges.all}
            onChange={(all) => setRanges({ all, charts: {} })}
            shown={resolveRange(ranges.all, null, now)}
            label={t('personalReports.range.all', 'Date range for every chart')}
          />
        </header>

        {isError && (
          <p role="alert" className="text-sm text-rose-300">
            {t(
              'personalReports.loadError',
              'Some measurements could not be loaded, so charts may be incomplete. Reload to try again.'
            )}
          </p>
        )}

        {withData.length === 0 ? (
          <p className="py-16 text-center text-sm text-slate-400">
            {isLoading
              ? t('personalReports.loading', 'Loading your history…')
              : t(
                  'personalReports.empty',
                  'No measurements on record yet. Log weight or a custom measurement and it will chart here.'
                )}
          </p>
        ) : (
          <div
            className={`space-y-8 transition-opacity ${
              isLoading ? 'opacity-60' : ''
            }`}
          >
            {gauged.length > 0 && (
              <section className="space-y-3">
                <SectionLabel>
                  {t('personalReports.latestReadings', 'Latest readings')}
                </SectionLabel>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {gauged.map((chart) => {
                    const lead = chart.series[0];
                    if (!lead || !chart.zones) return null;
                    return (
                      <ZoneGauge
                        key={chart.id}
                        title={
                          chart.series.length > 1
                            ? `${chart.title} · ${lead.label}`
                            : chart.title
                        }
                        unit={chart.unit}
                        decimals={chart.decimals}
                        zones={chart.zones}
                        points={lead.points}
                        now={now}
                        lookBackLabel={(days) =>
                          days >= 365
                            ? t('personalReports.yearAgo', '1 year ago')
                            : t('personalReports.daysAgo', {
                                defaultValue: '{{days}} days ago',
                                days,
                              })
                        }
                        onSelect={() => scrollToChart(chart.id)}
                      />
                    );
                  })}
                </div>
              </section>
            )}

            {plain.length > 0 && (
              <section className="space-y-3">
                <SectionLabel>
                  {t('personalReports.atAGlance', 'At a glance')}
                </SectionLabel>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  {plain.map((chart) => {
                    const lead = chart.series[0];
                    if (!lead) return null;
                    return (
                      <SparkTile
                        key={chart.id}
                        title={
                          chart.series.length > 1
                            ? `${chart.title} · ${lead.label}`
                            : chart.title
                        }
                        unit={chart.unit}
                        decimals={chart.decimals}
                        color={lead.color}
                        points={lead.points}
                        now={now}
                        changeLabel={t(
                          'personalReports.vsMonth',
                          'vs 30 days earlier'
                        )}
                        onSelect={() => scrollToChart(chart.id)}
                      />
                    );
                  })}
                </div>
              </section>
            )}

            <section className="space-y-5">
              <SectionLabel>
                {t('personalReports.history', 'History')}
              </SectionLabel>
              {withData.map((chart) => (
                <PersonalChartCard
                  key={chart.id}
                  chart={chart}
                  selection={ranges.charts[chart.id] ?? ranges.all}
                  onSelectionChange={(selection) =>
                    setRanges((current) => ({
                      ...current,
                      charts: { ...current.charts, [chart.id]: selection },
                    }))
                  }
                  now={now}
                />
              ))}
            </section>
          </div>
        )}
      </div>
    </div>
  );
};

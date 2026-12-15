import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type CheckGroup, CheckDropdown } from './CheckDropdown';
import { COMPARE_SLOTS, CompareCard, type CompareOption } from './CompareCard';
import type { CompareMode } from './CompareChart';
import { type BuiltChart, PersonalChartCard } from './PersonalChartCard';
import { CHART_GROUPS, chartAnchor, groupAnchor } from './personalChartConfig';
import { ProgressCard, type QuickLog } from './ProgressCard';
import { RangeControl } from './RangeControl';
import { SparkTile } from './SparkTile';
import { ZoneGauge } from './ZoneGauge';
import {
  RANGE_PRESETS,
  type RangeSelection,
  formatDay,
  pointsInRange,
  resolveRange,
} from './personalSeries';
import { weightProgress } from './personalProgress';

interface PersonalReportsViewProps {
  charts: BuiltChart[];
  isLoading: boolean;
  isError: boolean;
  /** Fixed for the life of the view so every chart agrees on "today". */
  now: number;
  /** What the viewer may log from here; null on someone else's data. */
  log: QuickLog | null;
}

interface StoredView {
  /** Bumped when a saved choice should be reset once; see `loadView`. */
  version: number;
  all: RangeSelection;
  charts: Record<string, RangeSelection>;
  /** Charts the viewer has unticked. New measurements start out shown. */
  hidden: string[];
  /** Optional charts the viewer has ticked. These start out unticked. */
  shown: string[];
  /** Null until the viewer chooses, so the defaults follow the data. */
  compare: (string | null)[] | null;
  compareMode: CompareMode;
  compareRange: RangeSelection | null;
}

const STORAGE_KEY = 'personalReports.ranges';
const STORAGE_VERSION = 2;
/** The page opens on the recent past; all history is one click away. */
const DEFAULT_RANGE: RangeSelection = { kind: 'preset', preset: '1y' };
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const COMPARE_ANCHOR = 'personal-compare';
const TOP_ANCHOR = 'personal-top';
/** What the comparison opens with, when these measurements exist. */
const COMPARE_DEFAULTS = ['weight/weight', 'glucose/meter', 'ketones/ketones'];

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

const loadView = (): StoredView => {
  const fallback: StoredView = {
    version: STORAGE_VERSION,
    all: DEFAULT_RANGE,
    charts: {},
    hidden: [],
    shown: [],
    compare: null,
    compareMode: 'stacked',
    compareRange: null,
  };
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
    const strings = (value: unknown): string[] =>
      Array.isArray(value)
        ? value.filter((item): item is string => typeof item === 'string')
        : [];
    const compare = Array.isArray(stored['compare'])
      ? stored['compare']
          .slice(0, COMPARE_SLOTS)
          .map((item) => (typeof item === 'string' ? item : null))
      : null;
    // Before version 2 the page opened on all history, so a saved "All" was
    // never a choice. Move it to the recent default once; choosing All again
    // after that sticks.
    const saved = isSelection(stored['all']) ? stored['all'] : DEFAULT_RANGE;
    const all =
      stored['version'] !== STORAGE_VERSION &&
      saved.kind === 'preset' &&
      saved.preset === 'all'
        ? DEFAULT_RANGE
        : saved;
    return {
      version: STORAGE_VERSION,
      all,
      charts,
      hidden: strings(stored['hidden']),
      shown: strings(stored['shown']),
      compare,
      compareMode: stored['compareMode'] === 'indexed' ? 'indexed' : 'stacked',
      compareRange: isSelection(stored['compareRange'])
        ? stored['compareRange']
        : null,
    };
  } catch {
    return fallback;
  }
};

const scrollToId = (id: string) => {
  document
    .getElementById(id)
    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

const SectionLabel = ({
  children,
  count,
}: {
  children: string;
  count?: number;
}) => (
  <h3 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">
    {children}
    {count !== undefined && (
      <span className="ml-2 font-normal tracking-normal text-slate-400">
        {count}
      </span>
    )}
  </h3>
);

const jumpClass =
  'h-7 shrink-0 rounded-full px-2.5 text-xs font-semibold text-slate-400 transition-colors hover:bg-white/10 hover:text-white';

/**
 * The personal reports tab, given its data. It always draws on its own dark
 * panel, whatever the app theme: gauges and headline tiles for the hand-built
 * charts, a comparison panel, then every measurement on record as one long
 * page of charts in sections. A checkbox menu chooses which measurements are
 * listed; one control at the top sets the range for every chart, and each
 * chart can take its own.
 */
export const PersonalReportsView = ({
  charts,
  isLoading,
  isError,
  now,
  log,
}: PersonalReportsViewProps) => {
  const { t } = useTranslation();
  const [view, setView] = useState<StoredView>(loadView);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(view));
    } catch {
      // Private browsing or a full quota: the choices just do not persist.
    }
  }, [view]);

  const withData = useMemo(
    () => charts.filter((chart) => chart.series.length > 0),
    [charts]
  );
  const hidden = useMemo(() => new Set(view.hidden), [view.hidden]);
  const shown = useMemo(() => new Set(view.shown), [view.shown]);
  const visible = withData.filter((chart) =>
    chart.optional ? shown.has(chart.id) : !hidden.has(chart.id)
  );
  const gauged = visible.filter((chart) => chart.featured && chart.zones);
  const plain = visible.filter((chart) => chart.featured && !chart.zones);

  const groupLabel = (id: string, fallback: string) =>
    t(`personalReports.groups.${id}`, fallback);

  const pickerGroups = useMemo<CheckGroup[]>(
    () =>
      CHART_GROUPS.map((group) => ({
        id: group.id,
        label: group.label,
        items: withData
          .filter((chart) => chart.group === group.id)
          .map((chart) => ({
            id: chart.id,
            label: chart.title,
            detail: chart.series
              .reduce((sum, series) => sum + series.points.length, 0)
              .toLocaleString(),
          })),
      })).filter((group) => group.items.length > 0),
    [withData]
  );

  const { compareGroups, compareOptions } = useMemo(() => {
    const options = new Map<string, CompareOption>();
    const groups: CheckGroup[] = CHART_GROUPS.map((group) => ({
      id: group.id,
      label: group.label,
      items: withData
        .filter((chart) => chart.group === group.id)
        .flatMap((chart) =>
          chart.series.map((series) => {
            const key = `${chart.id}/${series.id}`;
            const label =
              chart.series.length > 1
                ? `${chart.title} · ${series.label}`
                : chart.title;
            options.set(key, {
              key,
              label,
              unit: chart.unit,
              decimals: chart.decimals,
              mode: series.mode,
              points: series.points,
            });
            return { id: key, label };
          })
        ),
    })).filter((group) => group.items.length > 0);
    return { compareGroups: groups, compareOptions: options };
  }, [withData]);

  const compareSlots = useMemo(() => {
    if (view.compare) return view.compare;
    const defaults: (string | null)[] = COMPARE_DEFAULTS.filter((key) =>
      compareOptions.has(key)
    ).slice(0, COMPARE_SLOTS);
    while (defaults.length < COMPARE_SLOTS) defaults.push(null);
    return defaults;
  }, [view.compare, compareOptions]);

  const setHidden = (ids: string[], show: boolean) =>
    setView((current) => {
      const hidden = new Set(current.hidden);
      const shown = new Set(current.shown);
      for (const id of ids) {
        if (show) {
          hidden.delete(id);
          shown.add(id);
        } else {
          hidden.add(id);
          shown.delete(id);
        }
      }
      return { ...current, hidden: [...hidden], shown: [...shown] };
    });

  // The chart that carries the goal is the one progress is measured on.
  const goalChart = withData.find((chart) => chart.goal !== undefined);
  const progress = useMemo(
    () =>
      goalChart
        ? weightProgress(
            goalChart.series[0]?.points ?? [],
            goalChart.goal,
            goalChart.events ?? [],
            now
          )
        : null,
    [goalChart, now]
  );

  // A chart that follows the page's range and has nothing in it is listed by
  // name instead of drawn, so a recent range is not a wall of empty charts.
  const [allStart, allEnd] = resolveRange(view.all, null, now);
  const followsAll = view.all.kind === 'custom' || view.all.preset !== 'all';
  const isQuiet = (chart: BuiltChart) =>
    followsAll &&
    view.charts[chart.id] === undefined &&
    chart.series.every(
      (series) => pointsInRange(series.points, allStart, allEnd).length === 0
    );

  const sections = CHART_GROUPS.map((group) => {
    const charts = visible.filter((chart) => chart.group === group.id);
    return {
      ...group,
      count: charts.length,
      charts: charts.filter((chart) => !isQuiet(chart)),
      quiet: charts.filter(isQuiet),
    };
  }).filter((section) => section.count > 0);

  return (
    <div
      id={TOP_ANCHOR}
      className="dark relative scroll-mt-4 overflow-clip rounded-3xl border border-white/10 bg-[#070b14] p-3 text-slate-100 sm:rounded-[2rem] sm:p-8"
    >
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
              {t('personalReports.title', 'My Reports')}
            </h2>
            <p className="mt-2 max-w-xl text-sm text-slate-400">
              {t(
                'personalReports.subtitle',
                'Set one date range for every chart here, or give any chart its own.'
              )}
            </p>
          </div>
          <RangeControl
            value={view.all}
            onChange={(all) =>
              setView((current) => ({
                ...current,
                all,
                charts: {},
                compareRange: null,
              }))
            }
            shown={resolveRange(view.all, null, now)}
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
            <ProgressCard
              progress={progress}
              unit={goalChart?.unit ?? ''}
              decimals={goalChart?.decimals ?? 1}
              log={log}
            />

            <div className="sticky top-2 z-30 flex items-center gap-1.5 rounded-full border border-white/10 bg-[#0b1220]/90 p-1.5 shadow-[0_12px_30px_-12px_rgba(0,0,0,0.9)] backdrop-blur">
              <CheckDropdown
                button={t('personalReports.picker.button', {
                  defaultValue: 'Measurements · {{shown}} of {{total}}',
                  shown: visible.length,
                  total: withData.length,
                })}
                ariaLabel={t(
                  'personalReports.picker.label',
                  'Choose which measurements to show'
                )}
                groups={pickerGroups.map((group) => ({
                  ...group,
                  label: groupLabel(group.id, group.label),
                }))}
                checked={new Set(visible.map((chart) => chart.id))}
                onToggle={(id, next) => setHidden([id], next)}
                onSetMany={setHidden}
                labels={{
                  search: t(
                    'personalReports.picker.search',
                    'Search measurements'
                  ),
                  all: t('personalReports.picker.all', 'Show all'),
                  none: t('personalReports.picker.none', 'Hide all'),
                  empty: t('personalReports.picker.empty', 'Nothing matches'),
                }}
              />
              <nav
                aria-label={t('personalReports.jump', 'Jump to a section')}
                className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
              >
                <button
                  type="button"
                  className={jumpClass}
                  onClick={() => scrollToId(TOP_ANCHOR)}
                >
                  {t('personalReports.overview', 'Overview')}
                </button>
                <button
                  type="button"
                  className={jumpClass}
                  onClick={() => scrollToId(COMPARE_ANCHOR)}
                >
                  {t('personalReports.compare.title', 'Compare')}
                </button>
                {sections.map((section) => (
                  <button
                    key={section.id}
                    type="button"
                    className={jumpClass}
                    onClick={() => scrollToId(groupAnchor(section.id))}
                  >
                    {groupLabel(section.id, section.label)}
                  </button>
                ))}
              </nav>
            </div>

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
                        onSelect={() => scrollToId(chartAnchor(chart.id))}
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
                        onSelect={() => scrollToId(chartAnchor(chart.id))}
                      />
                    );
                  })}
                </div>
              </section>
            )}

            <div id={COMPARE_ANCHOR} className="scroll-mt-20">
              <CompareCard
                groups={compareGroups.map((group) => ({
                  ...group,
                  label: groupLabel(group.id, group.label),
                }))}
                options={compareOptions}
                slots={compareSlots}
                onSlotsChange={(compare) =>
                  setView((current) => ({ ...current, compare }))
                }
                mode={view.compareMode}
                onModeChange={(compareMode) =>
                  setView((current) => ({ ...current, compareMode }))
                }
                selection={view.compareRange ?? view.all}
                onSelectionChange={(compareRange) =>
                  setView((current) => ({ ...current, compareRange }))
                }
                now={now}
              />
            </div>

            {sections.length === 0 && (
              <p className="py-10 text-center text-sm text-slate-400">
                {t(
                  'personalReports.allHidden',
                  'Every measurement is unticked. Open Measurements above to bring some back.'
                )}
              </p>
            )}

            {sections.map((section) => (
              <section
                key={section.id}
                id={groupAnchor(section.id)}
                className="scroll-mt-20 space-y-5"
              >
                <SectionLabel count={section.count}>
                  {groupLabel(section.id, section.label)}
                </SectionLabel>
                {section.charts.map((chart) => (
                  <PersonalChartCard
                    key={chart.id}
                    chart={chart}
                    selection={view.charts[chart.id] ?? view.all}
                    onSelectionChange={(selection) =>
                      setView((current) => ({
                        ...current,
                        charts: { ...current.charts, [chart.id]: selection },
                      }))
                    }
                    now={now}
                  />
                ))}
                {section.quiet.length > 0 && (
                  <div className="rounded-2xl border border-white/10 bg-[#0c1524]/60 p-3.5 sm:p-4">
                    <p className="text-xs text-slate-400">
                      {t('personalReports.quiet.title', {
                        defaultValue:
                          'Nothing in this range · {{count}} measurements. Pick one to see all of its history.',
                        defaultValue_one:
                          'Nothing in this range · {{count}} measurement. Pick it to see all of its history.',
                        count: section.quiet.length,
                      })}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {section.quiet.map((chart) => (
                        <button
                          key={chart.id}
                          type="button"
                          className="min-h-7 rounded-2xl border border-white/10 px-2.5 py-1 text-left text-xs font-semibold text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
                          onClick={() =>
                            setView((current) => ({
                              ...current,
                              charts: {
                                ...current.charts,
                                [chart.id]: { kind: 'preset', preset: 'all' },
                              },
                            }))
                          }
                        >
                          {t(
                            `personalReports.charts.${chart.id}.title`,
                            chart.title
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

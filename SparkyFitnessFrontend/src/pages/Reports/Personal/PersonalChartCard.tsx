import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChartErrorBoundary } from '@/pages/Errors/ChartErrorFallback';
import { RangeControl } from './RangeControl';
import { type ChartGroupId, chartAnchor } from './personalChartConfig';
import { type ChartRefLine, type ChartSeries, TrendChart } from './TrendChart';
import { type ChartEvent, eventsInRange } from './personalEvents';
import { goalProgress } from './personalGoal';
import {
  type ChartZones,
  type RangeSelection,
  ZONE_COLORS,
  dayToTime,
  formatDay,
  formatValue,
  pointsInRange,
  resolveRange,
  seriesStats,
  timeToDay,
  trendWindowDays,
  zoneFor,
} from './personalSeries';
import {
  UNKNOWN_SOURCE,
  markOf,
  markPath,
  summarizeSources,
} from './personalSources';
import { useNearViewport } from './useNearViewport';

/** Results a chart cannot draw because they are in another unit. */
export interface LeftOutResults {
  count: number;
  units: string[];
  /** The day of the newest one, when it is newer than all that are drawn. */
  newest?: string;
}

export interface BuiltChart {
  id: string;
  group: ChartGroupId;
  /** Hand-built charts also get a gauge or tile in the overview. */
  featured: boolean;
  title: string;
  description: string;
  unit: string;
  decimals: number;
  series: ChartSeries[];
  refLines?: ChartRefLine[];
  zones?: ChartZones;
  /** Moments marked along the top of the chart, oldest first. */
  events?: readonly ChartEvent[];
  /** A goal for the chart's one series, in the chart's unit. */
  goal?: number;
  /** Another chart already shows these readings, so it starts unticked. */
  optional?: boolean;
  leftOut?: LeftOutResults;
}

interface PersonalChartCardProps {
  chart: BuiltChart;
  selection: RangeSelection;
  onSelectionChange: (selection: RangeSelection) => void;
  now: number;
}

const TABLE_LIMIT = 300;

/** "2004–2026", or one year when a source starts and ends in it. */
const yearSpan = (first: number, last: number): string => {
  const from = new Date(first).getFullYear();
  const to = new Date(last).getFullYear();
  return from === to ? `${from}` : `${from}–${to}`;
};
/** Room held for a chart that has not been drawn yet. */
const BODY_ESTIMATE = 480;

const Tile = ({
  label,
  value,
  unit,
  detail,
  color,
}: {
  label: string;
  value: string;
  unit?: string;
  detail?: string;
  color?: string;
}) => (
  <div className="min-w-0">
    <div className="flex items-center gap-1.5 text-xs text-slate-400">
      {color && (
        <span
          className="inline-block h-0.5 w-3 shrink-0 rounded"
          style={{ backgroundColor: color }}
        />
      )}
      <span className="truncate">{label}</span>
    </div>
    <div className="text-xl font-semibold leading-7 text-slate-50 [overflow-wrap:anywhere]">
      {value}
      {unit && (
        <>
          {' '}
          <span className="text-sm font-normal text-slate-400">{unit}</span>
        </>
      )}
    </div>
    {detail && <div className="text-xs text-slate-400">{detail}</div>}
  </div>
);

export const PersonalChartCard = ({
  chart,
  selection,
  onSelectionChange,
  now,
}: PersonalChartCardProps) => {
  const { t } = useTranslation();
  const [fitAll, setFitAll] = useState(false);
  const [bodyRef, near] = useNearViewport<HTMLDivElement>();
  const [bodyHeight, setBodyHeight] = useState<number | null>(null);

  // Remember how tall the drawn chart was, so taking it back out of the page
  // when it scrolls far away does not move everything below it.
  useEffect(() => {
    const element = bodyRef.current;
    if (!near || !element) return;
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect.height ?? 0);
      if (next > 0) setBodyHeight(next);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [near, bodyRef]);

  const firstPoint = useMemo(() => {
    let first: number | null = null;
    for (const series of chart.series) {
      const t0 = series.points[0]?.t;
      if (t0 !== undefined && (first === null || t0 < first)) first = t0;
    }
    return first;
  }, [chart.series]);

  const [start, end] = resolveRange(selection, firstPoint, now);

  const visible = useMemo(
    () =>
      chart.series.map((series) => ({
        series,
        points: pointsInRange(series.points, start, end),
      })),
    [chart.series, start, end]
  );
  const total = visible.reduce((sum, item) => sum + item.points.length, 0);

  // Markers follow the whole history, so a source keeps its shape whatever
  // range is showing.
  const sourceOrder = useMemo(
    () =>
      summarizeSources(chart.series.flatMap((series) => series.points)).map(
        (source) => source.name
      ),
    [chart.series]
  );
  const sources = useMemo(
    () =>
      summarizeSources(visible.flatMap((item) => item.points)).sort(
        (a, b) => sourceOrder.indexOf(a.name) - sourceOrder.indexOf(b.name)
      ),
    [visible, sourceOrder]
  );
  const single = chart.series.length === 1;
  const hasTrend = chart.series.some((series) => series.mode === 'trend');
  const value = (v: number) => formatValue(v, chart.decimals);
  const title = t(`personalReports.charts.${chart.id}.title`, chart.title);

  const goalLabel =
    chart.goal === undefined
      ? null
      : t('personalReports.goal.line', {
          defaultValue: 'Goal {{value}}',
          value: formatValue(chart.goal, chart.decimals),
        });
  const refLines = useMemo<ChartRefLine[] | undefined>(
    () =>
      chart.goal === undefined || goalLabel === null
        ? chart.refLines
        : [
            ...(chart.refLines ?? []),
            { value: chart.goal, label: goalLabel, tone: 'goal' },
          ],
    [chart.refLines, chart.goal, goalLabel]
  );
  // The pace is read from everything on record, whatever range is showing.
  const progress = useMemo(
    () =>
      chart.series.length === 1
        ? goalProgress(chart.series[0]?.points ?? [], chart.goal, now)
        : null,
    [chart.series, chart.goal, now]
  );
  const eventNames = useMemo(
    () => [
      ...new Set(
        eventsInRange(chart.events ?? [], start, end).map(
          (event) => event.label
        )
      ),
    ],
    [chart.events, start, end]
  );

  const goalNote = () => {
    if (!progress || chart.goal === undefined) return null;
    const distance = `${value(Math.abs(progress.gap))} ${chart.unit}`;
    const reached = Math.abs(progress.gap) < 10 ** -chart.decimals / 2;
    const where = reached
      ? t('personalReports.goal.reached', 'at the goal')
      : progress.gap > 0
        ? t('personalReports.goal.above', {
            defaultValue: '{{distance}} above it',
            distance,
          })
        : t('personalReports.goal.below', {
            defaultValue: '{{distance}} below it',
            distance,
          });
    const rate =
      progress.weeklyRate === null
        ? null
        : `${progress.weeklyRate > 0 ? '+' : '−'}${value(
            Math.abs(progress.weeklyRate)
          )} ${chart.unit}`;
    const pace =
      reached || rate === null
        ? null
        : progress.status === 'toward-goal' && progress.arrival !== null
          ? t('personalReports.goal.onPace', {
              defaultValue:
                'on pace for {{date}} at the last two weeks’ rate ({{rate}} a week)',
              date: formatDay(progress.arrival),
              rate,
            })
          : progress.status === 'away-from-goal'
            ? t('personalReports.goal.away', {
                defaultValue:
                  'moving away from it over the last two weeks ({{rate}} a week)',
                rate,
              })
            : progress.status === 'steady'
              ? t(
                  'personalReports.goal.steady',
                  'holding steady over the last two weeks'
                )
              : progress.status === 'too-far'
                ? t('personalReports.goal.tooFar', {
                    defaultValue:
                      'more than two years away at the last two weeks’ rate ({{rate}} a week)',
                    rate,
                  })
                : null;
    return (
      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm text-slate-300">
        <span
          aria-hidden="true"
          className="inline-block h-0 w-4 shrink-0 border-t-2 border-dashed"
          style={{ borderColor: ZONE_COLORS.good }}
        />
        <span className="font-semibold text-slate-50">
          {t('personalReports.goal.title', {
            defaultValue: 'Goal {{value}} {{unit}}',
            value: value(chart.goal),
            unit: chart.unit,
          })}
        </span>
        <span>
          {t('personalReports.goal.trend', {
            defaultValue: '· 7-day trend {{trend}}, {{where}}',
            trend: value(progress.trend),
            where,
          })}
          {pace && ` · ${pace}`}
        </span>
      </p>
    );
  };

  const tiles = () => {
    if (single) {
      const stats = seriesStats(visible[0]?.points ?? []);
      if (!stats) return null;
      const change = stats.latest.v - stats.first.v;
      const sign = change > 0 ? '+' : change < 0 ? '−' : '';
      const zone = chart.zones ? zoneFor(chart.zones, stats.latest.v) : null;
      return (
        <>
          <Tile
            label={t('personalReports.latest', 'Latest')}
            value={value(stats.latest.v)}
            unit={chart.unit}
            detail={
              zone
                ? `${zone.label} · ${formatDay(stats.latest.t)}`
                : formatDay(stats.latest.t)
            }
            color={zone ? ZONE_COLORS[zone.tone] : undefined}
          />
          <Tile
            label={t('personalReports.change', 'Change in range')}
            {...(stats.count > 1
              ? {
                  value: `${sign}${value(Math.abs(change))}`,
                  unit: chart.unit,
                  detail: t('personalReports.since', {
                    defaultValue: 'since {{date}}',
                    date: formatDay(stats.first.t),
                  }),
                }
              : { value: '—' })}
          />
          <Tile
            label={t('personalReports.average', 'Average')}
            value={value(stats.mean)}
            unit={chart.unit}
            detail={t('personalReports.readings', {
              defaultValue: '{{count}} readings',
              defaultValue_one: '{{count}} reading',
              count: stats.count,
            })}
          />
          <Tile
            label={t('personalReports.lowHigh', 'Low to high')}
            value={`${value(stats.min)} – ${value(stats.max)}`}
            detail={chart.unit}
          />
        </>
      );
    }
    return visible.map(({ series, points }) => {
      const stats = seriesStats(points);
      return (
        <Tile
          key={series.id}
          label={series.label}
          color={series.color}
          value={stats ? value(stats.latest.v) : '—'}
          unit={stats ? chart.unit : undefined}
          detail={
            stats
              ? t('personalReports.seriesDetail', {
                  defaultValue: 'avg {{mean}} · {{count}} readings',
                  defaultValue_one: 'avg {{mean}} · {{count}} reading',
                  mean: value(stats.mean),
                  count: stats.count,
                })
              : t('personalReports.noneInRange', 'Nothing in this range')
          }
        />
      );
    });
  };

  const rows = useMemo(
    () =>
      visible
        .flatMap(({ series, points }) =>
          points.map((point) => ({ ...point, label: series.label }))
        )
        .sort((a, b) => b.t - a.t),
    [visible]
  );

  return (
    <section
      id={chartAnchor(chart.id)}
      aria-label={title}
      className="scroll-mt-20 rounded-3xl border border-white/10 bg-[#0c1524]/80 p-3.5 shadow-[0_20px_60px_-30px_rgba(0,0,0,0.9)] sm:p-6"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold text-slate-50">
            {title}
            <span className="ml-2 text-sm font-normal text-slate-400">
              {chart.unit}
            </span>
          </h3>
          {chart.description && (
            <p className="mt-1 text-sm text-slate-400">
              {t(
                `personalReports.charts.${chart.id}.description`,
                chart.description
              )}
            </p>
          )}
          {chart.leftOut && (
            <p className="mt-1 text-xs text-slate-400">
              {t('personalReports.leftOut', {
                defaultValue:
                  '{{count}} results in another unit ({{units}}) are not drawn.',
                defaultValue_one:
                  '{{count}} result in another unit ({{units}}) is not drawn.',
                count: chart.leftOut.count,
                units:
                  chart.leftOut.units.join(', ') ||
                  t('personalReports.noUnit', 'none given'),
              })}
              {chart.leftOut.newest &&
                ` ${t('personalReports.leftOutNewest', {
                  defaultValue: 'The newest result, {{date}}, is one of them.',
                  date: formatDay(dayToTime(chart.leftOut.newest, 12)),
                })}`}
            </p>
          )}
        </div>
        <RangeControl
          value={selection}
          onChange={onSelectionChange}
          shown={[start, end]}
          label={t('personalReports.range.label', {
            defaultValue: 'Date range for {{chart}}',
            chart: title,
          })}
        />
      </div>

      <div
        ref={bodyRef}
        style={near ? undefined : { minHeight: bodyHeight ?? BODY_ESTIMATE }}
      >
        {!near ? null : total === 0 ? (
          <div className="flex h-40 flex-col items-center justify-center gap-2 text-sm text-slate-400">
            <p>{t('personalReports.noneInRange', 'Nothing in this range')}</p>
            <button
              type="button"
              className="text-xs font-semibold text-slate-100 underline underline-offset-4"
              onClick={() =>
                onSelectionChange({ kind: 'preset', preset: 'all' })
              }
            >
              {t('personalReports.showAll', 'Show all history')}
            </button>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
              {tiles()}
            </div>
            {goalNote()}
            <ChartErrorBoundary>
              <TrendChart
                series={chart.series}
                start={start}
                end={end}
                decimals={chart.decimals}
                unit={chart.unit}
                refLines={refLines}
                zones={chart.zones}
                fitAll={fitAll}
                sourceOrder={sourceOrder}
                events={chart.events}
                ariaLabel={t('personalReports.chartLabel', {
                  defaultValue: '{{chart}} from {{start}} to {{end}}',
                  chart: title,
                  start: formatDay(start),
                  end: formatDay(end),
                })}
                beyondAxisLabel={(count) =>
                  t('personalReports.beyondAxis', {
                    defaultValue: '{{count}} beyond the axis',
                    count,
                  })
                }
                onZoom={(from, to) =>
                  onSelectionChange({
                    kind: 'custom',
                    start: timeToDay(from),
                    end: timeToDay(to),
                  })
                }
              />
            </ChartErrorBoundary>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
              <span className="text-slate-400">
                {t('personalReports.sources', {
                  defaultValue: 'Sources',
                  defaultValue_one: 'Source',
                  count: sources.length,
                })}
              </span>
              {sources.map((source) => (
                <span key={source.name} className="flex items-center gap-1.5">
                  {sourceOrder.length > 1 && (
                    <svg
                      width="12"
                      height="12"
                      viewBox="-6 -6 12 12"
                      aria-hidden="true"
                      className="shrink-0 text-slate-300"
                    >
                      <path
                        d={markPath(markOf(sourceOrder, source.name), 3.6)}
                        fill="currentColor"
                      />
                    </svg>
                  )}
                  <span className="font-medium text-slate-100">
                    {source.name}
                  </span>
                  <span className="tabular-nums text-slate-400">
                    {source.count.toLocaleString()} ·{' '}
                    {yearSpan(source.first, source.last)}
                  </span>
                </span>
              ))}
            </div>
            {eventNames.length > 0 && (
              <p className="flex items-start gap-1.5 text-xs text-slate-400">
                <svg
                  width="9"
                  height="8"
                  viewBox="0 0 9 8"
                  aria-hidden="true"
                  className="mt-1 shrink-0 text-slate-200"
                >
                  <path d="M0,0h9l-4.5,8z" fill="currentColor" />
                </svg>
                <span>
                  {t('personalReports.events.key', {
                    defaultValue:
                      'Marks along the top: {{names}} injections. A triangle and dotted line mark the first one and each change of dose.',
                    names: eventNames.join(', '),
                  })}
                </span>
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-slate-400">
              <span>
                {hasTrend
                  ? t('personalReports.trendNote', {
                      defaultValue:
                        'Line: {{days}}-day rolling average · dots: each reading',
                      days: trendWindowDays(start, end),
                    })
                  : t('personalReports.lineNote', 'Each dot is one result')}
                <span className="hidden sm:inline">
                  {' · '}
                  {t(
                    'personalReports.dragHint',
                    'drag across the chart to zoom'
                  )}
                </span>
              </span>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  className="accent-sky-400"
                  checked={fitAll}
                  onChange={(event) => setFitAll(event.target.checked)}
                />
                {t('personalReports.fitAll', 'Fit every reading')}
              </label>
            </div>
            <details className="text-xs">
              <summary className="cursor-pointer text-slate-400 hover:text-slate-100">
                {t('personalReports.table', {
                  defaultValue: 'Data table ({{count}} readings)',
                  defaultValue_one: 'Data table ({{count}} reading)',
                  count: rows.length,
                })}
              </summary>
              <div className="mt-2 max-h-64 overflow-auto rounded-xl border border-white/10">
                <table className="w-full text-left tabular-nums text-slate-200">
                  <thead className="sticky top-0 bg-slate-900 text-slate-400">
                    <tr>
                      <th className="px-3 py-1.5 font-medium">
                        {t('personalReports.tableDate', 'Date')}
                      </th>
                      {!single && (
                        <th className="px-3 py-1.5 font-medium">
                          {t('personalReports.tableSeries', 'Series')}
                        </th>
                      )}
                      <th className="px-3 py-1.5 font-medium">
                        {t('personalReports.tableSource', 'Source')}
                      </th>
                      <th className="px-3 py-1.5 text-right font-medium">
                        {chart.unit}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, TABLE_LIMIT).map((row, index) => (
                      <tr
                        key={`${row.label}-${row.t}-${row.v}-${index}`}
                        className="border-t border-white/5"
                      >
                        <td className="px-3 py-1">{formatDay(row.t)}</td>
                        {!single && <td className="px-3 py-1">{row.label}</td>}
                        <td className="px-3 py-1 text-slate-300">
                          {row.s ?? UNKNOWN_SOURCE}
                        </td>
                        <td className="px-3 py-1 text-right">{value(row.v)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {rows.length > TABLE_LIMIT && (
                <p className="mt-1 text-slate-400">
                  {t('personalReports.tableLimit', {
                    defaultValue:
                      'Showing the newest {{limit}}. Narrow the range to see older readings.',
                    limit: TABLE_LIMIT,
                  })}
                </p>
              )}
            </details>
          </div>
        )}
      </div>
    </section>
  );
};

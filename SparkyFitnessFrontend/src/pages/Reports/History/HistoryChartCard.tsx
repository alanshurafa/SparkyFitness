import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { ChartErrorBoundary } from '@/pages/Errors/ChartErrorFallback';
import type { HistoryChart } from './buildHistoryCharts';
import { HistoryRangeControl } from './HistoryRangeControl';
import { HistoryTrendChart } from './HistoryTrendChart';
import {
  DAY_MS,
  type RangeSelection,
  formatValue,
  pointsInRange,
  resolveRange,
  seriesStats,
  smoothingDays,
  timeToDay,
} from './historySeries';
import { useNearViewport } from './useNearViewport';

interface HistoryChartCardProps {
  chart: HistoryChart;
  selection: RangeSelection;
  onSelectionChange: (selection: RangeSelection) => void;
  /** Today in the person's timezone, `YYYY-MM-DD`. */
  today: string;
  formatDay: (t: number) => string;
}

/** Newest readings listed in the table; narrower ranges reach older ones. */
const TABLE_LIMIT = 300;
/** Room held for a chart that has not been drawn yet. */
const BODY_ESTIMATE = 440;

const Tile = ({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) => (
  <div className="min-w-0">
    <div className="truncate text-xs text-muted-foreground">{label}</div>
    <div className="truncate text-xl font-semibold leading-7">{value}</div>
    {detail && (
      <div className="truncate text-xs text-muted-foreground">{detail}</div>
    )}
  </div>
);

/** One measurement's card: headline tiles, its own range, the chart, a table. */
export const HistoryChartCard = ({
  chart,
  selection,
  onSelectionChange,
  today,
  formatDay,
}: HistoryChartCardProps) => {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const [fitAll, setFitAll] = useState(false);
  const [bodyRef, near] = useNearViewport<HTMLDivElement>();
  const [bodyHeight, setBodyHeight] = useState<number | null>(null);

  // Remember how tall the drawn chart was, so taking it out of the page when
  // it scrolls far away does not move everything below it.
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

  const [start, end] = resolveRange(
    selection,
    chart.points[0]?.t ?? null,
    today
  );
  const visible = useMemo(
    () => pointsInRange(chart.points, start, end),
    [chart.points, start, end]
  );
  const stats = seriesStats(visible);
  const unit = chart.unit ? ` ${chart.unit}` : '';
  const value = (v: number) => formatValue(v, chart.decimals, locale);
  const rows = useMemo(() => [...visible].reverse(), [visible]);

  const tiles = () => {
    if (!stats) return null;
    const change = stats.latest.v - stats.first.v;
    const sign = change > 0 ? '+' : change < 0 ? '−' : '';
    return (
      <>
        <Tile
          label={t('reports.history.latest', 'Latest')}
          value={`${value(stats.latest.v)}${unit}`}
          detail={formatDay(stats.latest.t)}
        />
        <Tile
          label={t('reports.history.change', 'Change in range')}
          value={`${sign}${value(Math.abs(change))}${unit}`}
          detail={t('reports.history.since', {
            defaultValue: 'since {{date}}',
            date: formatDay(stats.first.t),
          })}
        />
        <Tile
          label={t('reports.history.average', 'Average')}
          value={`${value(stats.mean)}${unit}`}
          detail={t('reports.history.readings', {
            defaultValue_one: '{{count}} reading',
            defaultValue_other: '{{count}} readings',
            count: stats.count,
          })}
        />
        <Tile
          label={t('reports.history.lowHigh', 'Low to high')}
          value={`${value(stats.min)} – ${value(stats.max)}`}
          detail={chart.unit || undefined}
        />
      </>
    );
  };

  return (
    <Card role="region" aria-label={chart.title}>
      <CardHeader className="flex flex-col gap-3 space-y-0 sm:flex-row sm:items-start sm:justify-between">
        <CardTitle className="text-lg">
          {chart.title}
          {/* "Body Fat %" already names its unit. */}
          {chart.unit && !chart.title.endsWith(chart.unit) && (
            <span className="ml-2 text-sm font-normal text-muted-foreground">
              {chart.unit}
            </span>
          )}
        </CardTitle>
        <HistoryRangeControl
          value={selection}
          onChange={onSelectionChange}
          shown={[start, end]}
          label={t('reports.history.range.label', {
            defaultValue: 'Date range for {{chart}}',
            chart: chart.title,
          })}
        />
      </CardHeader>
      <CardContent>
        <div
          ref={bodyRef}
          style={near ? undefined : { minHeight: bodyHeight ?? BODY_ESTIMATE }}
        >
          {!near ? null : visible.length === 0 ? (
            <div className="flex h-40 flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
              <p>{t('reports.history.noneInRange', 'Nothing in this range')}</p>
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={() =>
                  onSelectionChange({ kind: 'preset', preset: 'all' })
                }
              >
                {t('reports.history.showAll', 'Show all history')}
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
                {tiles()}
              </div>
              <ChartErrorBoundary>
                <HistoryTrendChart
                  points={chart.points}
                  color={chart.color}
                  mode={chart.mode}
                  start={start}
                  end={end}
                  decimals={chart.decimals}
                  unit={chart.unit}
                  fitAll={fitAll}
                  locale={locale}
                  formatDay={formatDay}
                  ariaLabel={t('reports.history.chartLabel', {
                    defaultValue: '{{chart}} from {{start}} to {{end}}',
                    chart: chart.title,
                    start: formatDay(start),
                    end: formatDay(end),
                  })}
                  beyondAxisLabel={(count) =>
                    t('reports.history.beyondAxis', {
                      defaultValue_one: '{{count}} reading beyond the axis',
                      defaultValue_other: '{{count}} readings beyond the axis',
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
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-muted-foreground">
                <span>
                  {chart.mode === 'trend'
                    ? t('reports.history.trendNote', {
                        defaultValue:
                          'Line: {{days}}-day rolling average · dots: each reading',
                        days: smoothingDays(Math.max(end - start, DAY_MS)),
                      })
                    : t('reports.history.lineNote', 'Each dot is one reading')}
                  <span className="hidden sm:inline">
                    {' · '}
                    {t(
                      'reports.history.dragHint',
                      'drag across the chart to zoom'
                    )}
                  </span>
                </span>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <Checkbox
                    checked={fitAll}
                    onCheckedChange={(checked) => setFitAll(checked === true)}
                  />
                  {t('reports.history.fitAll', 'Fit every reading')}
                </label>
              </div>
              <details className="text-xs">
                <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
                  {t('reports.history.table', {
                    defaultValue_one: 'Data table ({{count}} reading)',
                    defaultValue_other: 'Data table ({{count}} readings)',
                    count: rows.length,
                  })}
                </summary>
                <div className="mt-2 max-h-64 overflow-auto rounded-md border">
                  <table className="w-full text-left tabular-nums">
                    <thead className="sticky top-0 bg-muted text-muted-foreground">
                      <tr>
                        <th className="px-3 py-1.5 font-medium">
                          {t('reports.history.tableDate', 'Date')}
                        </th>
                        <th className="px-3 py-1.5 text-right font-medium">
                          {chart.unit ||
                            t('reports.history.tableValue', 'Value')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(0, TABLE_LIMIT).map((row, index) => (
                        <tr
                          key={`${row.t}-${row.v}-${index}`}
                          className="border-t"
                        >
                          <td className="px-3 py-1">{formatDay(row.t)}</td>
                          <td className="px-3 py-1 text-right">
                            {value(row.v)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {rows.length > TABLE_LIMIT && (
                  <p className="mt-1 text-muted-foreground">
                    {t('reports.history.tableLimit', {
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
      </CardContent>
    </Card>
  );
};

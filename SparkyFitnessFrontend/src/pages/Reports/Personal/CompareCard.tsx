import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ChartErrorBoundary } from '@/pages/Errors/ChartErrorFallback';
import { type CheckGroup, CheckDropdown } from './CheckDropdown';
import {
  CompareChart,
  type CompareLane,
  type CompareMode,
} from './CompareChart';
import { RangeControl } from './RangeControl';
import { SLOT_COLORS } from './personalChartConfig';
import {
  type RangeSelection,
  type SeriesPoint,
  formatDay,
  resolveRange,
  timeToDay,
  trendWindowDays,
} from './personalSeries';

export interface CompareOption {
  key: string;
  label: string;
  unit: string;
  decimals: number;
  mode: 'trend' | 'line';
  points: SeriesPoint[];
}

/** How many measurements the panel compares at once. */
export const COMPARE_SLOTS = 4;

interface CompareCardProps {
  groups: CheckGroup[];
  options: ReadonlyMap<string, CompareOption>;
  /** One entry per colour; a measurement keeps its colour while it is shown. */
  slots: (string | null)[];
  onSlotsChange: (slots: (string | null)[]) => void;
  mode: CompareMode;
  onModeChange: (mode: CompareMode) => void;
  selection: RangeSelection;
  onSelectionChange: (selection: RangeSelection) => void;
  now: number;
}

const modeClass = (active: boolean): string =>
  `h-7 rounded-full px-3 text-xs font-semibold transition-colors ${
    active
      ? 'bg-white text-slate-900'
      : 'text-slate-400 hover:bg-white/10 hover:text-white'
  }`;

/** Up to four measurements side by side on one timeline. */
export const CompareCard = ({
  groups,
  options,
  slots,
  onSlotsChange,
  mode,
  onModeChange,
  selection,
  onSelectionChange,
  now,
}: CompareCardProps) => {
  const { t } = useTranslation();

  const lanes = useMemo(() => {
    const chosen: CompareLane[] = [];
    slots.forEach((key, index) => {
      const option = key ? options.get(key) : undefined;
      if (!option) return;
      chosen.push({ ...option, color: SLOT_COLORS[index] ?? '#338ced' });
    });
    return chosen;
  }, [slots, options]);

  const checked = useMemo(
    () => new Set(lanes.map((lane) => lane.key)),
    [lanes]
  );

  const firstPoint = useMemo(() => {
    let first: number | null = null;
    for (const lane of lanes) {
      const t0 = lane.points[0]?.t;
      if (t0 !== undefined && (first === null || t0 < first)) first = t0;
    }
    return first;
  }, [lanes]);

  const [start, end] = resolveRange(selection, firstPoint, now);

  const toggle = (key: string, next: boolean) => {
    const cleaned = Array.from({ length: COMPARE_SLOTS }, (_, index) => {
      const current = slots[index] ?? null;
      // A measurement that no longer exists gives its colour back.
      return current && options.has(current) ? current : null;
    });
    if (next) {
      if (cleaned.includes(key)) return;
      const free = cleaned.indexOf(null);
      if (free === -1) return;
      cleaned[free] = key;
    } else {
      const at = cleaned.indexOf(key);
      if (at !== -1) cleaned[at] = null;
    }
    onSlotsChange(cleaned);
  };

  const hasTrend = lanes.some((lane) => lane.mode === 'trend');

  return (
    <section
      aria-label={t('personalReports.compare.title', 'Compare')}
      className="rounded-3xl border border-white/10 bg-[#0c1524]/80 p-3.5 shadow-[0_20px_60px_-30px_rgba(0,0,0,0.9)] sm:p-6"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold text-slate-50">
            {t('personalReports.compare.title', 'Compare')}
          </h3>
          <p className="mt-1 text-sm text-slate-400">
            {t(
              'personalReports.compare.description',
              'Put up to four measurements on one timeline and read across them.'
            )}
          </p>
        </div>
        <RangeControl
          value={selection}
          onChange={onSelectionChange}
          shown={[start, end]}
          label={t(
            'personalReports.compare.range',
            'Date range for the comparison'
          )}
        />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <CheckDropdown
          button={t('personalReports.compare.choose', {
            defaultValue: 'Measurements · {{count}} of {{limit}}',
            count: lanes.length,
            limit: COMPARE_SLOTS,
          })}
          ariaLabel={t(
            'personalReports.compare.chooseLabel',
            'Choose measurements to compare'
          )}
          groups={groups}
          checked={checked}
          onToggle={toggle}
          limit={COMPARE_SLOTS}
          labels={{
            search: t('personalReports.picker.search', 'Search measurements'),
            all: t('personalReports.picker.all', 'Show all'),
            none: t('personalReports.picker.none', 'Hide all'),
            empty: t('personalReports.picker.empty', 'Nothing matches'),
            limit: t(
              'personalReports.compare.full',
              'Four at a time. Untick one to add another.'
            ),
          }}
        />
        {lanes.map((lane) => (
          <span
            key={lane.key}
            className="flex h-8 max-w-full items-center gap-2 rounded-full border border-white/10 bg-white/5 pl-3 pr-1 text-xs text-slate-100"
          >
            <span
              className="inline-block h-0.5 w-3 shrink-0 rounded"
              style={{ backgroundColor: lane.color }}
            />
            <span className="truncate">{lane.label}</span>
            <button
              type="button"
              aria-label={t('personalReports.compare.remove', {
                defaultValue: 'Remove {{name}}',
                name: lane.label,
              })}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white"
              onClick={() => toggle(lane.key, false)}
            >
              ×
            </button>
          </span>
        ))}
        <div
          role="group"
          aria-label={t('personalReports.compare.view', 'How to compare')}
          className="flex items-center gap-0.5 sm:ml-auto"
        >
          <button
            type="button"
            aria-pressed={mode === 'stacked'}
            className={modeClass(mode === 'stacked')}
            onClick={() => onModeChange('stacked')}
          >
            {t('personalReports.compare.stacked', 'Stacked')}
          </button>
          <button
            type="button"
            aria-pressed={mode === 'indexed'}
            className={modeClass(mode === 'indexed')}
            onClick={() => onModeChange('indexed')}
          >
            {t('personalReports.compare.indexed', '% change')}
          </button>
        </div>
      </div>

      {lanes.length === 0 ? (
        <p className="flex h-32 items-center justify-center text-center text-sm text-slate-400">
          {t(
            'personalReports.compare.empty',
            'Choose two or more measurements to line them up.'
          )}
        </p>
      ) : (
        <div className="mt-4 space-y-3">
          <ChartErrorBoundary>
            <CompareChart
              lanes={lanes}
              mode={mode}
              start={start}
              end={end}
              ariaLabel={t('personalReports.compare.chartLabel', {
                defaultValue:
                  'Comparison of {{names}} from {{start}} to {{end}}',
                names: lanes.map((lane) => lane.label).join(', '),
                start: formatDay(start),
                end: formatDay(end),
              })}
              emptyLabel={t(
                'personalReports.noneInRange',
                'Nothing in this range'
              )}
              averageLabel={t('personalReports.compare.average', 'avg')}
              onZoom={(from, to) =>
                onSelectionChange({
                  kind: 'custom',
                  start: timeToDay(from),
                  end: timeToDay(to),
                })
              }
            />
          </ChartErrorBoundary>
          <p className="text-xs text-slate-400">
            {mode === 'stacked'
              ? t(
                  'personalReports.compare.stackedNote',
                  'Each measurement keeps its own scale; the number on the right is its latest reading in the range.'
                )
              : t(
                  'personalReports.compare.indexedNote',
                  'Each line is the change since its first reading in the range, in percent.'
                )}
            {hasTrend && (
              <>
                {' '}
                {t('personalReports.compare.trendNote', {
                  defaultValue:
                    'Busy measurements are drawn as a {{days}}-day rolling average.',
                  days: trendWindowDays(start, end),
                })}
              </>
            )}
          </p>
        </div>
      )}
    </section>
  );
};

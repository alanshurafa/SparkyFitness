import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  HISTORY_RANGE_PRESETS,
  type HistoryRangePreset,
  type RangeSelection,
  timeToDay,
} from './historySeries';

interface HistoryRangeControlProps {
  value: RangeSelection;
  onChange: (value: RangeSelection) => void;
  /** The span currently shown, used to seed the custom dates. */
  shown: [number, number];
  label: string;
}

/** Preset spans plus a custom from/to pair. */
export const HistoryRangeControl = ({
  value,
  onChange,
  shown,
  label,
}: HistoryRangeControlProps) => {
  const { t } = useTranslation();
  const custom = value.kind === 'custom';
  const start = custom ? value.start : timeToDay(shown[0]);
  const end = custom ? value.end : timeToDay(shown[1]);

  const presetLabel: Record<HistoryRangePreset, string> = {
    '30d': t('reports.history.range.30d', '30D'),
    '90d': t('reports.history.range.90d', '90D'),
    '6m': t('reports.history.range.6m', '6M'),
    '1y': t('reports.history.range.1y', '1Y'),
    '2y': t('reports.history.range.2y', '2Y'),
    '5y': t('reports.history.range.5y', '5Y'),
    all: t('reports.history.range.all', 'All'),
  };

  return (
    <div className="flex flex-col items-start gap-2 sm:shrink-0 sm:items-end">
      <div
        role="group"
        aria-label={label}
        className="flex flex-wrap items-center gap-0.5"
      >
        {HISTORY_RANGE_PRESETS.map((preset) => {
          const active = !custom && value.preset === preset;
          return (
            <Button
              key={preset}
              type="button"
              size="sm"
              variant={active ? 'secondary' : 'ghost'}
              aria-pressed={active}
              className="h-7 rounded-full px-2.5 text-xs"
              onClick={() => onChange({ kind: 'preset', preset })}
            >
              {presetLabel[preset]}
            </Button>
          );
        })}
        <Button
          type="button"
          size="sm"
          variant={custom ? 'secondary' : 'ghost'}
          aria-pressed={custom}
          className="h-7 rounded-full px-2.5 text-xs"
          onClick={() => onChange({ kind: 'custom', start, end })}
        >
          {t('reports.history.range.custom', 'Custom')}
        </Button>
      </div>
      {custom && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <label className="flex items-center gap-1.5">
            {t('reports.history.range.from', 'From')}
            <Input
              type="date"
              className="h-8 w-[9.5rem] text-xs"
              value={value.start}
              max={value.end}
              onChange={(event) => {
                if (event.target.value) {
                  onChange({ ...value, start: event.target.value });
                }
              }}
            />
          </label>
          <label className="flex items-center gap-1.5">
            {t('reports.history.range.to', 'to')}
            <Input
              type="date"
              className="h-8 w-[9.5rem] text-xs"
              value={value.end}
              min={value.start}
              onChange={(event) => {
                if (event.target.value) {
                  onChange({ ...value, end: event.target.value });
                }
              }}
            />
          </label>
        </div>
      )}
    </div>
  );
};

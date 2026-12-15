import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import {
  RANGE_PRESETS,
  type RangeSelection,
  timeToDay,
} from './personalSeries';

interface RangeControlProps {
  value: RangeSelection;
  onChange: (value: RangeSelection) => void;
  /** The span currently shown, used to seed the custom dates. */
  shown: [number, number];
  label: string;
}

const chipClass = (active: boolean): string =>
  `h-7 rounded-full px-1.5 text-xs sm:px-2.5 font-semibold transition-colors ${
    active
      ? 'bg-white text-slate-900'
      : 'text-slate-400 hover:bg-white/10 hover:text-white'
  }`;

/** Preset spans plus a custom from/to pair. */
export const RangeControl = ({
  value,
  onChange,
  shown,
  label,
}: RangeControlProps) => {
  const { t } = useTranslation();
  const custom = value.kind === 'custom';
  const start = custom ? value.start : timeToDay(shown[0]);
  const end = custom ? value.end : timeToDay(shown[1]);

  return (
    <div className="flex flex-col items-start gap-2 sm:shrink-0 sm:items-end">
      <div
        role="group"
        aria-label={label}
        className="flex flex-wrap items-center gap-0.5 sm:flex-nowrap"
      >
        {RANGE_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            aria-pressed={!custom && value.preset === preset.id}
            className={chipClass(!custom && value.preset === preset.id)}
            onClick={() => onChange({ kind: 'preset', preset: preset.id })}
          >
            {preset.label}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={custom}
          className={chipClass(custom)}
          onClick={() => onChange({ kind: 'custom', start, end })}
        >
          {t('personalReports.range.custom', 'Custom')}
        </button>
      </div>
      {custom && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          <label className="flex items-center gap-1.5">
            {t('personalReports.range.from', 'From')}
            <Input
              type="date"
              className="h-8 w-[9.5rem] border-white/15 bg-white/5 text-xs text-slate-100 [color-scheme:dark]"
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
            {t('personalReports.range.to', 'to')}
            <Input
              type="date"
              className="h-8 w-[9.5rem] border-white/15 bg-white/5 text-xs text-slate-100 [color-scheme:dark]"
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

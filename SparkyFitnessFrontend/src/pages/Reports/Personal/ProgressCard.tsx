import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Syringe } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useSaveCheckInMeasurementsMutation } from '@/hooks/CheckIn/useCheckIn';
import Glp1LogInjection from '@/pages/Medications/Glp1LogInjection';
import type { Medication } from '@/types/medications';
import type { WeightProgress } from './personalProgress';
import { ZONE_COLORS, formatDay, formatValue } from './personalSeries';

export interface QuickLog {
  /** Today in the viewer's time zone, YYYY-MM-DD. */
  today: string;
  /** The unit weights are typed in, e.g. `lbs`. */
  weightUnit: string;
  toKg: (value: number) => number;
  /** Injected medications a shot can be logged for. */
  medications: readonly Medication[];
}

interface ProgressCardProps {
  progress: WeightProgress | null;
  unit: string;
  decimals: number;
  /** Absent while viewing someone else's data: nothing is logged for them here. */
  log: QuickLog | null;
}

const fieldClass =
  'h-9 border-white/15 bg-white/5 text-sm text-slate-100 [color-scheme:dark]';
const actionClass =
  'inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-200 disabled:opacity-50';

const Figure = ({
  label,
  value,
  unit,
  detail,
}: {
  label: string;
  value: string;
  unit: string;
  detail: string;
}) => (
  <div className="min-w-0">
    <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">
      {label}
    </p>
    <p className="mt-1 whitespace-nowrap text-xl font-semibold tracking-tight text-white sm:text-3xl">
      {value}
      <span className="ml-1 text-xs font-normal text-slate-400 sm:text-sm">
        {unit}
      </span>
    </p>
    <p className="mt-0.5 text-xs text-slate-400">{detail}</p>
  </div>
);

/**
 * The top of the personal reports tab: where the weight stands between its
 * start and the goal, how fast it is moving, and one-line logging of a
 * weigh-in or a shot.
 */
export const ProgressCard = ({
  progress,
  unit,
  decimals,
  log,
}: ProgressCardProps) => {
  const { t } = useTranslation();
  const saveWeight = useSaveCheckInMeasurementsMutation();
  const [weight, setWeight] = useState('');
  const [weighedOn, setWeighedOn] = useState('');
  const [shotFor, setShotFor] = useState<Medication | null>(null);

  if (!progress && !log) return null;

  const value = (v: number) => `${formatValue(v, decimals)} ${unit}`;
  const rate = (v: number) =>
    `${v > 0 ? '+' : v < 0 ? '−' : ''}${formatValue(Math.abs(v), 1)} ${unit}`;

  const typed = Number.parseFloat(weight);
  const canSave = Number.isFinite(typed) && typed > 0 && !saveWeight.isPending;
  const handleSaveWeight = () => {
    if (!log || !canSave) return;
    saveWeight.mutate(
      { entry_date: weighedOn || log.today, weight: log.toKg(typed) },
      { onSuccess: () => setWeight('') }
    );
  };

  const figures = () => {
    if (!progress) return null;
    const { start, goal, current, covered, fraction, paceSinceStart } =
      progress;
    const reached = Math.abs(current.gap) < 10 ** -decimals / 2;
    const percent = fraction === null ? null : Math.round(fraction * 100);
    const outlook =
      reached || current.weeklyRate === null
        ? null
        : current.status === 'toward-goal' && current.arrival !== null
          ? t('personalReports.progress.arrival', {
              defaultValue: 'At that rate the goal lands around {{date}}.',
              date: formatDay(current.arrival),
            })
          : current.status === 'away-from-goal'
            ? t(
                'personalReports.progress.away',
                'That is moving away from the goal.'
              )
            : current.status === 'too-far'
              ? t(
                  'personalReports.progress.tooFar',
                  'At that rate the goal is more than two years off.'
                )
              : null;
    return (
      <>
        <div className="grid grid-cols-3 gap-3 sm:gap-8">
          <Figure
            label={t('personalReports.progress.start', 'Start')}
            value={formatValue(start.value, decimals)}
            unit={unit}
            detail={
              start.from === 'firstDose'
                ? t('personalReports.progress.startDose', {
                    defaultValue: '{{date}} · first shot',
                    date: formatDay(start.t),
                  })
                : t('personalReports.progress.startFurthest', {
                    defaultValue: '{{date}} · furthest from the goal',
                    date: formatDay(start.t),
                  })
            }
          />
          <Figure
            label={t('personalReports.progress.now', 'Now')}
            value={formatValue(current.trend, decimals)}
            unit={unit}
            detail={t('personalReports.progress.nowDetail', {
              defaultValue: '7-day trend · {{change}} since the start',
              change: rate(current.trend - start.value),
            })}
          />
          <Figure
            label={t('personalReports.progress.goal', 'Goal')}
            value={formatValue(goal, decimals)}
            unit={unit}
            detail={
              reached
                ? t('personalReports.progress.reached', 'reached')
                : t('personalReports.progress.toGo', {
                    defaultValue: '{{distance}} to go',
                    distance: value(Math.abs(current.gap)),
                  })
            }
          />
        </div>

        {percent !== null && (
          <div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-label={t(
                'personalReports.progress.barLabel',
                'Share of the way from the start to the goal'
              )}
              className="h-2.5 overflow-hidden rounded-full bg-white/10"
            >
              <div
                className="h-full rounded-full"
                style={{
                  width: `${percent}%`,
                  backgroundColor: ZONE_COLORS.good,
                }}
              />
            </div>
            <p className="mt-2 text-sm text-slate-300">
              <span className="font-semibold text-slate-50">
                {t('personalReports.progress.percent', {
                  defaultValue: '{{percent}}% of the way',
                  percent,
                })}
              </span>
              {covered < 0 &&
                ` · ${t(
                  'personalReports.progress.behindStart',
                  'further from the goal than at the start'
                )}`}
            </p>
          </div>
        )}

        <p className="text-sm text-slate-300">
          {paceSinceStart !== null &&
            t('personalReports.progress.paceStart', {
              defaultValue: 'Since the start: {{rate}} a week.',
              rate: rate(paceSinceStart),
            })}{' '}
          {current.weeklyRate !== null
            ? t('personalReports.progress.paceRecent', {
                defaultValue: 'Last two weeks: {{rate}} a week.',
                rate: rate(current.weeklyRate),
              })
            : t(
                'personalReports.progress.paceUnknown',
                'Too few recent weigh-ins to say how the last two weeks went.'
              )}{' '}
          {outlook}
        </p>
      </>
    );
  };

  return (
    <section
      aria-label={t('personalReports.progress.title', 'Progress to goal')}
      className="space-y-5 rounded-3xl border border-white/10 bg-[#0c1524]/80 p-3.5 shadow-[0_20px_60px_-30px_rgba(0,0,0,0.9)] sm:p-6"
    >
      {figures()}

      {log && (
        <div
          className={`flex flex-wrap items-end gap-3 ${
            progress ? 'border-t border-white/10 pt-4' : ''
          }`}
        >
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            {t('personalReports.log.weight', {
              defaultValue: 'Weight ({{unit}})',
              unit: log.weightUnit,
            })}
            <Input
              type="number"
              inputMode="decimal"
              step="0.1"
              min="0"
              className={`${fieldClass} w-28`}
              value={weight}
              onChange={(event) => setWeight(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') handleSaveWeight();
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            {t('personalReports.log.day', 'Day')}
            <Input
              type="date"
              className={`${fieldClass} w-[9.5rem]`}
              value={weighedOn || log.today}
              max={log.today}
              onChange={(event) => setWeighedOn(event.target.value)}
            />
          </label>
          <button
            type="button"
            className={actionClass}
            disabled={!canSave}
            onClick={handleSaveWeight}
          >
            {saveWeight.isPending
              ? t('personalReports.log.saving', 'Saving…')
              : t('personalReports.log.saveWeight', 'Log weight')}
          </button>
          {log.medications.map((medication) => (
            <button
              key={medication.id}
              type="button"
              className={`${actionClass} sm:ml-auto`}
              onClick={() => setShotFor(medication)}
            >
              <Syringe aria-hidden="true" className="h-4 w-4" />
              {t('personalReports.log.shot', {
                defaultValue: 'Log {{name}} shot',
                name: medication.display_name || medication.name,
              })}
            </button>
          ))}
          <p className="basis-full text-xs text-slate-500">
            {t(
              'personalReports.log.weightNote',
              'A weight logged here becomes the check-in weight for that day, replacing one already there.'
            )}
          </p>
        </div>
      )}

      {shotFor && (
        <Dialog open onOpenChange={(open) => !open && setShotFor(null)}>
          <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
            <DialogHeader>
              <DialogTitle>
                {t('personalReports.log.shotTitle', {
                  defaultValue: 'Log a {{name}} shot',
                  name: shotFor.display_name || shotFor.name,
                })}
              </DialogTitle>
            </DialogHeader>
            <Glp1LogInjection med={shotFor} onLogged={() => setShotFor(null)} />
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
};

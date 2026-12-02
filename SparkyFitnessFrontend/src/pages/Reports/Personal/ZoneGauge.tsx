import {
  type ChartZones,
  DAY_MS,
  type SeriesPoint,
  ZONE_COLORS,
  formatDay,
  formatValue,
  readingNear,
  zoneFor,
  zoneSpans,
} from './personalSeries';
import { CHART_SURFACE } from './personalChartConfig';

interface ZoneGaugeProps {
  title: string;
  unit: string;
  decimals: number;
  zones: ChartZones;
  points: SeriesPoint[];
  now: number;
  /** Labels for the look-back rows, e.g. "30 days ago". */
  lookBackLabel: (days: number) => string;
  onSelect: () => void;
}

const LOOK_BACKS = [30, 90, 365];

interface GaugeRow {
  label: string;
  reading: SeriesPoint | null;
}
const CX = 110;
const CY = 108;
const RADIUS = 86;
const SWEEP_GAP = 0.02;

const polar = (ratio: number): [number, number] => {
  const angle = Math.PI * (1 - ratio);
  return [CX + RADIUS * Math.cos(angle), CY - RADIUS * Math.sin(angle)];
};

const arc = (from: number, to: number): string => {
  const [x0, y0] = polar(from);
  const [x1, y1] = polar(to);
  return `M${x0.toFixed(2)},${y0.toFixed(2)}A${RADIUS},${RADIUS} 0 0 1 ${x1.toFixed(2)},${y1.toFixed(2)}`;
};

/**
 * A half-dial for one metric: its reference ranges as arcs, the latest
 * reading as a marker, and the readings from about a month, a quarter and a
 * year earlier for comparison.
 */
export const ZoneGauge = ({
  title,
  unit,
  decimals,
  zones,
  points,
  now,
  lookBackLabel,
  onSelect,
}: ZoneGaugeProps) => {
  const latest = points[points.length - 1];
  if (!latest) return null;
  const ratioOf = (value: number) =>
    Math.min(1, Math.max(0, (value - zones.min) / (zones.max - zones.min)));
  const zone = zoneFor(zones, latest.v);
  const color = ZONE_COLORS[zone.tone];
  const [markerX, markerY] = polar(ratioOf(latest.v));
  const spans = zoneSpans(zones, zones.min, zones.max);

  // Frequent readings compare against a month, a quarter and a year back.
  // Sparse ones (lab results) rarely land near those dates, so they list the
  // results before the latest instead.
  const lookBacks: GaugeRow[] = LOOK_BACKS.map((days) => {
    const past = readingNear(points, now - days * DAY_MS, (days / 2) * DAY_MS);
    // The latest reading is not its own history.
    return {
      label: lookBackLabel(days),
      reading: past && past.t < latest.t ? past : null,
    };
  });
  const rows: GaugeRow[] =
    lookBacks.filter((row) => row.reading).length >= 2
      ? lookBacks
      : points
          .slice(-1 - LOOK_BACKS.length, -1)
          .reverse()
          .map((reading) => ({ label: formatDay(reading.t), reading }));

  return (
    <button
      type="button"
      onClick={onSelect}
      className="flex flex-col rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left transition-colors hover:border-white/25 hover:bg-white/[0.07]"
    >
      <div className="flex w-full items-baseline justify-between gap-2">
        <span className="truncate text-sm font-semibold text-slate-100">
          {title}
        </span>
        <span className="shrink-0 text-[11px] text-slate-400">
          {formatDay(latest.t)}
        </span>
      </div>
      <svg viewBox="0 0 220 124" className="mt-1 w-full" aria-hidden="true">
        {spans.map((span, index) => {
          const from = ratioOf(span.from) + (index === 0 ? 0 : SWEEP_GAP / 2);
          const to =
            ratioOf(span.to) - (index === spans.length - 1 ? 0 : SWEEP_GAP / 2);
          return (
            <path
              key={span.step.label}
              d={arc(from, to)}
              fill="none"
              stroke={ZONE_COLORS[span.step.tone]}
              strokeWidth={12}
              strokeLinecap="round"
              opacity={span.step === zone ? 1 : 0.32}
            />
          );
        })}
        <circle cx={markerX} cy={markerY} r={13} fill={color} opacity={0.3} />
        <circle
          cx={markerX}
          cy={markerY}
          r={7.5}
          fill="#f8fafc"
          stroke={CHART_SURFACE}
          strokeWidth={3}
        />
        <text
          x={CX}
          y={CY - 22}
          textAnchor="middle"
          fontSize={34}
          fontWeight={700}
          fill="#f8fafc"
        >
          {formatValue(latest.v, decimals)}
        </text>
        <text
          x={CX}
          y={CY - 4}
          textAnchor="middle"
          fontSize={11}
          fill="rgba(226, 232, 240, 0.62)"
        >
          {unit}
        </text>
      </svg>
      <div className="-mt-1 flex w-full items-center justify-center gap-1.5 text-sm font-semibold text-slate-100">
        <span
          className="inline-block h-2 w-2 rounded-full"
          style={{ backgroundColor: color }}
        />
        {zone.label}
      </div>
      <dl className="mt-3 w-full space-y-1 border-t border-white/10 pt-3 text-xs">
        {rows.map((row) => (
          <div
            key={row.label}
            className="flex items-center justify-between gap-2"
          >
            <dt className="text-slate-400">{row.label}</dt>
            <dd className="flex items-center gap-1.5 tabular-nums text-slate-200">
              {row.reading ? (
                <>
                  <span
                    className="inline-block h-1.5 w-1.5 rounded-full"
                    style={{
                      backgroundColor:
                        ZONE_COLORS[zoneFor(zones, row.reading.v).tone],
                    }}
                  />
                  {formatValue(row.reading.v, decimals)}
                </>
              ) : (
                <span className="text-slate-500">—</span>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </button>
  );
};

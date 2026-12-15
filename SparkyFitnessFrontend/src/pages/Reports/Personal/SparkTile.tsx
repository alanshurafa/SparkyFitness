import { useId } from 'react';
import {
  DAY_MS,
  type SeriesPoint,
  formatDay,
  formatValue,
  pointsInRange,
  readingNear,
  rollingMean,
} from './personalSeries';

interface SparkTileProps {
  title: string;
  unit: string;
  decimals: number;
  color: string;
  points: SeriesPoint[];
  now: number;
  /** e.g. "vs 30 days ago". */
  changeLabel: string;
  onSelect: () => void;
}

const WIDTH = 200;
const HEIGHT = 48;
const SPARK_DAYS = 180;

/** A headline number with its last six months drawn small underneath. */
export const SparkTile = ({
  title,
  unit,
  decimals,
  color,
  points,
  now,
  changeLabel,
  onSelect,
}: SparkTileProps) => {
  const gradientId = useId();
  const latest = points[points.length - 1];
  if (!latest) return null;

  const recent = pointsInRange(points, now - SPARK_DAYS * DAY_MS, now);
  // Sparse series (labs) may have nothing recent: fall back to the last few.
  // Daily series get a two-week average so the shape reads at this size.
  const spark =
    recent.length > 45
      ? rollingMean(recent, 14 * DAY_MS).flat()
      : recent.length >= 3
        ? recent
        : points.slice(-12);
  const first = spark[0] ?? latest;
  const tSpan = Math.max(1, (spark[spark.length - 1] ?? latest).t - first.t);
  let low = Infinity;
  let high = -Infinity;
  for (const point of spark) {
    low = Math.min(low, point.v);
    high = Math.max(high, point.v);
  }
  const vSpan = high - low || 1;
  const px = (point: SeriesPoint) => ((point.t - first.t) / tSpan) * WIDTH;
  const py = (point: SeriesPoint) =>
    4 + (1 - (point.v - low) / vSpan) * (HEIGHT - 8);
  const line = spark
    .map(
      (point, index) =>
        `${index === 0 ? 'M' : 'L'}${px(point).toFixed(1)},${py(point).toFixed(1)}`
    )
    .join('');

  const past = readingNear(points, latest.t - 30 * DAY_MS, 15 * DAY_MS);
  const change = past && past.t < latest.t ? latest.v - past.v : null;
  const shownChange =
    change === null ? null : formatValue(Math.abs(change), decimals);
  // Flat means it rounds to zero at the precision shown.
  const flat = change !== null && Math.abs(change) < 0.5 * 10 ** -decimals;
  const arrow = change === null || flat ? '■' : change > 0 ? '▲' : '▼';
  // A reading that is no longer fresh says so instead of claiming a trend.
  const stale = now - latest.t > 45 * DAY_MS;

  return (
    <button
      type="button"
      onClick={onSelect}
      className="flex min-w-0 flex-col rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left transition-colors hover:border-white/25 hover:bg-white/[0.07]"
    >
      <span className="line-clamp-2 w-full text-xs font-medium text-slate-400">
        {title}
      </span>
      <span className="mt-1 text-2xl font-semibold leading-8 text-slate-50">
        {formatValue(latest.v, decimals)}
        <span className="ml-1 text-xs font-normal text-slate-400">{unit}</span>
      </span>
      <span className="h-4 w-full truncate text-[11px] tabular-nums text-slate-400">
        {stale
          ? formatDay(latest.t)
          : shownChange !== null && `${arrow} ${shownChange} ${changeLabel}`}
      </span>
      {spark.length > 1 && (
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          className="mt-2 h-12 w-full"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.35} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <path
            d={`${line}L${WIDTH},${HEIGHT}L0,${HEIGHT}Z`}
            fill={`url(#${gradientId})`}
          />
          <path
            d={line}
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
    </button>
  );
};

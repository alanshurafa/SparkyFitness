import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  DAY_MS,
  type SeriesPoint,
  formatValue,
  joinedLine,
  nearestPoint,
  niceTicks,
  pointsInRange,
  rollingMeanRuns,
  runsNear,
  smoothingDays,
  timeTicks,
  valueDomain,
} from './historySeries';

interface HistoryTrendChartProps {
  points: readonly SeriesPoint[];
  color: string;
  /**
   * trend: faint readings under a rolling-average line.
   * line: readings joined directly (sparse series such as lab results).
   */
  mode: 'trend' | 'line';
  start: number;
  end: number;
  decimals: number;
  unit: string;
  fitAll: boolean;
  ariaLabel: string;
  locale: string;
  formatDay: (t: number) => string;
  beyondAxisLabel: (count: number) => string;
  /** Called with a dragged time span (mouse only). */
  onZoom?: (start: number, end: number) => void;
}

// Theme tokens, so the chart follows the app's light and dark themes.
const INK = 'hsl(var(--muted-foreground))';
const TEXT = 'hsl(var(--foreground))';
const GRID = 'hsl(var(--border))';
const SURFACE = 'hsl(var(--card))';

const linePath = (
  points: readonly SeriesPoint[],
  x: (t: number) => number,
  y: (v: number) => number
): string =>
  points
    .map(
      (point, index) =>
        `${index === 0 ? 'M' : 'L'}${x(point.t).toFixed(1)},${y(point.v).toFixed(1)}`
    )
    .join('');

/**
 * One measurement over a span of time, drawn as plain SVG so years of daily
 * readings stay quick: dots for readings, a rolling average joined across gaps
 * (or the readings joined directly for sparse series), the newest value at
 * the end of the line, a hover readout, and drag-to-zoom with a mouse.
 */
export const HistoryTrendChart = ({
  points,
  color,
  mode,
  start,
  end,
  decimals,
  unit,
  fitAll,
  ariaLabel,
  locale,
  formatDay,
  beyondAxisLabel,
  onZoom,
}: HistoryTrendChartProps) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<SeriesPoint | null>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const uid = useId();
  const washId = `${uid}-wash`;
  const clipId = `${uid}-clip`;

  useEffect(() => {
    const element = wrapRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      setWidth(Math.round(entries[0]?.contentRect.width ?? 0));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const narrow = width > 0 && width < 480;
  const height = narrow ? 240 : 320;
  const margin = {
    top: 16,
    right: narrow ? 50 : 60,
    bottom: 28,
    left: narrow ? 38 : 48,
  };
  const plotWidth = Math.max(10, width - margin.left - margin.right);
  const plotHeight = height - margin.top - margin.bottom;
  const baseline = margin.top + plotHeight;

  const model = useMemo(() => {
    const span = Math.max(end - start, DAY_MS);
    const windowMs = smoothingDays(span) * DAY_MS;
    const visible = pointsInRange(points, start, end);
    const values = visible.map((point) => point.v);
    // The newest reading in view always sits on the axis.
    const newest = visible[visible.length - 1];
    const [low, high] = valueDomain(values, newest ? [newest.v] : [], fitAll);
    // The average is taken over everything on record, then cut to the stretch
    // this view needs, so a line with readings beyond the view runs off its
    // edge instead of bending toward it.
    const runs =
      mode === 'trend' && visible.length > 0
        ? runsNear(
            rollingMeanRuns(points, windowMs),
            start - windowMs,
            end + windowMs
          )
        : [];
    let outside = 0;
    for (const value of values) if (value < low || value > high) outside++;
    return { span, windowMs, visible, low, high, runs, outside };
  }, [points, start, end, fitAll, mode]);

  const x = (t: number) => margin.left + ((t - start) / model.span) * plotWidth;
  const y = (v: number) =>
    margin.top + (1 - (v - model.low) / (model.high - model.low)) * plotHeight;
  const clampY = (v: number) => Math.min(baseline, Math.max(margin.top, y(v)));

  const yTicks = niceTicks(model.low, model.high, plotHeight < 232 ? 4 : 5);
  const xTicks = timeTicks(
    start,
    end,
    Math.max(2, Math.floor(plotWidth / 90)),
    locale
  );
  const tickDecimals = yTicks.some((tick) => !Number.isInteger(tick))
    ? Math.max(1, decimals)
    : 0;

  const timeAt = (clientX: number): number => {
    const box = wrapRef.current?.getBoundingClientRect();
    const px = clientX - (box?.left ?? 0) - margin.left;
    const ratio = Math.min(1, Math.max(0, px / plotWidth));
    return start + ratio * model.span;
  };

  const handleMove = (event: ReactPointerEvent<SVGRectElement>) => {
    const t = timeAt(event.clientX);
    if (drag) {
      setDrag({ from: drag.from, to: t });
      setHover(null);
      return;
    }
    setHover(nearestPoint(model.visible, t));
  };

  const handleDown = (event: ReactPointerEvent<SVGRectElement>) => {
    if (!onZoom || event.pointerType !== 'mouse' || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const t = timeAt(event.clientX);
    setDrag({ from: t, to: t });
  };

  const handleUp = () => {
    if (!drag) return;
    const from = Math.min(drag.from, drag.to);
    const to = Math.max(drag.from, drag.to);
    setDrag(null);
    if (onZoom && ((to - from) / model.span) * plotWidth > 8) onZoom(from, to);
  };

  const trend = mode === 'trend' ? joinedLine(model.runs, x, clampY) : null;
  // Readings per pixel decide how loud each dot may be.
  const crowding = model.visible.length / plotWidth;
  const newest = model.visible[model.visible.length - 1];
  const hoverX = hover ? x(hover.t) : 0;

  return (
    <div ref={wrapRef} className="relative w-full select-none">
      <div style={{ height }}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={ariaLabel}
            className="block"
          >
            <defs>
              <clipPath id={clipId}>
                <rect
                  x={margin.left}
                  y={margin.top - 6}
                  width={plotWidth}
                  height={plotHeight + 12}
                />
              </clipPath>
              <linearGradient id={washId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity={0.22} />
                <stop offset="100%" stopColor={color} stopOpacity={0} />
              </linearGradient>
            </defs>

            {yTicks.map((tick) => (
              <g key={tick}>
                <line
                  x1={margin.left}
                  x2={margin.left + plotWidth}
                  y1={y(tick)}
                  y2={y(tick)}
                  stroke={GRID}
                  strokeWidth={1}
                />
                <text
                  x={margin.left - 8}
                  y={y(tick) + 3.5}
                  fontSize={11}
                  textAnchor="end"
                  fill={INK}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {formatValue(tick, tickDecimals, locale)}
                </text>
              </g>
            ))}

            {xTicks.map((tick) => (
              <text
                key={tick.t}
                x={x(tick.t)}
                y={baseline + 20}
                fontSize={11}
                textAnchor="middle"
                fill={INK}
              >
                {tick.label}
              </text>
            ))}

            <g clipPath={`url(#${clipId})`}>
              {trend && (
                <path
                  d={`${trend.d}L${x(trend.tail.t).toFixed(1)},${baseline}L${x(
                    trend.head.t
                  ).toFixed(1)},${baseline}Z`}
                  fill={`url(#${washId})`}
                />
              )}
              {mode === 'trend' &&
                model.visible.map((point, index) => (
                  <circle
                    key={`${point.t}-${point.v}-${index}`}
                    cx={x(point.t)}
                    cy={clampY(point.v)}
                    r={crowding > 1 ? 1.1 : crowding > 0.4 ? 1.5 : 2.5}
                    fill={color}
                    opacity={crowding > 1 ? 0.3 : crowding > 0.4 ? 0.4 : 0.55}
                  />
                ))}
              {trend && (
                <path
                  d={trend.d}
                  fill="none"
                  stroke={color}
                  strokeWidth={2.25}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}
              {mode === 'line' && model.visible.length > 1 && (
                <path
                  d={linePath(model.visible, x, clampY)}
                  fill="none"
                  stroke={color}
                  strokeWidth={2.25}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}
              {mode === 'line' &&
                model.visible.length <= 120 &&
                model.visible.map((point, index) => (
                  <circle
                    key={`${point.t}-${point.v}-${index}`}
                    cx={x(point.t)}
                    cy={clampY(point.v)}
                    r={4}
                    fill={color}
                    stroke={SURFACE}
                    strokeWidth={2}
                  />
                ))}
            </g>

            {newest && (
              <g>
                <circle
                  cx={x(newest.t)}
                  cy={clampY(newest.v)}
                  r={4.5}
                  fill={color}
                  stroke={SURFACE}
                  strokeWidth={2}
                />
                <text
                  x={Math.min(x(newest.t) + 10, width - margin.right + 10)}
                  y={clampY(newest.v) + 4}
                  fontSize={12}
                  fontWeight={600}
                  fill={TEXT}
                >
                  {formatValue(newest.v, decimals, locale)}
                </text>
              </g>
            )}

            {hover && (
              <g pointerEvents="none">
                <line
                  x1={hoverX}
                  x2={hoverX}
                  y1={margin.top}
                  y2={baseline}
                  stroke={INK}
                  strokeWidth={1}
                />
                <circle
                  cx={hoverX}
                  cy={clampY(hover.v)}
                  r={5}
                  fill={color}
                  stroke={SURFACE}
                  strokeWidth={2}
                />
              </g>
            )}

            {drag && (
              <rect
                x={x(Math.min(drag.from, drag.to))}
                y={margin.top}
                width={Math.abs(x(drag.to) - x(drag.from))}
                height={plotHeight}
                fill={TEXT}
                opacity={0.1}
                pointerEvents="none"
              />
            )}

            <rect
              x={margin.left}
              y={margin.top}
              width={plotWidth}
              height={plotHeight}
              fill="transparent"
              style={{ touchAction: 'pan-y', cursor: 'crosshair' }}
              onPointerMove={handleMove}
              onPointerDown={handleDown}
              onPointerUp={handleUp}
              onPointerCancel={() => setDrag(null)}
              onPointerLeave={() => setHover(null)}
            />
          </svg>
        )}
      </div>

      {hover && (
        <div
          className="pointer-events-none absolute z-10 rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md"
          style={{
            top: 6,
            ...(hoverX > width * 0.6
              ? { right: width - hoverX + 12 }
              : { left: hoverX + 12 }),
          }}
        >
          <div className="mb-1 text-muted-foreground">{formatDay(hover.t)}</div>
          <div className="flex items-center gap-2 leading-5">
            <span
              className="inline-block h-0.5 w-3 rounded"
              style={{ backgroundColor: color }}
            />
            <span className="font-semibold tabular-nums">
              {formatValue(hover.v, decimals, locale)} {unit}
            </span>
          </div>
        </div>
      )}

      {model.outside > 0 && (
        <div className="mt-1 text-right text-[11px] text-muted-foreground">
          {beyondAxisLabel(model.outside)}
        </div>
      )}
    </div>
  );
};

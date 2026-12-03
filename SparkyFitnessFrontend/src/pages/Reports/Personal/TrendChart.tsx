import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type ChartZones,
  DAY_MS,
  type SeriesPoint,
  ZONE_COLORS,
  formatDay,
  formatValue,
  nearestPoint,
  niceTicks,
  pointsInRange,
  rollingMean,
  smoothingDays,
  timeTicks,
  valueDomain,
  zoneFor,
  zoneSpans,
} from './personalSeries';
import { CHART_SURFACE } from './personalChartConfig';
import { MARK_COUNT, markOf, markPath } from './personalSources';

export interface ChartSeries {
  id: string;
  label: string;
  color: string;
  points: SeriesPoint[];
  /**
   * trend: faint readings under a rolling-average line.
   * line: readings joined directly (sparse series such as lab results).
   */
  mode: 'trend' | 'line';
}

export interface ChartRefLine {
  value: number;
  label: string;
}

interface TrendChartProps {
  series: ChartSeries[];
  start: number;
  end: number;
  decimals: number;
  unit: string;
  refLines?: ChartRefLine[];
  /** Colours the plot by reference range; a lone series takes them too. */
  zones?: ChartZones;
  fitAll: boolean;
  ariaLabel: string;
  beyondAxisLabel: (count: number) => string;
  /** Called with a dragged time span (mouse only). */
  onZoom?: (start: number, end: number) => void;
  /**
   * The chart's sources, busiest first. With two or more, each reading takes
   * its source's marker and a strip under the axis shows when each source
   * was recording.
   */
  sourceOrder?: readonly string[];
}

// The tab always draws on its own dark panel, so the chrome is fixed.
const INK = 'rgba(226, 232, 240, 0.62)';
const TEXT = '#f1f5f9';
const GRID = 'rgba(148, 163, 184, 0.14)';
/** Height of one source's strip under the axis, and the room above them. */
const STRIP_STEP = 9;
const STRIP_GAP = 12;
const SMALL_MARKS = Array.from({ length: MARK_COUNT }, (_, shape) =>
  markPath(shape, 3)
);
const LINE_MARKS = Array.from({ length: MARK_COUNT }, (_, shape) =>
  markPath(shape, 4)
);
const STRIP_MARKS = Array.from({ length: MARK_COUNT }, (_, shape) =>
  markPath(shape, 2.6)
);

interface Hover {
  x: number;
  t: number;
  rows: { id: string; label: string; color: string; point: SeriesPoint }[];
}

const NO_SOURCES: readonly string[] = [];

const linePath = (
  points: SeriesPoint[],
  x: (t: number) => number,
  y: (v: number) => number
): string =>
  points
    .map(
      (point, index) =>
        `${index === 0 ? 'M' : 'L'}${x(point.t).toFixed(1)},${y(point.v).toFixed(1)}`
    )
    .join('');

export const TrendChart = ({
  series,
  start,
  end,
  decimals,
  unit,
  refLines,
  zones,
  fitAll,
  ariaLabel,
  beyondAxisLabel,
  onZoom,
  sourceOrder = NO_SOURCES,
}: TrendChartProps) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<Hover | null>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const uid = useId();
  const washId = `${uid}-wash`;
  const zoneStrokeId = `${uid}-zones`;
  const clipId = `${uid}-clip`;
  const glowId = `${uid}-glow`;

  useEffect(() => {
    const element = wrapRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width ?? 0;
      setWidth(Math.round(next));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const marked = sourceOrder.length > 1;
  const stripCount = marked ? Math.min(sourceOrder.length, MARK_COUNT) : 0;
  const stripsHeight = marked ? STRIP_GAP + stripCount * STRIP_STEP : 0;
  const height = (width > 0 && width < 480 ? 250 : 340) + stripsHeight;
  const single = series.length === 1;
  const zoned = single && zones !== undefined;
  const narrow = width > 0 && width < 480;
  const margin = {
    top: 16,
    right: single ? (narrow ? 50 : 60) : narrow ? 8 : 16,
    bottom: 28 + stripsHeight,
    left: narrow ? 38 : 48,
  };
  const plotWidth = Math.max(10, width - margin.left - margin.right);
  const plotHeight = height - margin.top - margin.bottom;
  const baseline = margin.top + plotHeight;

  const model = useMemo(() => {
    const span = Math.max(end - start, DAY_MS);
    const windowMs = smoothingDays(span) * DAY_MS;
    const visible = series.map((item) =>
      pointsInRange(item.points, start, end)
    );
    const values = visible.flatMap((points) => points.map((point) => point.v));
    // Reference lines and each series' newest reading always sit on the axis.
    const anchors = (refLines ?? []).map((line) => line.value);
    for (const points of visible) {
      const newest = points[points.length - 1];
      if (newest) anchors.push(newest.v);
    }
    const [low, high] = valueDomain(values, anchors, fitAll);
    const means = series.map((item) =>
      item.mode === 'trend'
        ? rollingMean(
            pointsInRange(item.points, start - windowMs, end + windowMs),
            windowMs
          )
        : []
    );
    let outside = 0;
    for (const value of values) if (value < low || value > high) outside++;
    return { span, visible, low, high, means, outside };
  }, [series, start, end, refLines, fitAll]);

  const x = (t: number) => margin.left + ((t - start) / model.span) * plotWidth;
  const y = (v: number) =>
    margin.top + (1 - (v - model.low) / (model.high - model.low)) * plotHeight;
  const clampY = (v: number) => Math.min(baseline, Math.max(margin.top, y(v)));

  const yTicks = niceTicks(model.low, model.high, plotHeight < 232 ? 4 : 5);
  const xTicks = timeTicks(start, end, Math.max(2, Math.floor(plotWidth / 90)));
  const tickDecimals = yTicks.some((tick) => !Number.isInteger(tick))
    ? Math.max(1, decimals)
    : 0;
  const spans = zones ? zoneSpans(zones, model.low, model.high) : [];

  // One strip per source: a tick wherever that source has a reading.
  const stripLeft = margin.left;
  const strips = useMemo(() => {
    if (stripCount === 0) return [];
    const columns = Array.from({ length: stripCount }, () => new Set<number>());
    for (const points of model.visible) {
      for (const point of points) {
        columns[markOf(sourceOrder, point.s)]?.add(
          Math.round(stripLeft + ((point.t - start) / model.span) * plotWidth)
        );
      }
    }
    return columns.map((column) => [...column]);
  }, [
    model.visible,
    model.span,
    sourceOrder,
    stripCount,
    stripLeft,
    start,
    plotWidth,
  ]);
  const colorOf = (item: ChartSeries, value: number): string =>
    zoned && zones ? ZONE_COLORS[zoneFor(zones, value).tone] : item.color;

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
    let best: SeriesPoint | null = null;
    for (const points of model.visible) {
      const candidate = nearestPoint(points, t);
      if (
        candidate &&
        (!best || Math.abs(candidate.t - t) < Math.abs(best.t - t))
      ) {
        best = candidate;
      }
    }
    if (!best) {
      setHover(null);
      return;
    }
    const anchor = best.t;
    // Readings from other series count as "the same moment" within half a
    // day, or within about ten pixels on long views.
    const tolerance = Math.max(DAY_MS / 2, (model.span / plotWidth) * 10);
    const rows: Hover['rows'] = [];
    series.forEach((item, index) => {
      const point = nearestPoint(model.visible[index] ?? [], anchor);
      if (point && Math.abs(point.t - anchor) <= tolerance) {
        rows.push({
          id: item.id,
          label: zoned && zones ? zoneFor(zones, point.v).label : item.label,
          color: colorOf(item, point.v),
          point,
        });
      }
    });
    setHover({ x: x(anchor), t: anchor, rows });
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

  const lastOf = (points: SeriesPoint[]) => points[points.length - 1];
  const endPoint = single ? lastOf(model.visible[0] ?? []) : undefined;
  const firstSeries = series[0];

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
              <filter
                id={glowId}
                filterUnits="userSpaceOnUse"
                x={0}
                y={0}
                width={width}
                height={height}
              >
                <feGaussianBlur stdDeviation={4} result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              {single && firstSeries && (
                <linearGradient id={washId} x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor={firstSeries.color}
                    stopOpacity={0.32}
                  />
                  <stop
                    offset="100%"
                    stopColor={firstSeries.color}
                    stopOpacity={0}
                  />
                </linearGradient>
              )}
              {zoned && (
                <linearGradient
                  id={zoneStrokeId}
                  gradientUnits="userSpaceOnUse"
                  x1={0}
                  x2={0}
                  y1={baseline}
                  y2={margin.top}
                >
                  {spans.flatMap((span) => {
                    const range = model.high - model.low;
                    const color = ZONE_COLORS[span.step.tone];
                    return [
                      <stop
                        key={`${span.step.label}-from`}
                        offset={(span.from - model.low) / range}
                        stopColor={color}
                      />,
                      <stop
                        key={`${span.step.label}-to`}
                        offset={(span.to - model.low) / range}
                        stopColor={color}
                      />,
                    ];
                  })}
                </linearGradient>
              )}
            </defs>

            {spans.map((span) => {
              const top = y(span.to);
              const bandHeight = y(span.from) - top;
              return (
                <g key={span.step.label}>
                  <rect
                    x={margin.left}
                    y={top}
                    width={plotWidth}
                    height={Math.max(0, bandHeight)}
                    fill={ZONE_COLORS[span.step.tone]}
                    opacity={0.07}
                  />
                  {bandHeight >= 18 && (
                    <text
                      x={margin.left + 8}
                      y={top + 14}
                      fontSize={10}
                      fill={INK}
                    >
                      {span.step.label}
                    </text>
                  )}
                </g>
              );
            })}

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
                  {formatValue(tick, tickDecimals)}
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

            {(refLines ?? []).map((line) => (
              <g key={line.label}>
                <line
                  x1={margin.left}
                  x2={margin.left + plotWidth}
                  y1={y(line.value)}
                  y2={y(line.value)}
                  stroke={INK}
                  strokeWidth={1}
                  strokeDasharray="5 4"
                  opacity={0.7}
                />
                <text
                  x={margin.left + plotWidth - 4}
                  y={y(line.value) - 4}
                  fontSize={10}
                  textAnchor="end"
                  fill={INK}
                >
                  {line.label}
                </text>
              </g>
            ))}

            <g clipPath={`url(#${clipId})`}>
              {series.map((item, index) => {
                const points = model.visible[index] ?? [];
                const segments = model.means[index] ?? [];
                // Readings per pixel decide how loud each dot may be.
                const crowding = points.length / plotWidth;
                const shaped = marked && crowding <= 0.4;
                const stroke = zoned ? `url(#${zoneStrokeId})` : item.color;
                return (
                  <g key={item.id}>
                    {single &&
                      !zoned &&
                      item.mode === 'trend' &&
                      segments.map((segment, segmentIndex) => {
                        const head = segment[0];
                        const tail = lastOf(segment);
                        if (!head || !tail) return null;
                        return (
                          <path
                            key={`area-${segmentIndex}`}
                            d={`${linePath(segment, x, clampY)}L${x(
                              tail.t
                            ).toFixed(1)},${baseline}L${x(head.t).toFixed(
                              1
                            )},${baseline}Z`}
                            fill={`url(#${washId})`}
                          />
                        );
                      })}
                    {item.mode === 'trend' &&
                      points.map((point, pointIndex) =>
                        shaped ? (
                          <path
                            key={`${point.t}-${point.v}-${pointIndex}`}
                            d={SMALL_MARKS[markOf(sourceOrder, point.s)]}
                            transform={`translate(${x(point.t).toFixed(1)},${clampY(point.v).toFixed(1)})`}
                            fill={colorOf(item, point.v)}
                            opacity={0.7}
                          />
                        ) : (
                          <circle
                            key={`${point.t}-${point.v}-${pointIndex}`}
                            cx={x(point.t)}
                            cy={clampY(point.v)}
                            r={crowding > 1 ? 1.1 : crowding > 0.4 ? 1.5 : 2.5}
                            fill={colorOf(item, point.v)}
                            opacity={
                              crowding > 1 ? 0.3 : crowding > 0.4 ? 0.4 : 0.55
                            }
                          />
                        )
                      )}
                    <g filter={`url(#${glowId})`}>
                      {item.mode === 'trend' &&
                        segments.map((segment, segmentIndex) => (
                          <path
                            key={`mean-${segmentIndex}`}
                            d={linePath(segment, x, clampY)}
                            fill="none"
                            stroke={stroke}
                            strokeWidth={2.25}
                            strokeLinejoin="round"
                            strokeLinecap="round"
                          />
                        ))}
                      {item.mode === 'line' && points.length > 1 && (
                        <path
                          d={linePath(points, x, clampY)}
                          fill="none"
                          stroke={stroke}
                          strokeWidth={2.25}
                          strokeLinejoin="round"
                          strokeLinecap="round"
                        />
                      )}
                    </g>
                    {item.mode === 'line' &&
                      points.length <= 120 &&
                      points.map((point, pointIndex) =>
                        marked ? (
                          <path
                            key={`${point.t}-${point.v}-${pointIndex}`}
                            d={LINE_MARKS[markOf(sourceOrder, point.s)]}
                            transform={`translate(${x(point.t).toFixed(1)},${clampY(point.v).toFixed(1)})`}
                            fill={colorOf(item, point.v)}
                            stroke={CHART_SURFACE}
                            strokeWidth={1.5}
                            strokeLinejoin="round"
                          />
                        ) : (
                          <circle
                            key={`${point.t}-${point.v}-${pointIndex}`}
                            cx={x(point.t)}
                            cy={clampY(point.v)}
                            r={4}
                            fill={colorOf(item, point.v)}
                            stroke={CHART_SURFACE}
                            strokeWidth={2}
                          />
                        )
                      )}
                  </g>
                );
              })}
            </g>

            {strips.map((columns, row) => {
              const top = baseline + 28 + STRIP_GAP / 2 + row * STRIP_STEP;
              return (
                <g key={sourceOrder[row] ?? row}>
                  <path
                    d={STRIP_MARKS[row]}
                    transform={`translate(${margin.left - 9},${top + 3})`}
                    fill={INK}
                  />
                  <line
                    x1={margin.left}
                    x2={margin.left + plotWidth}
                    y1={top + 3}
                    y2={top + 3}
                    stroke={GRID}
                    strokeWidth={1}
                  />
                  <path
                    d={columns.map((px) => `M${px},${top}v6`).join('')}
                    stroke={INK}
                    strokeWidth={1}
                    fill="none"
                    shapeRendering="crispEdges"
                  />
                </g>
              );
            })}

            {endPoint && firstSeries && (
              <g>
                <circle
                  cx={x(endPoint.t)}
                  cy={clampY(endPoint.v)}
                  r={9}
                  fill={colorOf(firstSeries, endPoint.v)}
                  opacity={0.25}
                />
                <circle
                  cx={x(endPoint.t)}
                  cy={clampY(endPoint.v)}
                  r={4.5}
                  fill={colorOf(firstSeries, endPoint.v)}
                  stroke={CHART_SURFACE}
                  strokeWidth={2}
                />
                <text
                  x={Math.min(x(endPoint.t) + 12, width - margin.right + 12)}
                  y={clampY(endPoint.v) + 4}
                  fontSize={12}
                  fontWeight={600}
                  fill={TEXT}
                >
                  {formatValue(endPoint.v, decimals)}
                </text>
              </g>
            )}

            {hover && (
              <g pointerEvents="none">
                <line
                  x1={hover.x}
                  x2={hover.x}
                  y1={margin.top}
                  y2={baseline}
                  stroke={INK}
                  strokeWidth={1}
                />
                {hover.rows.map((row) => (
                  <circle
                    key={row.id}
                    cx={x(row.point.t)}
                    cy={clampY(row.point.v)}
                    r={5}
                    fill={row.color}
                    stroke={CHART_SURFACE}
                    strokeWidth={2}
                  />
                ))}
              </g>
            )}

            {drag && (
              <rect
                x={x(Math.min(drag.from, drag.to))}
                y={margin.top}
                width={Math.abs(x(drag.to) - x(drag.from))}
                height={plotHeight}
                fill={TEXT}
                opacity={0.12}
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

      {hover && hover.rows.length > 0 && (
        <div
          className="pointer-events-none absolute z-10 rounded-lg border border-white/10 bg-slate-950/90 px-3 py-2 text-xs text-slate-100 shadow-xl backdrop-blur"
          style={{
            top: 6,
            ...(hover.x > width * 0.6
              ? { right: width - hover.x + 12 }
              : { left: hover.x + 12 }),
          }}
        >
          <div className="mb-1 text-slate-400">{formatDay(hover.t)}</div>
          {hover.rows.map((row) => (
            <div key={row.id} className="flex items-center gap-2 leading-5">
              <span
                className="inline-block h-0.5 w-3 rounded"
                style={{ backgroundColor: row.color }}
              />
              <span className="font-semibold tabular-nums">
                {formatValue(row.point.v, decimals)} {unit}
              </span>
              {(!single || zoned) && (
                <span className="text-slate-400">{row.label}</span>
              )}
              {row.point.s && (
                <span className="flex items-center gap-1 text-slate-300">
                  {marked && (
                    <svg
                      width="10"
                      height="10"
                      viewBox="-5 -5 10 10"
                      aria-hidden="true"
                    >
                      <path
                        d={STRIP_MARKS[markOf(sourceOrder, row.point.s)]}
                        fill="currentColor"
                      />
                    </svg>
                  )}
                  {row.point.s}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {model.outside > 0 && (
        <div className="mt-1 text-right text-[11px] text-slate-400">
          {beyondAxisLabel(model.outside)}
        </div>
      )}
    </div>
  );
};

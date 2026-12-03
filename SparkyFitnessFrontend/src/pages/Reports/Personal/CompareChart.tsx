import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { CHART_SURFACE } from './personalChartConfig';
import {
  DAY_MS,
  type SeriesPoint,
  formatDay,
  formatValue,
  nearestPoint,
  niceTicks,
  pointsInRange,
  rollingMean,
  smoothingDays,
  timeTicks,
  valueDomain,
} from './personalSeries';

export interface CompareLane {
  key: string;
  label: string;
  color: string;
  unit: string;
  decimals: number;
  mode: 'trend' | 'line';
  points: SeriesPoint[];
}

export type CompareMode = 'stacked' | 'indexed';

interface CompareChartProps {
  lanes: CompareLane[];
  mode: CompareMode;
  start: number;
  end: number;
  ariaLabel: string;
  emptyLabel: string;
  /** Marks a tooltip value read off a rolling average. */
  averageLabel: string;
  /** Called with a dragged time span (mouse only). */
  onZoom?: (start: number, end: number) => void;
}

const INK = 'rgba(226, 232, 240, 0.62)';
const TEXT = '#f1f5f9';
const GRID = 'rgba(148, 163, 184, 0.14)';

interface Hover {
  x: number;
  t: number;
  rows: { lane: number; point: SeriesPoint }[];
}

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

const signed = (value: number): string =>
  `${value > 0 ? '+' : value < 0 ? '−' : ''}${formatValue(Math.abs(value), 1)}%`;

/**
 * Several measurements on one timeline. Stacked gives each its own lane and
 * scale; indexed draws them together as percent change since the start of
 * the range. Either way there is one time axis and one cursor, never two
 * value scales on one plot.
 */
export const CompareChart = ({
  lanes,
  mode,
  start,
  end,
  ariaLabel,
  emptyLabel,
  averageLabel,
  onZoom,
}: CompareChartProps) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<Hover | null>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const uid = useId();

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
  const margin = {
    top: 8,
    right: narrow ? 8 : 16,
    bottom: 26,
    left: narrow ? 40 : 52,
  };
  const laneHead = 22;
  const lanePlot = narrow ? 84 : 108;
  const laneGap = 14;
  const laneHeight = laneHead + lanePlot;
  const indexedPlot = narrow ? 230 : 300;
  const plotWidth = Math.max(10, width - margin.left - margin.right);
  const bodyHeight =
    mode === 'stacked'
      ? lanes.length * laneHeight + Math.max(0, lanes.length - 1) * laneGap
      : indexedPlot;
  const height = margin.top + bodyHeight + margin.bottom;

  const model = useMemo(() => {
    const span = Math.max(end - start, DAY_MS);
    const windowMs = smoothingDays(span) * DAY_MS;
    const data = lanes.map((lane) => {
      const visible = pointsInRange(lane.points, start, end);
      const means =
        lane.mode === 'trend'
          ? rollingMean(
              pointsInRange(lane.points, start - windowMs, end + windowMs),
              windowMs
            )
          : [];
      const newest = visible[visible.length - 1];
      const [low, high] = valueDomain(
        visible.map((point) => point.v),
        newest ? [newest.v] : [],
        false
      );
      // What the line is drawn from: the average where there is one.
      const drawn = lane.mode === 'trend' ? means : [visible];
      let base: number | null = null;
      for (const segment of drawn) {
        const first = segment.find((point) => point.t >= start);
        if (first) {
          base = first.v;
          break;
        }
      }
      if (base === 0) base = null;
      // What the crosshair reads: the points the line is drawn through.
      const traced =
        lane.mode === 'trend'
          ? means.flat().filter((point) => point.t >= start && point.t <= end)
          : visible;
      return { visible, means, drawn, traced, low, high, newest, base };
    });
    const change: number[] = [0];
    for (const lane of data) {
      const { base } = lane;
      if (base === null) continue;
      for (const segment of lane.drawn) {
        for (const point of segment) {
          if (point.t >= start && point.t <= end) {
            change.push((point.v / base - 1) * 100);
          }
        }
      }
    }
    const [changeLow, changeHigh] = valueDomain(change, [0], true);
    return { span, data, changeLow, changeHigh };
  }, [lanes, start, end]);

  const x = (t: number) => margin.left + ((t - start) / model.span) * plotWidth;
  const laneTop = (index: number) =>
    margin.top + index * (laneHeight + laneGap) + laneHead;
  const xTicks = timeTicks(start, end, Math.max(2, Math.floor(plotWidth / 90)));
  const axisY = margin.top + bodyHeight;

  const laneY = (index: number) => {
    const lane = model.data[index];
    const top = laneTop(index);
    return (v: number) => {
      if (!lane) return top;
      const ratio = (v - lane.low) / (lane.high - lane.low);
      return Math.min(
        top + lanePlot,
        Math.max(top, top + (1 - ratio) * lanePlot)
      );
    };
  };
  const changeY = (percent: number) => {
    const ratio =
      (percent - model.changeLow) / (model.changeHigh - model.changeLow);
    return Math.min(
      margin.top + indexedPlot,
      Math.max(margin.top, margin.top + (1 - ratio) * indexedPlot)
    );
  };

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
    for (const lane of model.data) {
      const candidate = nearestPoint(lane.traced, t);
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
    const tolerance = Math.max(DAY_MS / 2, (model.span / plotWidth) * 10);
    const rows: Hover['rows'] = [];
    model.data.forEach((lane, index) => {
      const point = nearestPoint(lane.traced, anchor);
      if (point && Math.abs(point.t - anchor) <= tolerance) {
        rows.push({ lane: index, point });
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

  const changeTicks = niceTicks(model.changeLow, model.changeHigh, 5);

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
            {mode === 'stacked' &&
              lanes.map((lane, index) => {
                const data = model.data[index];
                if (!data) return null;
                const top = laneTop(index);
                const y = laneY(index);
                const clip = `${uid}-lane-${index}`;
                const crowding = data.visible.length / plotWidth;
                const ticks = niceTicks(data.low, data.high, 2);
                const tickDecimals = ticks.some(
                  (tick) => !Number.isInteger(tick)
                )
                  ? Math.max(1, lane.decimals)
                  : 0;
                const headline = data.newest;
                return (
                  <g key={lane.key}>
                    <clipPath id={clip}>
                      <rect
                        x={margin.left}
                        y={top - 4}
                        width={plotWidth}
                        height={lanePlot + 8}
                      />
                    </clipPath>
                    <rect
                      x={margin.left}
                      y={top - laneHead + 6}
                      width={10}
                      height={3}
                      rx={1.5}
                      fill={lane.color}
                    />
                    <text
                      x={margin.left + 16}
                      y={top - laneHead + 11}
                      fontSize={12}
                      fontWeight={600}
                      fill={TEXT}
                    >
                      {lane.label}
                      {lane.unit && (
                        <tspan fill={INK} fontWeight={400}>
                          {'  '}
                          {lane.unit}
                        </tspan>
                      )}
                    </text>
                    {headline && (
                      <text
                        x={margin.left + plotWidth}
                        y={top - laneHead + 11}
                        fontSize={12}
                        fontWeight={600}
                        textAnchor="end"
                        fill={TEXT}
                        style={{ fontVariantNumeric: 'tabular-nums' }}
                      >
                        {formatValue(headline.v, lane.decimals)}
                      </text>
                    )}
                    <rect
                      x={margin.left}
                      y={top}
                      width={plotWidth}
                      height={lanePlot}
                      rx={6}
                      fill="rgba(148, 163, 184, 0.04)"
                    />
                    {ticks.map((tick) => (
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
                          fontSize={10.5}
                          textAnchor="end"
                          fill={INK}
                          style={{ fontVariantNumeric: 'tabular-nums' }}
                        >
                          {formatValue(tick, tickDecimals)}
                        </text>
                      </g>
                    ))}
                    {data.visible.length === 0 && (
                      <text
                        x={margin.left + plotWidth / 2}
                        y={top + lanePlot / 2 + 4}
                        fontSize={11}
                        textAnchor="middle"
                        fill={INK}
                      >
                        {emptyLabel}
                      </text>
                    )}
                    <g clipPath={`url(#${clip})`}>
                      {lane.mode === 'trend' &&
                        crowding <= 0.4 &&
                        data.visible.map((point) => (
                          <circle
                            key={`${point.t}-${point.v}`}
                            cx={x(point.t)}
                            cy={y(point.v)}
                            r={1.6}
                            fill={lane.color}
                            opacity={0.45}
                          />
                        ))}
                      {data.drawn.map(
                        (segment, segmentIndex) =>
                          segment.length > 1 && (
                            <path
                              key={segmentIndex}
                              d={linePath(segment, x, y)}
                              fill="none"
                              stroke={lane.color}
                              strokeWidth={2}
                              strokeLinejoin="round"
                              strokeLinecap="round"
                            />
                          )
                      )}
                      {lane.mode === 'line' &&
                        data.visible.length <= 120 &&
                        data.visible.map((point) => (
                          <circle
                            key={`${point.t}-${point.v}`}
                            cx={x(point.t)}
                            cy={y(point.v)}
                            r={3.5}
                            fill={lane.color}
                            stroke={CHART_SURFACE}
                            strokeWidth={2}
                          />
                        ))}
                    </g>
                  </g>
                );
              })}

            {mode === 'indexed' && (
              <g>
                <clipPath id={`${uid}-indexed`}>
                  <rect
                    x={margin.left}
                    y={margin.top - 4}
                    width={plotWidth}
                    height={indexedPlot + 8}
                  />
                </clipPath>
                {changeTicks.map((tick) => (
                  <g key={tick}>
                    <line
                      x1={margin.left}
                      x2={margin.left + plotWidth}
                      y1={changeY(tick)}
                      y2={changeY(tick)}
                      stroke={tick === 0 ? INK : GRID}
                      strokeWidth={1}
                      opacity={tick === 0 ? 0.6 : 1}
                    />
                    <text
                      x={margin.left - 8}
                      y={changeY(tick) + 3.5}
                      fontSize={11}
                      textAnchor="end"
                      fill={INK}
                      style={{ fontVariantNumeric: 'tabular-nums' }}
                    >
                      {tick > 0 ? '+' : tick < 0 ? '−' : ''}
                      {formatValue(Math.abs(tick), 0)}%
                    </text>
                  </g>
                ))}
                <g clipPath={`url(#${uid}-indexed)`}>
                  {lanes.map((lane, index) => {
                    const data = model.data[index];
                    if (!data || data.base === null) return null;
                    const base = data.base;
                    const y = (v: number) => changeY((v / base - 1) * 100);
                    return (
                      <g key={lane.key}>
                        {data.drawn.map(
                          (segment, segmentIndex) =>
                            segment.length > 1 && (
                              <path
                                key={segmentIndex}
                                d={linePath(segment, x, y)}
                                fill="none"
                                stroke={lane.color}
                                strokeWidth={2}
                                strokeLinejoin="round"
                                strokeLinecap="round"
                              />
                            )
                        )}
                        {lane.mode === 'line' &&
                          data.visible.length <= 60 &&
                          data.visible.map((point) => (
                            <circle
                              key={`${point.t}-${point.v}`}
                              cx={x(point.t)}
                              cy={y(point.v)}
                              r={3.5}
                              fill={lane.color}
                              stroke={CHART_SURFACE}
                              strokeWidth={2}
                            />
                          ))}
                      </g>
                    );
                  })}
                </g>
              </g>
            )}

            {xTicks.map((tick) => (
              <text
                key={tick.t}
                x={x(tick.t)}
                y={axisY + 18}
                fontSize={11}
                textAnchor="middle"
                fill={INK}
              >
                {tick.label}
              </text>
            ))}

            {hover && (
              <g pointerEvents="none">
                <line
                  x1={hover.x}
                  x2={hover.x}
                  y1={margin.top}
                  y2={axisY}
                  stroke={INK}
                  strokeWidth={1}
                />
                {hover.rows.map((row) => {
                  const lane = lanes[row.lane];
                  const data = model.data[row.lane];
                  if (!lane || !data) return null;
                  if (mode === 'indexed' && data.base === null) return null;
                  const cy =
                    mode === 'stacked'
                      ? laneY(row.lane)(row.point.v)
                      : changeY((row.point.v / (data.base ?? 1) - 1) * 100);
                  return (
                    <circle
                      key={lane.key}
                      cx={x(row.point.t)}
                      cy={cy}
                      r={5}
                      fill={lane.color}
                      stroke={CHART_SURFACE}
                      strokeWidth={2}
                    />
                  );
                })}
              </g>
            )}

            {drag && (
              <rect
                x={x(Math.min(drag.from, drag.to))}
                y={margin.top}
                width={Math.abs(x(drag.to) - x(drag.from))}
                height={bodyHeight}
                fill={TEXT}
                opacity={0.12}
                pointerEvents="none"
              />
            )}

            <rect
              x={margin.left}
              y={margin.top}
              width={plotWidth}
              height={bodyHeight}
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
          {hover.rows.map((row) => {
            const lane = lanes[row.lane];
            const data = model.data[row.lane];
            if (!lane || !data) return null;
            return (
              <div key={lane.key} className="flex items-center gap-2 leading-5">
                <span
                  className="inline-block h-0.5 w-3 shrink-0 rounded"
                  style={{ backgroundColor: lane.color }}
                />
                <span className="font-semibold tabular-nums">
                  {formatValue(row.point.v, lane.decimals)} {lane.unit}
                </span>
                {lane.mode === 'trend' && (
                  <span className="text-slate-400">{averageLabel}</span>
                )}
                {mode === 'indexed' && data.base !== null && (
                  <span className="tabular-nums text-slate-300">
                    {signed((row.point.v / data.base - 1) * 100)}
                  </span>
                )}
                <span className="max-w-[9rem] truncate text-slate-400">
                  {lane.label}
                </span>
                {row.point.s && (
                  <span className="text-slate-300">{row.point.s}</span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

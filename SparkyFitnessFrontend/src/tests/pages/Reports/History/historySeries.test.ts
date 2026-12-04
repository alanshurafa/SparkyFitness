import {
  DAY_MS,
  dayToTime,
  dayValuesToPoints,
  joinedLine,
  monthsBefore,
  resolveRange,
  rollingMeanRuns,
  runsNear,
  timeToDay,
  valueDomain,
} from '@/pages/Reports/History/historySeries';

describe('dayValuesToPoints', () => {
  it('keeps one point per day and value, skips blanks, and sorts by day', () => {
    const points = dayValuesToPoints([
      { day: '2025-01-03', value: '12.5' },
      { day: '2025-01-01', value: 10 },
      { day: '2025-01-01T08:00:00', value: 10 },
      { day: '2025-01-02', value: null },
      { day: '2025-01-02', value: '' },
      { day: '2025-01-02', value: 'n/a' },
      { day: null, value: 4 },
    ]);
    expect(points.map((point) => [timeToDay(point.t), point.v])).toEqual([
      ['2025-01-01', 10],
      ['2025-01-03', 12.5],
    ]);
  });

  it('applies a unit conversion to each value', () => {
    const points = dayValuesToPoints(
      [{ day: '2025-01-01', value: 2 }],
      (value) => value * 10
    );
    expect(points[0]?.v).toBe(20);
  });
});

describe('monthsBefore', () => {
  it('clamps to the end of a shorter month', () => {
    expect(monthsBefore('2024-03-31', 1)).toBe('2024-02-29');
    expect(monthsBefore('2026-01-15', 12)).toBe('2025-01-15');
  });
});

describe('resolveRange', () => {
  const today = '2026-03-31';

  it('ends every preset on today and starts it the right span back', () => {
    const [start30, end] = resolveRange(
      { kind: 'preset', preset: '30d' },
      null,
      today
    );
    expect(timeToDay(end)).toBe(today);
    expect(timeToDay(start30)).toBe('2026-03-01');

    const [start6m] = resolveRange(
      { kind: 'preset', preset: '6m' },
      null,
      today
    );
    expect(timeToDay(start6m)).toBe('2025-09-30');
  });

  it('starts "All" just before the first reading', () => {
    const first = dayToTime('2015-06-01');
    const [start] = resolveRange(
      { kind: 'preset', preset: 'all' },
      first,
      today
    );
    expect(start).toBeLessThan(first);
    expect(first - start).toBeLessThan(60 * DAY_MS);
  });

  it('accepts a custom range given backwards', () => {
    const [start, end] = resolveRange(
      { kind: 'custom', start: '2025-05-10', end: '2025-05-01' },
      null,
      today
    );
    expect(timeToDay(start)).toBe('2025-05-01');
    expect(timeToDay(end)).toBe('2025-05-10');
  });
});

describe('rollingMeanRuns', () => {
  const at = (day: string, v: number) => ({ t: dayToTime(day), v });

  it('averages nearby readings and starts a new run after a long gap', () => {
    const runs = rollingMeanRuns(
      [
        at('2025-01-01', 10),
        at('2025-01-02', 20),
        at('2025-01-03', 30),
        at('2025-06-01', 50),
      ],
      5 * DAY_MS
    );
    expect(runs).toHaveLength(2);
    expect(runs[0]?.map((point) => point.v)).toEqual([20, 20, 20]);
    expect(runs[1]?.map((point) => point.v)).toEqual([50]);
  });

  it('keeps the nearest point on each side of a view', () => {
    const runs = [
      [at('2025-01-01', 1), at('2025-02-01', 2), at('2025-03-01', 3)],
    ];
    const near = runsNear(
      runs,
      dayToTime('2025-01-15'),
      dayToTime('2025-02-15')
    );
    expect(near[0]?.map((point) => point.v)).toEqual([1, 2, 3]);
  });
});

describe('joinedLine', () => {
  it('joins runs with a curve and needs two points', () => {
    const x = (t: number) => t / DAY_MS;
    const y = (v: number) => v;
    const line = joinedLine(
      [
        [
          { t: 0, v: 1 },
          { t: DAY_MS, v: 2 },
        ],
        [{ t: 10 * DAY_MS, v: 3 }],
      ],
      x,
      y
    );
    expect(line?.d).toMatch(
      /^M0\.0,1\.0L1\.0,2\.0C5\.5,2\.0 5\.5,3\.0 10\.0,3\.0$/
    );
    expect(joinedLine([[{ t: 0, v: 1 }]], x, y)).toBeNull();
  });
});

describe('valueDomain', () => {
  it('leaves out one extreme reading unless asked to fit everything', () => {
    const values = [...Array.from({ length: 40 }, (_, i) => 50 + (i % 5)), 900];
    const [, high] = valueDomain(values, [], false);
    expect(high).toBeLessThan(900);
    const [, fitHigh] = valueDomain(values, [], true);
    expect(fitHigh).toBeGreaterThan(900);
  });

  it('always covers the values it must include', () => {
    const [low] = valueDomain([10, 11, 12], [2], false);
    expect(low).toBeLessThan(2);
  });
});

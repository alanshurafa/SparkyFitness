import type { CheckInMeasurementsResponse } from '@workspace/shared';
import {
  type CategoryReadings,
  type CheckInField,
  type FieldDisplay,
  CHECK_IN_FIELDS,
  buildHistoryCharts,
} from '@/pages/Reports/History/buildHistoryCharts';

const checkIn = (
  day: string,
  values: Partial<Record<CheckInField, number>>
): CheckInMeasurementsResponse =>
  ({ entry_date: day, ...values }) as unknown as CheckInMeasurementsResponse;

const fields = Object.fromEntries(
  CHECK_IN_FIELDS.map((field) => [field, { title: field, unit: 'u' }])
) as Record<CheckInField, FieldDisplay>;
fields.weight = { title: 'Weight', unit: 'lbs', convert: (kg) => kg * 2 };

const category = (
  id: string,
  name: string,
  rows: CategoryReadings['rows'],
  extra: Partial<CategoryReadings['category']> = {}
): CategoryReadings => ({
  category: {
    id,
    name,
    display_name: null,
    measurement_type: 'units',
    data_type: 'numeric',
    ...extra,
  },
  rows,
});

const display = {
  title: (c: CategoryReadings['category']) => c.display_name ?? c.name,
  unit: (c: CategoryReadings['category']) => c.measurement_type,
  fromKg: (kg: number) => kg * 2,
  weightUnit: 'lbs',
};

describe('buildHistoryCharts', () => {
  it('charts check-in fields with readings, converting and skipping empty days', () => {
    const charts = buildHistoryCharts(
      [
        checkIn('2025-02-01', { weight: 80, steps: 0 }),
        checkIn('2025-02-02', { weight: 79.5, steps: 0 }),
      ],
      fields,
      [],
      display
    );
    expect(charts.map((chart) => chart.id)).toEqual(['checkin:weight']);
    const [weight] = charts;
    expect(weight?.points.map((point) => point.v)).toEqual([160, 159]);
    expect(weight?.unit).toBe('lbs');
    expect(weight?.mode).toBe('line');
  });

  it('charts every numeric custom category by title, after the check-ins', () => {
    const charts = buildHistoryCharts(
      [checkIn('2025-02-01', { waist: 90 })],
      fields,
      [
        category('c2', 'zinc_level', [{ date: '2025-01-01', value: '1.25' }]),
        category('c1', 'notes', [{ date: '2025-01-01', value: 'felt fine' }], {
          data_type: 'text',
        }),
        category(
          'c3',
          'pack_weight',
          [{ entry_date: '2025-01-05', value: 10 }],
          { measurement_type: 'kg', display_name: 'Backpack' }
        ),
        category('c4', 'never_logged', []),
      ],
      display
    );
    expect(charts.map((chart) => chart.id)).toEqual([
      'checkin:waist',
      'custom:c3',
      'custom:c2',
    ]);
    const backpack = charts.find((chart) => chart.id === 'custom:c3');
    expect(backpack?.title).toBe('Backpack');
    expect(backpack?.unit).toBe('lbs');
    expect(backpack?.points[0]?.v).toBe(20);
    expect(charts.find((chart) => chart.id === 'custom:c2')?.decimals).toBe(2);
  });

  it('draws a trend line once a series is dense', () => {
    const rows = Array.from({ length: 45 }, (_, i) => ({
      date: `2025-03-${String((i % 28) + 1).padStart(2, '0')}`,
      value: 100 + i,
    }));
    const [chart] = buildHistoryCharts(
      [],
      fields,
      [category('c1', 'daily_count', rows)],
      display
    );
    expect(chart?.mode).toBe('trend');
  });
});

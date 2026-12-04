import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { HistoryChartCard } from '@/pages/Reports/History/HistoryChartCard';
import type { HistoryChart } from '@/pages/Reports/History/buildHistoryCharts';
import { dayToTime, timeToDay } from '@/pages/Reports/History/historySeries';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const chart: HistoryChart = {
  id: 'custom:c1',
  section: 'custom',
  title: 'Sample measure',
  unit: 'u',
  decimals: 1,
  mode: 'line',
  color: '#2563eb',
  points: [
    { t: dayToTime('2026-01-10'), v: 12 },
    { t: dayToTime('2026-02-10'), v: 15 },
    { t: dayToTime('2026-03-10'), v: 14 },
  ],
};

const renderCard = (
  selection: Parameters<typeof HistoryChartCard>[0]['selection'],
  onSelectionChange = jest.fn()
) => {
  render(
    <HistoryChartCard
      chart={chart}
      selection={selection}
      onSelectionChange={onSelectionChange}
      today="2026-03-31"
      formatDay={(t) => timeToDay(t)}
    />
  );
  return onSelectionChange;
};

describe('HistoryChartCard', () => {
  it('sums up the readings in range and changes the range from the presets', () => {
    const onChange = renderCard({ kind: 'preset', preset: 'all' });

    expect(
      screen.getByRole('region', { name: 'Sample measure' })
    ).toBeInTheDocument();
    expect(screen.getByText('14.0 u')).toBeInTheDocument();
    expect(screen.getByText('+2.0 u')).toBeInTheDocument();
    expect(screen.getByText('since 2026-01-10')).toBeInTheDocument();
    expect(screen.getByText('3 readings')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    fireEvent.click(screen.getByRole('button', { name: '30D' }));
    expect(onChange).toHaveBeenCalledWith({ kind: 'preset', preset: '30d' });
  });

  it('leaves out the unit beside a title that already ends with it', () => {
    render(
      <HistoryChartCard
        chart={{ ...chart, title: 'Body Fat %', unit: '%' }}
        selection={{ kind: 'preset', preset: 'all' }}
        onSelectionChange={jest.fn()}
        today="2026-03-31"
        formatDay={(t) => timeToDay(t)}
      />
    );
    expect(
      screen.getByRole('heading', { name: 'Body Fat %' })
    ).toBeInTheDocument();
  });

  it('offers the whole history when nothing falls in the range', () => {
    const onChange = renderCard({
      kind: 'custom',
      start: '2025-01-01',
      end: '2025-02-01',
    });

    expect(screen.getByText('Nothing in this range')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all history' }));
    expect(onChange).toHaveBeenCalledWith({ kind: 'preset', preset: 'all' });
  });
});

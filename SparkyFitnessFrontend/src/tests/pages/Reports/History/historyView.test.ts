import {
  DEFAULT_HISTORY_VIEW,
  loadHistoryView,
  saveHistoryView,
} from '@/pages/Reports/History/historyView';

describe('History view storage', () => {
  beforeEach(() => window.localStorage.clear());

  it('keeps each person’s choices apart', () => {
    saveHistoryView('person-a', {
      all: { kind: 'preset', preset: '1y' },
      charts: { 'checkin:weight': { kind: 'preset', preset: '30d' } },
      hidden: ['custom:x'],
    });
    expect(loadHistoryView('person-a').all).toEqual({
      kind: 'preset',
      preset: '1y',
    });
    expect(loadHistoryView('person-a').hidden).toEqual(['custom:x']);
    expect(loadHistoryView('person-b')).toEqual(DEFAULT_HISTORY_VIEW);
  });

  it('saves and reads nothing without a person', () => {
    saveHistoryView(null, { ...DEFAULT_HISTORY_VIEW, hidden: ['a'] });
    expect(window.localStorage.length).toBe(0);
    expect(loadHistoryView(null)).toEqual(DEFAULT_HISTORY_VIEW);
  });

  it('drops stored values it does not recognise', () => {
    window.localStorage.setItem(
      'reports.history.view.person-a',
      JSON.stringify({
        all: { kind: 'preset', preset: '50y' },
        charts: {
          good: { kind: 'custom', start: '2025-01-01', end: '2025-02-01' },
          bad: { kind: 'custom', start: 'yesterday', end: '2025-02-01' },
        },
        hidden: ['ok', 3],
      })
    );
    const view = loadHistoryView('person-a');
    expect(view.all).toEqual(DEFAULT_HISTORY_VIEW.all);
    expect(Object.keys(view.charts)).toEqual(['good']);
    expect(view.hidden).toEqual(['ok']);

    window.localStorage.setItem('reports.history.view.person-a', '{not json');
    expect(loadHistoryView('person-a')).toEqual(DEFAULT_HISTORY_VIEW);
  });
});

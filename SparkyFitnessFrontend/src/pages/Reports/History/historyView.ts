/**
 * What the History tab remembers between visits: the range for every chart,
 * any chart's own range, and the charts someone unticked. It is kept in the
 * browser per person (`activeUserId`), so on a browser a family shares nobody
 * sees another person's choices.
 */
import { HISTORY_RANGE_PRESETS, type RangeSelection } from './historySeries';

export interface HistoryView {
  all: RangeSelection;
  charts: Record<string, RangeSelection>;
  /** Charts the person unticked. New measurements start out shown. */
  hidden: string[];
}

const STORAGE_PREFIX = 'reports.history.view.';
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const DEFAULT_HISTORY_VIEW: HistoryView = {
  all: { kind: 'preset', preset: 'all' },
  charts: {},
  hidden: [],
};

const isSelection = (value: unknown): value is RangeSelection => {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  if (candidate['kind'] === 'preset') {
    return HISTORY_RANGE_PRESETS.some(
      (preset) => preset === candidate['preset']
    );
  }
  return (
    candidate['kind'] === 'custom' &&
    typeof candidate['start'] === 'string' &&
    typeof candidate['end'] === 'string' &&
    DAY_PATTERN.test(candidate['start']) &&
    DAY_PATTERN.test(candidate['end'])
  );
};

const storageKey = (userId: string): string => `${STORAGE_PREFIX}${userId}`;

/** The view saved for `userId`, or the default when none (or a bad one) is. */
export const loadHistoryView = (userId: string | null): HistoryView => {
  if (!userId) return DEFAULT_HISTORY_VIEW;
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return DEFAULT_HISTORY_VIEW;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return DEFAULT_HISTORY_VIEW;
    }
    const stored = parsed as Record<string, unknown>;
    const charts: Record<string, RangeSelection> = {};
    if (typeof stored['charts'] === 'object' && stored['charts'] !== null) {
      for (const [id, value] of Object.entries(stored['charts'])) {
        if (isSelection(value)) charts[id] = value;
      }
    }
    const hidden = Array.isArray(stored['hidden'])
      ? stored['hidden'].filter(
          (item): item is string => typeof item === 'string'
        )
      : [];
    return {
      all: isSelection(stored['all'])
        ? stored['all']
        : DEFAULT_HISTORY_VIEW.all,
      charts,
      hidden,
    };
  } catch {
    return DEFAULT_HISTORY_VIEW;
  }
};

export const saveHistoryView = (
  userId: string | null,
  view: HistoryView
): void => {
  if (!userId) return;
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(view));
  } catch {
    // Private browsing or a full quota: the choices just do not persist.
  }
};

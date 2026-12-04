import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import i18n from 'i18next';
import type { CustomCategoriesResponse } from '@workspace/shared';
import { fetchCustomMeasurementsRange } from '@/api/CheckIn/checkInService';
import { checkInKeys } from '@/api/keys/checkin';
import {
  useCustomCategories,
  useRecentStandardMeasurements,
} from '@/hooks/CheckIn/useCheckIn';
import {
  type CategoryReadings,
  isChartableCategory,
} from '@/pages/Reports/History/buildHistoryCharts';

/** Far enough back to mean "everything on record". */
const HISTORY_START = '1900-01-01';

/**
 * Everything the History tab charts, over the whole record: every check-in
 * row, and every reading of each numeric custom category not in `excluded`
 * (by category name). Each chart filters this in the browser, so changing a
 * chart's range never refetches.
 */
export const useHistoryReportData = (
  userId: string | null,
  today: string,
  excluded: ReadonlySet<string>
) => {
  const categoriesQuery = useCustomCategories(userId);
  const checkInQuery = useRecentStandardMeasurements(HISTORY_START, today);

  const wanted = useMemo<CustomCategoriesResponse[]>(
    () =>
      (categoriesQuery.data ?? []).filter(
        (category) =>
          isChartableCategory(category) && !excluded.has(category.name)
      ),
    [categoriesQuery.data, excluded]
  );

  const ranges = useQueries({
    queries: wanted.map((category) => ({
      queryKey: checkInKeys.historyRange(
        category.id,
        today,
        userId ?? undefined
      ),
      queryFn: () =>
        fetchCustomMeasurementsRange(category.id, HISTORY_START, today),
      enabled: !!userId,
      meta: {
        errorMessage: i18n.t(
          'reports.history.loadCategoryFailed',
          'Failed to load a measurement for History.'
        ),
      },
    })),
    combine: (results) => ({
      rows: results.map((result) => result.data),
      isLoading: results.some((result) => result.isLoading),
      isError: results.some((result) => result.isError),
    }),
  });

  const categories = useMemo<CategoryReadings[]>(
    () =>
      wanted.map((category, index) => ({
        category,
        rows: ranges.rows[index] ?? [],
      })),
    [wanted, ranges.rows]
  );

  return {
    checkIns: checkInQuery.data ?? [],
    categories,
    isLoading:
      categoriesQuery.isLoading || checkInQuery.isLoading || ranges.isLoading,
    isError: categoriesQuery.isError || checkInQuery.isError || ranges.isError,
  };
};

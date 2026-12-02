import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { checkInKeys } from '@/api/keys/checkin';
import {
  type CustomRangeRow,
  fetchCustomMeasurementsRange,
} from '@/api/Reports/personalReportsApi';
import {
  useCustomCategories,
  useRecentStandardMeasurements,
} from '@/hooks/CheckIn/useCheckIn';

/** Far enough back to mean "everything on record". */
const HISTORY_START = '1900-01-01';

export interface PersonalCategoryData {
  /** The unit the category is stored in, e.g. `mg/dL`. */
  unit: string | null;
  rows: CustomRangeRow[];
}

/**
 * Full history for the personal reports tab: every check-in row plus every
 * reading of the named custom categories. Each chart filters this in the
 * browser, so changing a chart's range never refetches.
 */
export const usePersonalReportsData = (
  userId: string | null | undefined,
  today: string,
  categoryNames: string[]
) => {
  const categoriesQuery = useCustomCategories(userId);
  const checkInQuery = useRecentStandardMeasurements(HISTORY_START, today);

  const wanted = useMemo(
    () =>
      (categoriesQuery.data ?? []).filter((category) =>
        categoryNames.includes(category.name)
      ),
    [categoriesQuery.data, categoryNames]
  );

  const ranges = useQueries({
    queries: wanted.map((category) => ({
      queryKey: [
        ...checkInKeys.all,
        'customRange',
        category.id,
        HISTORY_START,
        today,
      ] as const,
      queryFn: () =>
        fetchCustomMeasurementsRange(category.id, HISTORY_START, today),
    })),
    combine: (results) => ({
      rows: results.map((result) => result.data),
      isLoading: results.some((result) => result.isLoading),
      isError: results.some((result) => result.isError),
    }),
  });

  const categories = useMemo(() => {
    const byName = new Map<string, PersonalCategoryData>();
    wanted.forEach((category, index) => {
      byName.set(category.name, {
        unit: category.measurement_type ?? null,
        rows: ranges.rows[index] ?? [],
      });
    });
    return byName;
  }, [wanted, ranges.rows]);

  return {
    checkIns: checkInQuery.data ?? [],
    categories,
    isLoading:
      categoriesQuery.isLoading || checkInQuery.isLoading || ranges.isLoading,
    isError: categoriesQuery.isError || checkInQuery.isError || ranges.isError,
  };
};

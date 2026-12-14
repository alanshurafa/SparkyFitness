import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import type { LabMarkerResponse, LabResultResponse } from '@workspace/shared';
import { checkInKeys } from '@/api/keys/checkin';
import { labKeys } from '@/api/keys/labs';
import {
  LAB_HISTORY_LIMIT,
  listLabMarkers,
  listLabResults,
} from '@/api/Labs/labResultsApi';
import {
  listInjections,
  listMedications,
} from '@/api/Medications/medicationService';
import {
  type CustomRangeRow,
  fetchCustomMeasurementsRange,
} from '@/api/Reports/personalReportsApi';
import {
  useCustomCategories,
  useRecentStandardMeasurements,
} from '@/hooks/CheckIn/useCheckIn';
import { useProfileQuery } from '@/hooks/Settings/useProfile';
import { medKeys } from '@/hooks/useMedications';
import {
  type InjectedMedication,
  injectionEvents,
} from '@/pages/Reports/Personal/personalEvents';

/** Far enough back to mean "everything on record". */
const HISTORY_START = '1900-01-01';

/** Categories that hold free text or raw payloads have nothing to chart. */
const UNCHARTABLE_TYPES = new Set(['text', 'json']);

export interface PersonalCategoryData {
  name: string;
  displayName: string | null;
  /** The unit the category is stored in, e.g. `mg/dL`. */
  unit: string | null;
  rows: CustomRangeRow[];
}

/**
 * Full history for the personal reports tab: every check-in row plus every
 * reading of every numeric custom category. Each chart filters this in the
 * browser, so changing a chart's range never refetches.
 */
export const usePersonalReportsData = (
  userId: string | null | undefined,
  today: string
) => {
  const categoriesQuery = useCustomCategories(userId);
  const checkInQuery = useRecentStandardMeasurements(HISTORY_START, today);

  const wanted = useMemo(
    () =>
      (categoriesQuery.data ?? []).filter(
        (category) =>
          !UNCHARTABLE_TYPES.has((category.data_type ?? '').toLowerCase())
      ),
    [categoriesQuery.data]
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
        name: category.name,
        displayName: category.display_name ?? null,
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

/**
 * What the personal reports tab draws on top of its measurements: every
 * logged injection of a GLP-1 medication, and the goal weight in kilograms.
 * Both are optional. They load beside the charts and never hold them up or
 * flag them as failed; a chart without them simply draws without them.
 */
export const usePersonalReportsExtras = (
  userId: string | null | undefined,
  /** False while viewing someone else's data: the goal is the viewer's own. */
  ownData: boolean
) => {
  const medicationsQuery = useQuery({
    queryKey: ['personalReports', 'medications', userId] as const,
    queryFn: () => listMedications(),
    enabled: !!userId,
  });

  const injected = useMemo(
    () =>
      (medicationsQuery.data ?? []).filter((medication) => medication.is_glp1),
    [medicationsQuery.data]
  );

  const injections = useQueries({
    queries: injected.map((medication) => ({
      // The app's own key for a medication's injections, so logging one
      // anywhere refreshes the marks here.
      queryKey: medKeys.injections(medication.id),
      queryFn: () => listInjections(medication.id),
    })),
    combine: (results) => results.map((result) => result.data),
  });

  const events = useMemo(() => {
    const medications: InjectedMedication[] = injected.map(
      (medication, index) => ({
        name: medication.display_name || medication.name,
        injections: injections[index] ?? [],
      })
    );
    return injectionEvents(medications);
  }, [injected, injections]);

  const profileQuery = useProfileQuery(ownData && userId ? userId : undefined);
  const goalKg = Number(profileQuery.data?.target_weight);

  return {
    events,
    /** The viewer's GLP-1 medications, the ones a shot can be logged for. */
    injected,
    goalWeightKg:
      ownData && Number.isFinite(goalKg) && goalKg > 0 ? goalKg : null,
  };
};

const NO_LAB_MARKERS: LabMarkerResponse[] = [];
const NO_LAB_RESULTS: LabResultResponse[] = [];

/**
 * Every lab-table result and the user's own lab markers. Like the extras,
 * they load beside the charts and never hold them up: while loading, or when
 * the lab routes fail, both lists are empty and the tab draws without them.
 */
export const usePersonalLabResults = (userId: string | null | undefined) => {
  // Under the lab keys, so saving or importing a result refreshes these too.
  const markersQuery = useQuery({
    queryKey: [...labKeys.all, 'personalReports', 'markers', userId] as const,
    queryFn: () => listLabMarkers({ suppressErrorToast: true }),
    enabled: !!userId,
    retry: false,
  });
  const resultsQuery = useQuery({
    queryKey: [...labKeys.all, 'personalReports', 'results', userId] as const,
    queryFn: () =>
      listLabResults(
        { limit: LAB_HISTORY_LIMIT },
        { suppressErrorToast: true }
      ),
    enabled: !!userId,
    retry: false,
  });
  return {
    markers: markersQuery.data ?? NO_LAB_MARKERS,
    results: resultsQuery.data ?? NO_LAB_RESULTS,
  };
};

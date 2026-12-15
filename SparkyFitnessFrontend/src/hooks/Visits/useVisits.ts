import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import i18n from 'i18next';
import * as pregnancyService from '@/api/Pregnancy/pregnancyService';
import type { HealthAppointmentBody } from '@/api/Pregnancy/pregnancyService';
import { pregnancyKeys } from '@/hooks/usePregnancy';

export type {
  HealthAppointment,
  HealthAppointmentBody,
} from '@/api/Pregnancy/pregnancyService';

// Visits are the same records the Cycle hub's Care tab lists, so they share
// its query key, and every write refreshes both places.
const invalidateVisits = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: pregnancyKeys.appointments() }),
    queryClient.invalidateQueries({ queryKey: ['pregnancy-overview'] }),
  ]);

/** Every visit, past and upcoming. */
export const useVisits = () =>
  useQuery({
    queryKey: [...pregnancyKeys.appointments(), false],
    queryFn: () => pregnancyService.listAppointments(false),
  });

export const useSaveVisit = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: HealthAppointmentBody }) =>
      id
        ? pregnancyService.updateAppointment(id, body)
        : pregnancyService.createAppointment(body),
    onSuccess: () => invalidateVisits(queryClient),
    meta: {
      errorMessage: i18n.t('visits.saveFailed', 'Could not save the visit'),
    },
  });
};

export const useDeleteVisit = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => pregnancyService.deleteAppointment(id),
    onSuccess: () => invalidateVisits(queryClient),
    meta: {
      errorMessage: i18n.t('visits.deleteFailed', 'Could not delete the visit'),
    },
  });
};

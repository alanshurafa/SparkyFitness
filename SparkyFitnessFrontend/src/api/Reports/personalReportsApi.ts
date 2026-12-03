import z from 'zod';
import { apiCall } from '@/api/api';

/** One reading of a custom measurement category, as the range endpoint sends it. */
const customRangeRowSchema = z.object({
  date: z.string(),
  hour: z.number().nullish(),
  value: z.union([z.string(), z.number()]).nullish(),
  /** Present once the server sends each row's source. */
  source: z.string().nullish(),
});

export type CustomRangeRow = z.infer<typeof customRangeRowSchema>;

/** Every reading of one custom category between two calendar days. */
export const fetchCustomMeasurementsRange = async (
  categoryId: string,
  startDate: string,
  endDate: string
): Promise<CustomRangeRow[]> => {
  const response = await apiCall(
    `/measurements/custom-measurements-range/${categoryId}/${startDate}/${endDate}`,
    { method: 'GET', suppress404Toast: true }
  );
  return z.array(customRangeRowSchema).parse(response);
};

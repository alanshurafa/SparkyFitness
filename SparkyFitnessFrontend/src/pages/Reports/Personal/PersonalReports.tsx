import { useMemo, useState } from 'react';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  usePersonalReportsData,
  usePersonalReportsExtras,
} from '@/hooks/Reports/usePersonalReports';
import { PersonalReportsView } from './PersonalReportsView';
import { buildPersonalCharts, decorateCharts } from './buildPersonalCharts';

/** The Reports > personal tab: loads full history and charts it. */
export const PersonalReports = () => {
  const { activeUserId, isActingOnBehalf } = useActiveUser();
  const { formatDateInUserTimezone, convertWeight, weightUnit } =
    usePreferences();
  const [now] = useState(() => Date.now());
  const today = formatDateInUserTimezone(new Date(now), 'yyyy-MM-dd');

  const { checkIns, categories, isLoading, isError } = usePersonalReportsData(
    activeUserId,
    today
  );

  const { events, goalWeightKg } = usePersonalReportsExtras(
    activeUserId,
    !isActingOnBehalf
  );

  // Built once, when the last request lands: with one request per measurement,
  // rebuilding every chart as each arrives would stall the page.
  const built = useMemo(
    () =>
      isLoading
        ? []
        : buildPersonalCharts(checkIns, categories, {
            unit: weightUnit,
            fromKg: (value) => convertWeight(value, 'kg', weightUnit),
          }),
    [isLoading, checkIns, categories, convertWeight, weightUnit]
  );

  const charts = useMemo(
    () =>
      decorateCharts(built, {
        events,
        goalWeight:
          goalWeightKg === null
            ? null
            : convertWeight(goalWeightKg, 'kg', weightUnit),
      }),
    [built, events, goalWeightKg, convertWeight, weightUnit]
  );

  return (
    <PersonalReportsView
      charts={charts}
      isLoading={isLoading}
      isError={isError}
      now={now}
    />
  );
};

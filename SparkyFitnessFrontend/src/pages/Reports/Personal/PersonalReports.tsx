import { useMemo, useState } from 'react';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import { usePersonalReportsData } from '@/hooks/Reports/usePersonalReports';
import { PersonalReportsView } from './PersonalReportsView';
import { buildPersonalCharts } from './buildPersonalCharts';

/** The Reports > personal tab: loads full history and charts it. */
export const PersonalReports = () => {
  const { activeUserId } = useActiveUser();
  const { formatDateInUserTimezone, convertWeight, weightUnit } =
    usePreferences();
  const [now] = useState(() => Date.now());
  const today = formatDateInUserTimezone(new Date(now), 'yyyy-MM-dd');

  const { checkIns, categories, isLoading, isError } = usePersonalReportsData(
    activeUserId,
    today
  );

  const charts = useMemo(
    () =>
      buildPersonalCharts(checkIns, categories, {
        unit: weightUnit,
        fromKg: (value) => convertWeight(value, 'kg', weightUnit),
      }),
    [checkIns, categories, convertWeight, weightUnit]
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

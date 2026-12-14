import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LAB_MARKER_PRESETS, type LabMarkerLabels } from '@workspace/shared';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  usePersonalLabResults,
  usePersonalReportsData,
  usePersonalReportsExtras,
} from '@/hooks/Reports/usePersonalReports';
import { PersonalReportsView } from './PersonalReportsView';
import { buildPersonalCharts, decorateCharts } from './buildPersonalCharts';
import { personalCategoryNames } from './personalChartConfig';
import { buildLabCharts, labDoubles } from './personalLabs';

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

  const { events, goalWeightKg, injected } = usePersonalReportsExtras(
    activeUserId,
    !isActingOnBehalf
  );

  // Logging is for the viewer's own record only.
  const log = useMemo(
    () =>
      isActingOnBehalf
        ? null
        : {
            today,
            weightUnit,
            toKg: (value: number) => convertWeight(value, weightUnit, 'kg'),
            medications: injected.filter((medication) => medication.is_active),
          },
    [isActingOnBehalf, today, weightUnit, convertWeight, injected]
  );

  // The lab tables load on their own and never hold the tab up; the charts
  // are rebuilt once more when they land.
  const lab = usePersonalLabResults(activeUserId);
  const { t } = useTranslation();
  const labels: LabMarkerLabels = useMemo(
    () =>
      Object.fromEntries(
        LAB_MARKER_PRESETS.map((p) => [
          p.key,
          t(`labs.markers.${p.key}`, p.displayName),
        ])
      ),
    [t]
  );
  const labCharts = useMemo(
    () => buildLabCharts(lab.markers, lab.results, labels),
    [lab.markers, lab.results, labels]
  );

  // Built once, when the last request lands: with one request per measurement,
  // rebuilding every chart as each arrives would stall the page.
  const built = useMemo(
    () =>
      isLoading
        ? []
        : [
            ...buildPersonalCharts(
              checkIns,
              categories,
              {
                unit: weightUnit,
                fromKg: (value) => convertWeight(value, 'kg', weightUnit),
              },
              // A "(lab)" category the lab tables also hold is charted once,
              // from the lab tables.
              labDoubles(
                categories.keys(),
                labCharts.names,
                personalCategoryNames()
              )
            ),
            ...labCharts.charts,
          ],
    [isLoading, checkIns, categories, convertWeight, weightUnit, labCharts]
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
      log={log}
    />
  );
};

const GARMIN_SYNC_PHASES = ['health', 'activities', 'nutrition'] as const;

/**
 * How many days before today the hourly scheduled sync re-requests.
 *
 * A watch that only reaches Garmin Connect after a day's last scheduled pull
 * (phone in a drawer, no Bluetooth contact overnight) would otherwise leave
 * that day frozen at a partial figure, because the scheduled sync used to ask
 * for today only. Re-pulling a short window each run lets the next hourly
 * sync correct it; the per-chunk upserts are idempotent so the extra days
 * are cheap. The on-demand sync from chat reaches back no further.
 */
export const GARMIN_SCHEDULED_SYNC_LOOKBACK_DAYS = 3;

type GarminSyncPhase = (typeof GARMIN_SYNC_PHASES)[number];
type GarminSyncPhaseResult = Record<string, unknown> | null;
export type GarminSyncResult = Record<GarminSyncPhase, GarminSyncPhaseResult>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getGarminSyncPhaseErrors(result: GarminSyncResult) {
  return GARMIN_SYNC_PHASES.filter((phase) => {
    const phaseResult = result[phase];
    if (!isRecord(phaseResult)) return false;
    const hasFatalError = typeof phaseResult.error === 'string';
    const hasPartialErrors =
      Array.isArray(phaseResult.partialErrors) &&
      phaseResult.partialErrors.length > 0;
    return hasFatalError || hasPartialErrors;
  });
}

// The connection-level codes formatGarminMicroserviceError puts in a phase's
// error text when the microservice could not be reached at all.
const UNREACHABLE_CODES = /\b(?:ECONNREFUSED|ETIMEDOUT|ENOTFOUND)\b/;

/** Whether a failed phase says the Garmin microservice was not reachable. */
function isGarminServiceUnreachable(result: GarminSyncResult): boolean {
  return getGarminSyncPhaseErrors(result).some((phase) => {
    const phaseResult = result[phase];
    if (!isRecord(phaseResult)) return false;
    const messages = [
      phaseResult.error,
      ...(Array.isArray(phaseResult.partialErrors)
        ? phaseResult.partialErrors
        : []),
    ];
    return messages.some(
      (message) =>
        typeof message === 'string' && UNREACHABLE_CODES.test(message)
    );
  });
}

export { getGarminSyncPhaseErrors, isGarminServiceUnreachable };

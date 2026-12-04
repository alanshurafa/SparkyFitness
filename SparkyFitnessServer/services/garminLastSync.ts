import { log } from '../config/logging.js';
import externalProviderRepository from '../models/externalProviderRepository.js';
import { getGarminSyncPhaseErrors } from './garminSyncResult.js';
import type { GarminSyncResult } from './garminSyncResult.js';

/**
 * Bookkeeping after a manual Garmin sync: `last_sync_at` moves only when every
 * phase succeeded. Returns the phases that failed.
 */
export async function recordGarminManualSync(
  userId: string,
  result: GarminSyncResult
) {
  const failedPhases = getGarminSyncPhaseErrors(result);
  if (failedPhases.length > 0) {
    log(
      'warn',
      `[garminSync] Skipping Garmin last_sync_at update for user ${userId}; failed phases: ${failedPhases.join(', ')}`
    );
    return failedPhases;
  }
  const provider =
    await externalProviderRepository.getExternalDataProviderByUserIdAndProviderName(
      userId,
      'garmin'
    );
  if (provider) {
    await externalProviderRepository.updateProviderLastSync(
      provider.id,
      new Date()
    );
  }
  return failedPhases;
}

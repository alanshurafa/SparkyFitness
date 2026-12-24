import { getSystemClient } from '../db/poolManager.js';

/**
 * Whether the person has Garmin connected. Providers whose data repeats what
 * the watch already reports leave that part to Garmin while it is.
 */
export async function hasActiveGarminProvider(
  userId: string
): Promise<boolean> {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      `SELECT 1 FROM external_data_providers
       WHERE user_id = $1 AND provider_type = 'garmin' AND is_active = TRUE
       LIMIT 1`,
      [userId]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}

/**
 * One workout recorded by several devices (a watch and a ring, or a watch and
 * the phone's health platform). Every recording is kept; these rules decide
 * which of them belong together and which figure counts.
 */

/** Recordings are one session when they overlap for at least this share of the shorter one. */
const SAME_SESSION_MIN_OVERLAP = 0.5;
/** A source that recorded less than this share of the longest one caught only part of the session. */
const COMPLETE_SHARE = 0.5;

/** A source as compared between entries: `garmin` and `Garmin ` are one device. */
export function sourceKey(source: string | null | undefined): string {
  return (source ?? '').trim().toLowerCase();
}

export interface TimedRecording {
  day: string;
  source: string | null;
  startMs: number;
  endMs: number;
}

/**
 * Groups of recordings that are one session, each holding at least two
 * sources. Two recordings of the same source are never matched with each
 * other: a device does not record one workout twice.
 */
export function groupSameSessions<T extends TimedRecording>(
  recordings: readonly T[]
): T[][] {
  const groupOf = recordings.map((_, index) => index);
  const find = (index: number): number => {
    let at = index;
    while (groupOf[at] !== at) at = groupOf[at]!;
    return at;
  };
  recordings.forEach((a, i) => {
    recordings.slice(i + 1).forEach((b, offset) => {
      if (a.day !== b.day || sourceKey(a.source) === sourceKey(b.source))
        return;
      const shorter = Math.min(a.endMs - a.startMs, b.endMs - b.startMs);
      const overlap =
        Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs);
      if (shorter > 0 && overlap >= SAME_SESSION_MIN_OVERLAP * shorter)
        groupOf[find(i + 1 + offset)] = find(i);
    });
  });
  const groups = new Map<number, T[]>();
  recordings.forEach((recording, index) => {
    const key = find(index);
    groups.set(key, [...(groups.get(key) ?? []), recording]);
  });
  return [...groups.values()].filter((group) => group.length > 1);
}

export interface DeviceEntry {
  source: string | null;
  duration_minutes?: number | null;
  avg_heart_rate?: number | null;
  calories_burned: number;
}

export interface CountedDevice<T> {
  /** The entries of the device whose recording counts. */
  main: T[];
  /** The other devices' entries for the same session, which count nothing. */
  others: T[];
  /** The figure the main entries count together, or null for their own. */
  calories: number | null;
}

/**
 * Picks what one session counts from the devices that recorded it. A device
 * that measured heart rate during the workout is taken over one that did not;
 * between equals the average counts. A device that caught only part of the
 * session, or has no calories, is used only when there is nothing better.
 */
export function countDevices<T extends DeviceEntry>(
  entries: readonly T[]
): CountedDevice<T> {
  const bySource = new Map<string, T[]>();
  for (const entry of entries) {
    const key = sourceKey(entry.source);
    bySource.set(key, [...(bySource.get(key) ?? []), entry]);
  }
  const devices = [...bySource]
    .map(([key, rows]) => ({
      key,
      rows,
      minutes: rows.reduce(
        (sum, row) => sum + (Number(row.duration_minutes) || 0),
        0
      ),
      calories: rows.reduce(
        (sum, row) => sum + (Number(row.calories_burned) || 0),
        0
      ),
      measured: rows.some((row) => Number(row.avg_heart_rate) > 0),
    }))
    .sort((a, b) => b.minutes - a.minutes || (a.key < b.key ? -1 : 1));
  const longest = devices[0]?.minutes ?? 0;
  const prefer = (
    from: typeof devices,
    keep: (device: (typeof devices)[number]) => boolean
  ) => {
    const kept = from.filter(keep);
    return kept.length > 0 ? kept : from;
  };
  let counted = prefer(devices, (d) => d.calories > 0);
  counted = prefer(counted, (d) => d.minutes >= COMPLETE_SHARE * longest);
  counted = prefer(counted, (d) => d.measured);
  const main = counted[0]?.rows ?? [];
  return {
    main,
    others: entries.filter((entry) => !main.includes(entry)),
    calories:
      counted.length > 1
        ? counted.reduce((sum, d) => sum + d.calories, 0) / counted.length ||
          null
        : null,
  };
}

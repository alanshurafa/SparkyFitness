/**
 * How far a weight series has come from where it started toward a goal:
 * the start, the share of the way covered, and the pace since the start
 * beside the pace of the last two weeks. Nothing here touches React or the
 * network.
 */
import { computeWeightTrend } from '@workspace/shared';
import type { ChartEvent } from './personalEvents';
import { type GoalProgress, goalProgress } from './personalGoal';
import {
  DAY_MS,
  type SeriesPoint,
  dayToTime,
  timeToDay,
} from './personalSeries';

export interface WeightProgress {
  start: {
    t: number;
    /** The smoothed weight on the start day. */
    value: number;
    /**
     * `firstDose`: the day of the first logged injection. `furthest`: with
     * no injections on record, the day the trend stood furthest from the goal.
     */
    from: 'firstDose' | 'furthest';
  };
  goal: number;
  /** Where the trend stands now, and the last two weeks' pace. */
  current: GoalProgress;
  /** Movement toward the goal since the start; negative when it moved away. */
  covered: number;
  /** `covered` as a share of the way, 0 to 1. Null when it started at the goal. */
  fraction: number | null;
  /** Change per week from the start to now. Null inside the first two weeks. */
  paceSinceStart: number | null;
}

/** Shorter than this, a pace since the start is mostly noise. */
const MIN_PACE_DAYS = 14;
/** A start this close to the goal has no "way" to measure a share of. */
const AT_GOAL = 0.05;

/**
 * Progress of `points` (any one unit, oldest first) toward `goal` in the same
 * unit. `events` are the logged injections, oldest first; the first one marks
 * the start. Null when there is no goal or nothing to measure it against.
 */
export const weightProgress = (
  points: readonly SeriesPoint[],
  goal: number | null | undefined,
  events: readonly ChartEvent[],
  now: number
): WeightProgress | null => {
  const current = goalProgress(points, goal, now);
  if (!current || goal == null) return null;
  const trend = computeWeightTrend(
    points.map((point) => ({ date: timeToDay(point.t), weight: point.v }))
  );
  const first = trend[0];
  const last = trend[trend.length - 1];
  if (!first || !last) return null;

  const firstDose = events[0]?.t;
  let chosen = first;
  if (firstDose !== undefined) {
    // The last weigh-in on or before the first dose; days are YYYY-MM-DD, so
    // they compare as text. A dose before any weigh-in starts at the first.
    const doseDay = timeToDay(firstDose);
    for (const point of trend) {
      if (point.date > doseDay) break;
      chosen = point;
    }
  } else {
    const side = Math.sign(last.trend - goal) || 1;
    for (const point of trend) {
      if (side * (point.trend - goal) > side * (chosen.trend - goal)) {
        chosen = point;
      }
    }
  }

  const span = Math.abs(chosen.trend - goal);
  const toward = Math.sign(goal - chosen.trend) || 1;
  const covered = (last.trend - chosen.trend) * toward;
  const days = (dayToTime(last.date) - dayToTime(chosen.date)) / DAY_MS;
  return {
    start: {
      t: dayToTime(chosen.date),
      value: chosen.trend,
      from: firstDose !== undefined ? 'firstDose' : 'furthest',
    },
    goal,
    current,
    covered,
    fraction: span < AT_GOAL ? null : Math.min(1, Math.max(0, covered / span)),
    paceSinceStart:
      days >= MIN_PACE_DAYS ? (last.trend - chosen.trend) / (days / 7) : null,
  };
};

/**
 * Where a weight series stands against a goal weight. It uses the same
 * smoothed trend and two-week rate as the rest of the app, so the date here
 * agrees with the one the measurement charts show.
 */
import {
  type GoalForecastStatus,
  assessGoalForecast,
  computeWeightTrend,
  summarizeWeightTrend,
} from '@workspace/shared';
import {
  DAY_MS,
  type SeriesPoint,
  dayToTime,
  timeToDay,
} from './personalSeries';

export interface GoalProgress {
  /** The smoothed weight the pace is measured from. */
  trend: number;
  /** Trend minus goal: positive while above it. */
  gap: number;
  status: GoalForecastStatus;
  /** Change per week over the last two weeks of trend. */
  weeklyRate: number | null;
  /** When the trend reaches the goal at that rate; only when heading there. */
  arrival: number | null;
}

/** A pace measured from weigh-ins older than this says nothing about now. */
const STALE_AFTER_DAYS = 21;

/**
 * Progress of `points` (any one unit, oldest first) toward `goal` in the same
 * unit. Null when there is no goal or nothing to measure it against.
 */
export const goalProgress = (
  points: readonly SeriesPoint[],
  goal: number | null | undefined,
  now: number
): GoalProgress | null => {
  if (goal == null || !Number.isFinite(goal) || goal <= 0) return null;
  const newest = points[points.length - 1];
  if (!newest) return null;
  const trendPoints = computeWeightTrend(
    points.map((point) => ({ date: timeToDay(point.t), weight: point.v }))
  );
  const summary = summarizeWeightTrend(trendPoints);
  if (!summary) return null;
  const base = {
    trend: summary.currentTrend,
    gap: summary.currentTrend - goal,
  };
  if (now - newest.t > STALE_AFTER_DAYS * DAY_MS) {
    return {
      ...base,
      status: 'insufficient-data',
      weeklyRate: null,
      arrival: null,
    };
  }
  const assessment = assessGoalForecast(trendPoints, goal);
  return {
    ...base,
    status: assessment.status,
    weeklyRate: summary.weeklyRate,
    arrival: assessment.forecast ? dayToTime(assessment.forecast.date) : null,
  };
};

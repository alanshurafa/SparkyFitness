/**
 * Things that happened at a moment, drawn as marks along the top of a chart:
 * turning logged injections into marks, and deciding which marks a view has
 * room for. Nothing here touches React or the network.
 */
import { dayToTime } from './personalSeries';

export interface ChartEvent {
  /** Milliseconds since the epoch, in the browser's local time. */
  t: number;
  /** What it was, e.g. the medication's name. */
  label: string;
  /** The amount, ready to show, when one was recorded. */
  detail?: string;
  /** The first of its kind, or a change from the one before it. */
  major: boolean;
}

export interface InjectionRow {
  injected_at?: string | null;
  entry_date?: string | null;
  dose_mg?: number | string | null;
}

export interface InjectedMedication {
  name: string;
  injections: readonly InjectionRow[];
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}/;

/** When a logged injection happened: the stored moment, else noon that day. */
const injectionTime = (row: InjectionRow): number | null => {
  const exact = row.injected_at ? Date.parse(row.injected_at) : NaN;
  if (Number.isFinite(exact)) return exact;
  if (row.entry_date && DAY_PATTERN.test(row.entry_date)) {
    const t = dayToTime(row.entry_date.slice(0, 10));
    if (Number.isFinite(t)) return t;
  }
  return null;
};

const doseLabel = (dose: number): string =>
  `${Number(dose.toFixed(2)).toString()} mg`;

/**
 * One mark per logged injection, oldest first. A medication's first injection
 * and every one whose dose differs from the one before it are major.
 */
export const injectionEvents = (
  medications: readonly InjectedMedication[]
): ChartEvent[] => {
  const events: ChartEvent[] = [];
  for (const medication of medications) {
    const rows = medication.injections
      .map((row) => {
        const dose = Number(row.dose_mg);
        return {
          t: injectionTime(row),
          dose:
            row.dose_mg !== null && row.dose_mg !== '' && Number.isFinite(dose)
              ? dose
              : null,
        };
      })
      .filter(
        (row): row is { t: number; dose: number | null } => row.t !== null
      )
      .sort((a, b) => a.t - b.t);
    let previous: number | null | undefined;
    for (const row of rows) {
      const changed =
        previous === undefined ||
        (row.dose !== null &&
          (previous === null || Math.abs(row.dose - previous) > 1e-9));
      const event: ChartEvent = {
        t: row.t,
        label: medication.name,
        major: changed,
      };
      if (row.dose !== null) event.detail = doseLabel(row.dose);
      events.push(event);
      // An injection logged without a dose says nothing about a change.
      if (row.dose !== null || previous === undefined) previous = row.dose;
    }
  }
  return events.sort((a, b) => a.t - b.t);
};

export const eventsInRange = (
  events: readonly ChartEvent[],
  start: number,
  end: number
): ChartEvent[] => events.filter((event) => event.t >= start && event.t <= end);

/** The event closest to `t`, if one lies within `toleranceMs` of it. */
export const eventNear = (
  events: readonly ChartEvent[],
  t: number,
  toleranceMs: number
): ChartEvent | null => {
  let best: ChartEvent | null = null;
  for (const event of events) {
    const distance = Math.abs(event.t - t);
    if (distance <= toleranceMs && (!best || distance < Math.abs(best.t - t))) {
      best = event;
    }
  }
  return best;
};

export interface EventMark {
  x: number;
  event: ChartEvent;
  /** There is room to write the event's detail above the mark. */
  labelled: boolean;
}

export interface EventLayout {
  /**
   * Set when the marks would sit closer together than they can be told
   * apart: one bar from the first to the last stands in for the minor ones.
   */
  band: { from: number; to: number; label: string } | null;
  marks: EventMark[];
}

/** Marks nearer than this run together. */
const CROWDED_PX = 3;
/** Major marks nearer than this draw as one. */
const MAJOR_GAP_PX = 6;
/** Room one written detail needs. */
const LABEL_GAP_PX = 46;

/**
 * Which marks to draw for the events a view shows (already in range, oldest
 * first). With room, every event gets a mark. Without it, the minor ones
 * become one bar and only the major ones keep a mark of their own.
 */
export const layoutEvents = (
  events: readonly ChartEvent[],
  x: (t: number) => number
): EventLayout | null => {
  const first = events[0];
  const last = events[events.length - 1];
  if (!first || !last) return null;
  const placed = events.map((event) => ({ x: x(event.t), event }));
  const crowded = placed.some(
    (item, index) => index > 0 && item.x - placed[index - 1]!.x < CROWDED_PX
  );

  // Newest first: where two major marks or their details would collide, the
  // later one is the one still in force, so it is the one that stays.
  const marks: EventMark[] = [];
  let nextMajor = Infinity;
  let nextLabel = Infinity;
  for (let index = placed.length - 1; index >= 0; index--) {
    const item = placed[index]!;
    if (item.event.major) {
      if (nextMajor - item.x < MAJOR_GAP_PX) continue;
      nextMajor = item.x;
      const labelled =
        !crowded &&
        item.event.detail !== undefined &&
        nextLabel - item.x >= LABEL_GAP_PX;
      if (labelled) nextLabel = item.x;
      marks.push({ ...item, labelled });
    } else if (!crowded) {
      marks.push({ ...item, labelled: false });
    }
  }
  marks.reverse();

  const labels = [...new Set(events.map((event) => event.label))];
  return {
    band: crowded
      ? {
          from: placed[0]!.x,
          to: placed[placed.length - 1]!.x,
          label: labels.join(', '),
        }
      : null,
    marks,
  };
};

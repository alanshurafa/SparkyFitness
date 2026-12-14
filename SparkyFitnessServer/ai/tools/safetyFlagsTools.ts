import { tool } from 'ai';
import {
  addDays,
  assignEntriesToDues,
  compareDays,
  doseSlotKey,
  getDueDosesForDate,
  instantHourMinute,
  instantToDay,
  todayInZone,
  type AdherenceEntry,
  type SharedScheduleRule,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import medicationRepository from '../../models/medicationRepository.js';
import medicationEntryRepository from '../../models/medicationEntryRepository.js';
import { ERRORS, formatZodError } from './errors.js';
import { dayString, formatJsonResult } from './formatting.js';
import { normalizeDayKeywords } from './dates.js';
import {
  cadenceMinutes,
  loadGlucoseReadings,
  type Reading,
} from './healthRecordsTools.js';
import {
  SAFETY_FLAGS_DEFAULT_DAYS,
  SAFETY_FLAGS_MAX_DAYS,
  safetyFlagsInput,
  safetyFlagsSchema,
} from './schemas/safetyFlags.js';

const CLINICIAN = 'worth raising with the clinician';

/** Dates listed per flag; the rest are counted. */
const DATE_LIST_CAP = 10;
/** Medications named per flag. */
const NAME_LIST_CAP = 8;

interface Flag {
  kind: string;
  level: 'notice' | 'urgent';
  [detail: string]: unknown;
}

interface NotAssessed {
  check: string;
  reason: string;
}

interface Findings {
  flags: Flag[];
  checked: string[];
  notAssessed: NotAssessed[];
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

function cappedDates(dates: string[]) {
  const unique = [...new Set(dates)].sort();
  return {
    dates: unique.slice(0, DATE_LIST_CAP),
    ...(unique.length > DATE_LIST_CAP
      ? { more_dates: unique.length - DATE_LIST_CAP }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// Low glucose events
// ---------------------------------------------------------------------------

/** Minutes a run must last to start or end an event (international consensus). */
const EVENT_MINUTES = 15;
/** A longer gap between readings ends an event instead of bridging it. */
const MAX_GAP_MINUTES = 30;
const MINUTE = 60000;

interface LowEvent {
  startMs: number;
  endMs: number;
}

/**
 * Events below `threshold` mg/dL. An event starts once readings stay below the
 * threshold for at least 15 minutes and ends once they stay at or above it for
 * at least 15 minutes; a shorter rise inside an event does not end it. A run's
 * length is the time from its first to its last reading plus one reading
 * interval, so three readings 5 minutes apart make 15 minutes. A gap of more
 * than 30 minutes between readings ends any event or run.
 */
export function lowGlucoseEvents(
  readings: Reading[],
  threshold: number,
  cadence: number
): LowEvent[] {
  const events: LowEvent[] = [];
  const span = (first: number, last: number) =>
    (last - first) / MINUTE + cadence;
  let run: { first: number; last: number } | null = null;
  let event: { start: number; lastBelow: number } | null = null;
  let rise: { first: number; last: number } | null = null;

  const close = () => {
    if (event) {
      events.push({
        startMs: event.start,
        endMs: rise ? rise.first : event.lastBelow + cadence * MINUTE,
      });
    }
    run = null;
    event = null;
    rise = null;
  };

  let previous: number | null = null;
  for (const { ms, mgDl } of readings) {
    if (previous !== null && (ms - previous) / MINUTE > MAX_GAP_MINUTES) {
      close();
    }
    previous = ms;
    if (mgDl < threshold) {
      rise = null;
      if (event) {
        event.lastBelow = ms;
        continue;
      }
      run = run ? { first: run.first, last: ms } : { first: ms, last: ms };
      if (span(run.first, run.last) >= EVENT_MINUTES) {
        event = { start: run.first, lastBelow: ms };
        run = null;
      }
      continue;
    }
    run = null;
    if (!event) continue;
    rise = rise ? { first: rise.first, last: ms } : { first: ms, last: ms };
    if (span(rise.first, rise.last) >= EVENT_MINUTES) close();
  }
  close();
  return events;
}

function describeLowEvents(
  events: LowEvent[],
  tz: string,
  threshold: number,
  level: 1 | 2
): Flag {
  let total = 0;
  let longest = events[0]!;
  let overnight = 0;
  for (const e of events) {
    total += e.endMs - e.startMs;
    if (e.endMs - e.startMs > longest.endMs - longest.startMs) longest = e;
    if (instantHourMinute(e.startMs, tz).hour < 6) overnight += 1;
  }
  const minutes = (ms: number) => Math.round(ms / MINUTE);
  const n = events.length;
  return {
    kind: `low_glucose_level_${level}`,
    level: level === 2 ? 'urgent' : 'notice',
    below_mg_dl: threshold,
    events: n,
    total_minutes: minutes(total),
    longest_minutes: minutes(longest.endMs - longest.startMs),
    longest_on: instantToDay(longest.startMs, tz),
    starting_midnight_to_6am: overnight,
    ...cappedDates(events.map((e) => instantToDay(e.startMs, tz))),
    message: `${plural(n, 'low glucose event')} below ${threshold} mg/dL lasting ${minutes(total)} minutes in all, ${overnight} of them starting between midnight and 6 AM, ${CLINICIAN}.`,
  };
}

async function checkLowGlucose(
  userId: string,
  tz: string,
  start: string,
  end: string,
  out: Findings
) {
  const { readings } = await loadGlucoseReadings(userId, start, end);
  if (readings.length === 0) {
    out.notAssessed.push({
      check: 'low_glucose',
      reason: 'no glucose readings in these dates',
    });
    return;
  }
  const cadence = cadenceMinutes(readings);
  const level1 = lowGlucoseEvents(readings, 70, cadence);
  const level2 = lowGlucoseEvents(readings, 54, cadence);
  if (level2.length > 0) out.flags.push(describeLowEvents(level2, tz, 54, 2));
  if (level1.length > 0) out.flags.push(describeLowEvents(level1, tz, 70, 1));
  if (level1.length === 0) {
    out.checked.push(
      `low_glucose: ${readings.length} readings, no event below 70 mg/dL`
    );
  }
}

// ---------------------------------------------------------------------------
// Medications
// ---------------------------------------------------------------------------

type ScheduleRow = SharedScheduleRule & { id: string };

interface MedicationRow {
  id: string;
  name: string;
  display_name: string | null;
  is_active: boolean;
  is_critical?: boolean | null;
  drug_class?: string | null;
  schedules: ScheduleRow[];
}

interface EntryRow {
  medication_id: string | null;
  schedule_id: string | null;
  status: string;
  entry_date: unknown;
  taken_at: unknown;
}

const nameOf = (med: MedicationRow) => med.display_name || med.name;

const isRegular = (schedule: ScheduleRow) =>
  schedule.schedule_type_id !== 'prn' && schedule.active !== false;

/** "HH:MM" of now in the zone, to compare with a slot's time of day. */
function nowHourMinute(tz: string): string {
  const { hour, minute } = instantHourMinute(new Date(), tz);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

async function checkMissedDoses(
  userId: string,
  tz: string,
  start: string,
  end: string,
  meds: MedicationRow[],
  out: Findings
) {
  const critical = meds.filter((m) => m.is_critical);
  if (critical.length === 0) {
    out.notAssessed.push({
      check: 'missed_critical_doses',
      reason: 'no active medication is marked critical',
    });
    return;
  }
  const scheduled = critical.filter((m) => m.schedules.some(isRegular));
  if (scheduled.length === 0) {
    out.notAssessed.push({
      check: 'missed_critical_doses',
      reason:
        'the medications marked critical have no regular schedule (as-needed only or none)',
    });
    return;
  }

  const entries = (await medicationEntryRepository.listEntriesWithInjections(
    userId,
    { fromDate: start, toDate: end }
  )) as EntryRow[];
  const byDay = new Map<string, AdherenceEntry[]>();
  for (const entry of entries) {
    if (!entry.medication_id) continue;
    const day = dayString(entry.entry_date);
    const list = byDay.get(day) ?? [];
    list.push({
      medication_id: entry.medication_id,
      schedule_id: entry.schedule_id,
      status: entry.status as AdherenceEntry['status'],
      entry_date: day,
      taken_at:
        entry.taken_at instanceof Date
          ? entry.taken_at.toISOString()
          : (entry.taken_at as string | null),
    });
    byDay.set(day, list);
  }

  const today = todayInZone(tz);
  const now = nowHourMinute(tz);
  for (const med of scheduled) {
    // Every entry ever logged for it: with none, a dose not taken cannot be
    // told from one taken but never logged, and the days before the first
    // entry are days before logging began, not missed doses.
    const history = (await medicationEntryRepository.listEntriesWithInjections(
      userId,
      { medicationId: med.id }
    )) as EntryRow[];
    const loggedDays = history.map((e) => dayString(e.entry_date)).sort();
    const firstLogged = loggedDays[0];
    if (!firstLogged) {
      out.notAssessed.push({
        check: 'missed_critical_doses',
        reason: `${nameOf(med)}: no doses have been logged for this medication, so missed doses cannot be told from unlogged ones`,
      });
      continue;
    }
    if (compareDays(firstLogged, end) > 0) {
      out.notAssessed.push({
        check: 'missed_critical_doses',
        reason: `${nameOf(med)}: the first dose was logged on ${firstLogged}, after these dates`,
      });
      continue;
    }
    const from = compareDays(firstLogged, start) > 0 ? firstLogged : start;
    const regular = { ...med, schedules: med.schedules.filter(isRegular) };
    let expected = 0;
    let taken = 0;
    let skipped = 0;
    const missedDays: string[] = [];
    for (let day = from; compareDays(day, end) <= 0; day = addDays(day, 1)) {
      let dues = getDueDosesForDate([regular], day, tz);
      // Today counts only the doses whose time has passed; an untimed dose
      // today is still open.
      if (day === today) {
        dues = dues.filter(
          (d) =>
            d.schedule.time_of_day && d.schedule.time_of_day.slice(0, 5) <= now
        );
      }
      if (dues.length === 0) continue;
      const dayEntries = (byDay.get(day) ?? []).filter(
        (e) => e.medication_id === med.id
      );
      const assigned = assignEntriesToDues(dues, dayEntries, tz);
      let dayTaken = 0;
      for (const due of dues) {
        const status = assigned.get(
          doseSlotKey(due.medication.id, due.schedule.id)
        )?.status;
        if (status === 'taken') dayTaken += 1;
        else if (status === 'skipped') skipped += 1;
      }
      expected += dues.length;
      taken += dayTaken;
      if (dayTaken < dues.length) missedDays.push(day);
    }
    if (expected === 0) {
      out.notAssessed.push({
        check: 'missed_critical_doses',
        reason: `${nameOf(med)}: no dose was due in these dates`,
      });
      continue;
    }
    const missed = expected - taken;
    if (missed === 0) {
      out.checked.push(
        `missed_critical_doses: ${nameOf(med)}, ${expected} of ${expected} expected doses logged as taken`
      );
      continue;
    }
    const lastTaken =
      history
        .filter((e) => e.status === 'taken' || e.status === 'prn_taken')
        .map((e) => dayString(e.entry_date))
        .filter((day) => compareDays(day, end) <= 0)
        .sort()
        .pop() ?? null;
    out.flags.push({
      kind: 'missed_critical_doses',
      level: 'notice',
      medication: nameOf(med),
      counted_from: from,
      expected,
      logged_taken: taken,
      logged_skipped: skipped,
      missed,
      last_taken: lastTaken,
      ...cappedDates(missedDays),
      message: `${nameOf(med)}, marked critical, has ${plural(missed, 'expected dose')} not logged as taken (${taken} of ${expected}${skipped > 0 ? `, ${skipped} logged as skipped` : ''}), ${CLINICIAN}.`,
    });
  }
}

function checkSameClass(meds: MedicationRow[], out: Findings) {
  const byClass = new Map<string, { label: string; names: string[] }>();
  for (const med of meds) {
    const label = med.drug_class?.trim();
    if (!label) continue;
    const key = label.toLowerCase();
    const group = byClass.get(key) ?? { label, names: [] };
    group.names.push(nameOf(med));
    byClass.set(key, group);
  }
  if (byClass.size === 0) {
    out.notAssessed.push({
      check: 'same_drug_class',
      reason: 'no active medication has a drug class set',
    });
    return;
  }
  let flagged = 0;
  for (const { label, names } of byClass.values()) {
    if (names.length < 2) continue;
    flagged += 1;
    out.flags.push({
      kind: 'same_drug_class',
      level: 'notice',
      drug_class: label,
      medications: names.slice(0, NAME_LIST_CAP),
      ...(names.length > NAME_LIST_CAP
        ? { more_medications: names.length - NAME_LIST_CAP }
        : {}),
      message: `${plural(names.length, 'active medication')} share the drug class ${label} (${names.slice(0, NAME_LIST_CAP).join(', ')}), ${CLINICIAN} to confirm both are meant to be taken.`,
    });
  }
  if (flagged === 0) {
    out.checked.push(
      `same_drug_class: ${plural(byClass.size, 'class', 'classes')} set, none shared`
    );
  }
}

// ---------------------------------------------------------------------------

/** One check's failure is reported, not thrown, so the others still run. */
async function guarded(
  check: string | string[],
  out: Findings,
  run: () => Promise<void> | void
) {
  try {
    await run();
  } catch (error) {
    log('error', `[Safety Flags Tool] ${String(check)} failed:`, error);
    for (const name of Array.isArray(check) ? check : [check]) {
      out.notAssessed.push({
        check: name,
        reason: 'the stored data could not be read',
      });
    }
  }
}

async function safetyFlags(
  userId: string,
  tz: string,
  args: { start_date?: string; end_date?: string }
) {
  const today = todayInZone(tz);
  const askedEnd = args.end_date ?? today;
  const end = compareDays(askedEnd, today) > 0 ? today : askedEnd;
  const start =
    args.start_date ?? addDays(end, -(SAFETY_FLAGS_DEFAULT_DAYS - 1));
  if (compareDays(start, end) > 0) {
    return ERRORS.VALIDATION('start_date must not be after end_date.');
  }
  if (compareDays(addDays(start, SAFETY_FLAGS_MAX_DAYS - 1), end) < 0) {
    return ERRORS.VALIDATION(
      `This tool checks at most ${SAFETY_FLAGS_MAX_DAYS} days in one call. Ask for a shorter span, or several spans.`
    );
  }

  const out: Findings = { flags: [], checked: [], notAssessed: [] };
  await guarded('low_glucose', out, () =>
    checkLowGlucose(userId, tz, start, end, out)
  );

  let meds: MedicationRow[] | null = null;
  await guarded(['missed_critical_doses', 'same_drug_class'], out, async () => {
    meds = (await medicationRepository.listMedications(userId, {
      activeOnly: true,
    })) as MedicationRow[];
  });
  if (meds) {
    const active: MedicationRow[] = meds;
    await guarded('missed_critical_doses', out, () =>
      checkMissedDoses(userId, tz, start, end, active, out)
    );
    await guarded('same_drug_class', out, () => checkSameClass(active, out));
  }

  out.notAssessed.push({
    check: 'heart_rhythm_af_burden',
    reason: 'no heart rhythm data source is connected',
  });

  return {
    start_date: start,
    end_date: end,
    flags: out.flags,
    ...(out.checked.length > 0 ? { checked_no_flag: out.checked } : {}),
    not_assessed: out.notAssessed,
    note: out.flags.length
      ? 'Each flag is for the user to raise with their clinician; it is not a diagnosis.'
      : 'No flags in these dates. A check under not_assessed did not run, so it is not a clean result.',
  };
}

export function buildSafetyFlagsTools(userId: string, tz: string) {
  return {
    sparky_get_safety_flags: tool({
      description:
        "Checks the user's stored data for a short list of safety signals over a span of days (default the last 14, at most 92) and returns each as a flag for the user to raise with their clinician. Read-only. Checks: low glucose events from glucose monitor readings (consensus definition: at least 15 consecutive minutes below 70 mg/dL is a level 1 event, below 54 mg/dL a level 2 event and urgent; level 1 counts include the events that went on below 54; an event ends after 15 consecutive minutes at or above the threshold, or at a gap in readings of more than 30 minutes); missed doses of active medications the user marked critical (is_critical on sparky_manage_medications), counting regularly scheduled doses not logged as taken, for today only doses whose time has passed, and only from the later of the span start, the schedule start and the first dose ever logged for it (counted_from); a critical medication with no logged doses at all is not assessed; two or more active medications with the same drug class (drug_class). Each flag has kind, level (notice or urgent), the dates or counts it rests on, and a one-sentence message. checked_no_flag lists checks that ran and found nothing; not_assessed lists checks that could not run and why, which is not a clean result. Report the flags as stated and suggest the user raise them with their clinician; do not diagnose, do not recommend a dose, a medication change or a supplement, and leave treatment or medication decisions to the user's clinician.",
      inputSchema: safetyFlagsInput,
      execute: async (rawArgs) => {
        const parsed = safetyFlagsSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const result = await safetyFlags(userId, tz, parsed.data);
          return typeof result === 'string' ? result : formatJsonResult(result);
        } catch (error) {
          log('error', '[Safety Flags Tool] Error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}

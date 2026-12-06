/**
 * Workout presets: a named list of exercises (Pull, Push, Legs…) that any day
 * of the week can use, and that can be started on any day. A day links to a
 * preset, so editing Pull changes every day that does Pull.
 *
 * This file is plain TypeScript with no database or React Native imports, so
 * Node's tests load it directly. The database side is src/db/presets-migrate.ts
 * and src/db/queries/routine.ts.
 */

export const DEFAULT_PLANNED_SETS = 3;
export const MIN_PLANNED_SETS = 1;
export const MAX_PLANNED_SETS = 10;

export function clampPlannedSets(n: number): number {
  return Math.min(MAX_PLANNED_SETS, Math.max(MIN_PLANNED_SETS, Math.round(n)));
}

/**
 * The set count to plan from recent sessions (newest first): the most common
 * of the last three, the larger one on a tie. One short session (cut off, or
 * a test) shouldn't become the plan. Null when there are none.
 */
export function usualSetCount(recent: number[]): number | null {
  const last = recent.filter((n) => n > 0).slice(0, 3);
  if (!last.length) return null;
  const tally = new Map<number, number>();
  for (const n of last) tally.set(n, (tally.get(n) ?? 0) + 1);
  const [best] = [...tally.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]!;
  return clampPlannedSets(best);
}

const SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export type RoutineDayIn = { day_of_week: number; name: string | null; is_rest: number };
export type RoutineItemIn = { day_of_week: number; exercise_id: string; position: number };

export type PresetPlan = {
  /** The preset's name, unique ignoring case. */
  name: string;
  /** The day's own name, which past sessions carry; used to look up set counts. */
  sessionName: string;
  exerciseIds: string[];
  /** Days of the week (1 = Monday) that use it. */
  days: number[];
};

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Turns the old per-day routine into presets. Days with the same name and the
 * same exercises share one preset (a duplicated day stays one workout). The
 * same name with different exercises becomes "Pull (Thu)", so nothing is lost
 * and the person can rename or merge. Rest days and unnamed empty days get none.
 */
export function presetsFromRoutine(days: RoutineDayIn[], items: RoutineItemIn[]): PresetPlan[] {
  const out: PresetPlan[] = [];
  for (const day of [...days].sort((a, b) => a.day_of_week - b.day_of_week)) {
    if (day.is_rest) continue;
    const ids = items
      .filter((i) => i.day_of_week === day.day_of_week)
      .sort((a, b) => a.position - b.position)
      .map((i) => i.exercise_id);
    const base = day.name?.trim() || (ids.length ? 'Workout' : '');
    if (!base) continue;
    const key = base.toLowerCase();
    const same = out.find((p) => p.sessionName.toLowerCase() === key && sameList(p.exerciseIds, ids));
    if (same) {
      same.days.push(day.day_of_week);
      continue;
    }
    const taken = out.some((p) => p.name.toLowerCase() === key);
    out.push({
      name: taken ? `${base} (${SHORT[day.day_of_week - 1]})` : base,
      sessionName: base,
      exerciseIds: ids,
      days: [day.day_of_week],
    });
  }
  return out;
}

/** A name not yet used by another preset: "Pull", then "Pull 2", "Pull 3"… */
export function uniqueName(wanted: string, taken: readonly string[]): string {
  const base = wanted.trim() || 'Workout';
  const used = new Set(taken.map((t) => t.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base} ${n}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

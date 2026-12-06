import { formatWeight, plural, type Unit } from '../../lib/format.ts';
import { formatShortDate } from '../../lib/time.ts';
import { median, sameWorkout } from './history.ts';
import type { ExercisePoint, History } from './types.ts';

/**
 * Next-set target — double progression, the plainest rule that works:
 *
 *   Every set at the top weight reached the same reps  → add one weight step.
 *   Some sets fell short                               → same weight, bring them up.
 *   A single set at the top weight (a pyramid)         → same weight, one more rep.
 *   Unloaded bodyweight                                → one more rep than the best set.
 *
 * One bad day doesn't set the target. If the last session where the lift was
 * done came in clearly under the ones before (an "off day"), the target repeats
 * the session before it instead. Two low sessions in a row are a real change,
 * and the target follows the latest one.
 *
 * A target is a suggestion shown beside the numbers. It never changes what
 * the number wells pre-fill: what you lift is still decided at the bench.
 */

export type NextTarget = {
  weightKg: number;
  reps: number;
  progress: 'weight' | 'reps';
  /** Why, in one sentence, naming the session it comes from. */
  reason: string;
};

/** An off day is this far under the median of the sessions before it. */
export const OFF_DAY_RATIO = 0.9;

export function nextTarget(
  sets: { weightKg: number; reps: number }[],
  weightStep: number,
  unit: Unit,
  /** When those sets were done; named in the reason. */
  at?: number,
): NextTarget | null {
  const on = at != null ? formatShortDate(at) : null;
  const done = sets.filter((s) => s.reps > 0);
  if (!done.length) return null;
  const top = Math.max(...done.map((s) => s.weightKg));

  if (top <= 0) {
    const best = Math.max(...done.map((s) => s.reps));
    return {
      weightKg: 0,
      reps: best + 1,
      progress: 'reps',
      reason: `Best set ${on ? `on ${on}` : 'last time'} was ${plural(best, 'rep')}.`,
    };
  }

  const atTop = done.filter((s) => s.weightKg === top).map((s) => s.reps);
  const most = Math.max(...atTop);
  const least = Math.min(...atTop);
  const w = formatWeight(top, unit);

  if (atTop.length === 1) {
    return { weightKg: top, reps: most + 1, progress: 'reps', reason: `One set at ${w} ${on ? `on ${on}` : 'last time'}, for ${most}.` };
  }
  if (least === most) {
    return {
      weightKg: top + weightStep,
      reps: most,
      progress: 'weight',
      reason: `${on ? `On ${on}, all` : 'All'} ${atTop.length} sets at ${w} reached ${most} reps.`,
    };
  }
  return {
    weightKg: top,
    reps: most,
    progress: 'reps',
    reason: `${on ? `On ${on}, sets at ${w}` : `At ${w}, sets`} ranged from ${least} to ${most} reps. Match ${most} on every set first.`,
  };
}

/** "65 kg × 8", or "12 reps" for unloaded bodyweight. */
export function formatTarget(t: NextTarget, unit: Unit): string {
  return t.weightKg > 0 ? `${formatWeight(t.weightKg, unit)} × ${t.reps}` : plural(t.reps, 'rep');
}

/** Strength in one number: estimated one-rep max, or best reps when unloaded. */
const score = (p: ExercisePoint) => (p.top > 0 ? p.e1rm : p.repsAtTop);

/** True when `p` is clearly under the median of `before` (needs two to judge). */
function lowAgainst(p: ExercisePoint, before: ExercisePoint[]): boolean {
  if (before.length < 2) return false;
  const base = median(before.map(score));
  return base != null && base > 0 && score(p) < base * OFF_DAY_RATIO;
}

/**
 * The target from an exercise's sessions (oldest first, only where it was
 * done, so a skip never reads as a drop). An off day falls back to the session
 * before it.
 */
export function targetFromPoints(points: ExercisePoint[], unit: Unit): NextTarget | null {
  const i = points.length - 1;
  const last = points[i];
  if (!last) return null;
  const prev = points[i - 1];
  const weak = lowAgainst(last, points.slice(Math.max(0, i - 3), i));
  const short = Boolean(last.partial && last.plannedSets);
  const lowPrev = prev ? lowAgainst(prev, points.slice(Math.max(0, i - 4), i - 1)) : false;
  if (prev && (weak || short) && !lowPrev) {
    const load = (w: number, r: number) => (w > 0 ? `${formatWeight(w, unit)} × ${r}` : plural(r, 'rep'));
    const day = formatShortDate(last.at);
    const before = formatShortDate(prev.at);
    // A weak session and a short one are different stories: one set the bar
    // lower, the other just stopped early. Neither moves the target.
    const reason = weak
      ? `${day} looked like an off day (best set ${load(last.top, last.repsAtTop)}, against ${load(prev.top, prev.repsAtTop)} on ${before}). Repeat ${before} first.`
      : `On ${day} only ${last.sets.length} of ${last.plannedSets} planned sets were done. Do them all at ${load(prev.top, prev.repsAtTop)} first, as on ${before}.`;
    return { weightKg: prev.top, reps: prev.repsAtTop, progress: 'reps', reason };
  }
  return nextTarget(last.sets, last.weightStep, unit, last.at);
}

/**
 * Targets for each exercise of a workout, from the sessions of that workout
 * (by name) that included it; from any session when it has never been done in
 * this one. Exercises never done at all get none.
 */
export function workoutTargets(
  history: History,
  workoutName: string,
  exerciseIds: string[],
  unit: Unit,
  workoutId?: string | null,
): Record<string, NextTarget> {
  const workout = { name: workoutName, workoutId: workoutId ?? null };
  const out: Record<string, NextTarget> = {};
  for (const id of exerciseIds) {
    const points = history.exercises[id]?.points ?? [];
    const inWorkout = points.filter((p) => sameWorkout({ name: p.sessionName, workoutId: p.workoutId }, workout));
    const t = targetFromPoints(inWorkout.length ? inWorkout : points.slice(-1), unit);
    if (!t) continue;
    // Name later sessions of this workout that skipped it: the target comes
    // from before them, and a skip is not a drop.
    const lastAt = (inWorkout.length ? inWorkout : points).at(-1)?.at ?? 0;
    const skippedOn = history.sessions
      .filter((s) => s.startedAt > lastAt && sameWorkout(s, workout) && s.skipped?.some((x) => x.exerciseId === id))
      .map((s) => formatShortDate(s.startedAt));
    out[id] = skippedOn.length ? { ...t, reason: `${t.reason} Skipped on ${skippedOn.join(', ')}.` } : t;
  }
  return out;
}

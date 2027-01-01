import type { SessionEntry, SkippedExercise } from './types.ts';

/** Skip reasons as stored, in words. */
export const SKIP_REASON: Record<string, string> = {
  time: 'time',
  fatigue: 'fatigue',
  equipment: 'equipment',
  discomfort: 'discomfort',
  not_reached: 'not reached',
};

const skipText = (x: SkippedExercise) =>
  x.reason && SKIP_REASON[x.reason] ? `${x.name} (${SKIP_REASON[x.reason]})` : x.name;

export type PlanOutcome = {
  /** "4 done · 1 partial · 2 skipped · 1 extra" */
  counts: string;
  /** One per kind that happened: "Skipped", "Push-ups (time), Standing Calf Raise". */
  lines: { label: 'Skipped' | 'Partial' | 'Extra'; text: string }[];
};

/**
 * Planned vs done for one session, in words: shared by the phone, the PC
 * companion and the AI brief. Null when the session didn't keep its plan, and
 * when it did exactly what was planned: there is nothing to say.
 */
export function planOutcome(s: SessionEntry): PlanOutcome | null {
  if (!s.planRecorded) return null;
  const skipped = s.skipped ?? [];
  const partial = s.exercises.filter((e) => e.partial);
  const extra = s.exercises.filter((e) => e.extra);
  if (!skipped.length && !partial.length && !extra.length) return null;
  const done = s.exercises.filter((e) => !e.partial && !e.extra).length;

  const lines: PlanOutcome['lines'] = [];
  if (skipped.length) lines.push({ label: 'Skipped', text: skipped.map(skipText).join(', ') });
  if (partial.length) {
    lines.push({ label: 'Partial', text: partial.map((e) => `${e.name} (${e.sets.length} of ${e.plannedSets} sets)`).join(', ') });
  }
  if (extra.length) lines.push({ label: 'Extra', text: extra.map((e) => e.name).join(', ') });

  return {
    counts: [
      done ? `${done} done` : null,
      partial.length ? `${partial.length} partial` : null,
      skipped.length ? `${skipped.length} skipped` : null,
      extra.length ? `${extra.length} extra` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    lines,
  };
}

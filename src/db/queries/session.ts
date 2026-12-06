import { sqlite } from '../client';
import { newId } from '@/lib/id';
import { bumpRevision } from '@/lib/db-hooks';
import { getDay, getExercise, getWorkout, getWorkoutExercises } from './routine';
import { restElapsedSeconds, type RestState } from '@/features/workout/rest-timer';
import { choosePrefill, type Prefill } from '@/features/workout/prefill';
import type { Equipment } from '@/data/exercises.seed';

export type SessionRow = {
  id: string;
  day_of_week: number | null;
  name: string;
  started_at: number;
  ended_at: number | null;
  status: 'active' | 'completed' | 'discarded';
  note: string | null;
  current_index: number;
  rest_started_at: number | null;
  rest_paused_at: number | null;
  rest_accumulated_s: number;
  pending_rest_s: number | null;
  workout_id: string | null;
  /** 1 when this session keeps its plan (planned sets, skips); 0 before v7. */
  plan_recorded: number;
};

/** Why a planned exercise wasn't done. All optional; not_reached is set by Finish. */
export type SkipReason = 'time' | 'fatigue' | 'equipment' | 'discomfort' | 'not_reached';
export const SKIP_REASONS: { id: Exclude<SkipReason, 'not_reached'>; label: string }[] = [
  { id: 'time', label: 'Time' },
  { id: 'fatigue', label: 'Fatigue' },
  { id: 'equipment', label: 'Equipment' },
  { id: 'discomfort', label: 'Discomfort' },
];

export type SessionExerciseRow = {
  id: string;
  exercise_id: string;
  position: number;
  skipped: number;
  ad_hoc: number;
  /** From the preset at start; null for extras and sessions before v7. */
  planned_sets: number | null;
  skip_reason: SkipReason | null;
  name: string;
  equipment: Equipment;
  weight_step: number;
  is_bodyweight: number;
};

export type SetRow = {
  id: string;
  session_exercise_id: string;
  set_number: number;
  weight_kg: number;
  reps: number;
  completed_at: number;
  rest_before_s: number | null;
  skipped: number;
  /** 0 for a set; 1, 2… for its drops (see migration v6). */
  drop_index: number;
};

// ------------------------------------------------------------- session read

export function getActiveSession(): SessionRow | null {
  return (
    sqlite.getFirstSync<SessionRow>(
      `SELECT * FROM sessions WHERE status = 'active' ORDER BY started_at DESC LIMIT 1;`,
    ) ?? null
  );
}

export function getSession(id: string): SessionRow | null {
  return sqlite.getFirstSync<SessionRow>(`SELECT * FROM sessions WHERE id = ?;`, [id]) ?? null;
}

export function getSessionExercises(sessionId: string): SessionExerciseRow[] {
  return sqlite.getAllSync<SessionExerciseRow>(
    `SELECT se.id, se.exercise_id, se.position, se.skipped, se.ad_hoc, se.planned_sets, se.skip_reason,
            e.name, e.equipment, e.weight_step, e.is_bodyweight
       FROM session_exercises se
       JOIN exercises e ON e.id = se.exercise_id
      WHERE se.session_id = ?
      ORDER BY se.position;`,
    [sessionId],
  );
}

/** The sets of one exercise, without their drops: "Set 3" is the third row. */
export function getSets(sessionExerciseId: string): SetRow[] {
  return sqlite.getAllSync<SetRow>(
    `SELECT * FROM sets WHERE session_exercise_id = ? AND drop_index = 0 ORDER BY set_number;`,
    [sessionExerciseId],
  );
}

/** The drops of one exercise's sets, in order. Match them to a set by set_number. */
export function getDrops(sessionExerciseId: string): SetRow[] {
  return sqlite.getAllSync<SetRow>(
    `SELECT * FROM sets WHERE session_exercise_id = ? AND drop_index > 0 ORDER BY set_number, drop_index;`,
    [sessionExerciseId],
  );
}

/**
 * The previous session's sets for this exercise — the line that sits above
 * today's inputs and makes progressive overload the natural thing to attempt.
 *
 * Prefers the last session of the SAME workout (matched by name, the way
 * Today's "Last Chest + Triceps" is), so bench press on Chest day compares
 * with Chest day rather than a lighter accessory slot on another day. Falls
 * back to the most recent session of any workout that included the exercise.
 */
export function getPreviousPerformance(
  exerciseId: string,
  excludeSessionId: string,
): { startedAt: number; sets: SetRow[]; drops: SetRow[] } | null {
  const prev = sqlite.getFirstSync<{ id: string; started_at: number; se_id: string }>(
    `SELECT sn.id, sn.started_at, se.id AS se_id
       FROM session_exercises se
       JOIN sessions sn ON sn.id = se.session_id
      WHERE se.exercise_id = ?1
        AND sn.status = 'completed'
        AND sn.id != ?2
        AND EXISTS (SELECT 1 FROM sets s WHERE s.session_exercise_id = se.id)
      ORDER BY (sn.name = (SELECT name FROM sessions WHERE id = ?2)) DESC,
               sn.started_at DESC
      LIMIT 1;`,
    [exerciseId, excludeSessionId],
  );
  if (!prev) return null;
  return { startedAt: prev.started_at, sets: getSets(prev.se_id), drops: getDrops(prev.se_id) };
}

// ------------------------------------------------------------ session write

/**
 * Starts a session from the day's preset, or from another preset chosen for
 * today only (the plan for the week is unchanged). The preset's exercises and
 * planned sets are copied in, so editing the preset later never rewrites it.
 */
export function startSession(dayOfWeek: number, options: { workoutId?: string } = {}): string {
  const existing = getActiveSession();
  if (existing) return existing.id;

  const day = getDay(dayOfWeek);
  const workoutId = options.workoutId ?? (day && !day.is_rest ? day.workout_id : null);
  const workout = workoutId ? getWorkout(workoutId) : null;
  const planned = workout ? getWorkoutExercises(workout.id) : [];
  const id = newId('s_');
  const name = workout?.name ?? 'Workout';

  sqlite.withTransactionSync(() => {
    sqlite.runSync(
      `INSERT INTO sessions (id, day_of_week, name, started_at, status, current_index,
                             rest_accumulated_s, workout_id, plan_recorded)
       VALUES (?, ?, ?, ?, 'active', 0, 0, ?, 1);`,
      [id, dayOfWeek, name, Date.now(), workout?.id ?? null],
    );
    planned.forEach((item, index) => {
      sqlite.runSync(
        `INSERT INTO session_exercises (id, session_id, exercise_id, position, skipped, ad_hoc, planned_sets)
         VALUES (?, ?, ?, ?, 0, 0, ?);`,
        [newId('sx_'), id, item.exercise_id, index, item.planned_sets],
      );
    });
  });
  bumpRevision();
  return id;
}

export function setCurrentIndex(sessionId: string, index: number): void {
  sqlite.runSync(`UPDATE sessions SET current_index = ? WHERE id = ?;`, [index, sessionId]);
  bumpRevision();
}

export function addExerciseToSession(sessionId: string, exerciseId: string): void {
  insertExercisesIntoSession(sessionId, [exerciseId], Number.MAX_SAFE_INTEGER);
}

/**
 * Adds exercises mid-workout at a chosen place, in the order given.
 * `atIndex` is an index into the session's exercises as shown (ordered by
 * position): they go before the exercise now at that index, or at the end
 * when it is past the last one. Later exercises shift down, and
 * `current_index` moves with them when the insert lands at or before it, so
 * the exercise on screen stays the same one.
 */
export function insertExercisesIntoSession(
  sessionId: string,
  exerciseIds: readonly string[],
  atIndex: number,
): void {
  if (exerciseIds.length === 0) return;
  const rows = sqlite.getAllSync<{ position: number }>(
    `SELECT position FROM session_exercises WHERE session_id = ? ORDER BY position;`,
    [sessionId],
  );
  const at = Math.max(0, Math.min(atIndex, rows.length));
  const target = rows[at];
  const pivot = target ? target.position : (rows[rows.length - 1]?.position ?? -1) + 1;
  const n = exerciseIds.length;
  const session = getSession(sessionId);

  sqlite.withTransactionSync(() => {
    sqlite.runSync(
      `UPDATE session_exercises SET position = position + ? WHERE session_id = ? AND position >= ?;`,
      [n, sessionId, pivot],
    );
    exerciseIds.forEach((exerciseId, k) => {
      sqlite.runSync(
        `INSERT INTO session_exercises (id, session_id, exercise_id, position, skipped, ad_hoc)
         VALUES (?, ?, ?, ?, 0, 1);`,
        [newId('sx_'), sessionId, exerciseId, pivot + k],
      );
    });
    if (session && rows.length > 0 && at <= session.current_index) {
      sqlite.runSync(`UPDATE sessions SET current_index = current_index + ? WHERE id = ?;`, [
        n,
        sessionId,
      ]);
    }
  });
  bumpRevision();
}

/**
 * Skips a planned exercise, or brings it back (the reason goes with it). An
 * exercise that already has sets isn't skipped: moving on from it records it
 * as partial, and its sets stay in the log.
 */
export function setExerciseSkipped(sessionExerciseId: string, skipped: boolean): void {
  sqlite.runSync(
    `UPDATE session_exercises SET skipped = ?, skip_reason = NULL
      WHERE id = ? AND (? = 0 OR NOT EXISTS (
        SELECT 1 FROM sets s WHERE s.session_exercise_id = session_exercises.id AND s.skipped = 0));`,
    [skipped ? 1 : 0, sessionExerciseId, skipped ? 1 : 0],
  );
  bumpRevision();
}

/** The optional reason after a skip; null clears it. */
export function setSkipReason(sessionExerciseId: string, reason: SkipReason | null): void {
  sqlite.runSync(`UPDATE session_exercises SET skip_reason = ? WHERE id = ? AND skipped = 1;`, [
    reason,
    sessionExerciseId,
  ]);
  bumpRevision();
}

// ----------------------------------------------------------------- set write

/**
 * Logs a set and immediately starts the rest stopwatch.
 *
 * The rest that preceded this set was measured when the user tapped START SET
 * and parked in sessions.pending_rest_s; it is attached here and cleared.
 * Nothing about rest is ever typed by the user (DESIGN.md 5.4.2).
 */
export function logSet(
  sessionId: string,
  sessionExerciseId: string,
  weightKg: number,
  reps: number,
): string {
  const now = Date.now();
  const session = getSession(sessionId);
  const setId = newId('set_');
  const max = sqlite.getFirstSync<{ m: number | null }>(
    `SELECT MAX(set_number) AS m FROM sets WHERE session_exercise_id = ?;`,
    [sessionExerciseId],
  );
  const setNumber = (max?.m ?? 0) + 1;

  sqlite.withTransactionSync(() => {
    sqlite.runSync(
      `INSERT INTO sets (id, session_exercise_id, set_number, weight_kg, reps,
                         completed_at, rest_before_s)
       VALUES (?, ?, ?, ?, ?, ?, ?);`,
      [
        setId,
        sessionExerciseId,
        setNumber,
        weightKg,
        reps,
        now,
        setNumber === 1 ? null : (session?.pending_rest_s ?? null),
      ],
    );
    // Consume the pending rest and start the stopwatch in one write.
    sqlite.runSync(
      `UPDATE sessions
          SET pending_rest_s = NULL,
              rest_started_at = ?,
              rest_paused_at = NULL,
              rest_accumulated_s = 0
        WHERE id = ?;`,
      [now, sessionId],
    );
  });
  bumpRevision();
  // Returned so the UI can flash the row: with haptics removed, that flash is
  // the confirmation that the set was committed.
  return setId;
}

/**
 * Logs a drop: the same set carried on straight away at a lower weight
 * (40 kg × 5, then 25 kg × 8). It joins the exercise's last performed set,
 * has no rest of its own, and restarts the rest stopwatch, so the rest that
 * follows is timed from the end of the last drop. Returns null when there is
 * no performed set to drop from. `setNumber` puts it back on a particular set
 * (undo); by default it joins the last one.
 */
export function logDrop(
  sessionId: string,
  sessionExerciseId: string,
  weightKg: number,
  reps: number,
  setNumber?: number,
): string | null {
  const last = sqlite.getFirstSync<{ set_number: number; skipped: number }>(
    `SELECT set_number, skipped FROM sets
      WHERE session_exercise_id = ?1 AND drop_index = 0 AND (?2 IS NULL OR set_number = ?2)
      ORDER BY set_number DESC LIMIT 1;`,
    [sessionExerciseId, setNumber ?? null],
  );
  if (!last || last.skipped) return null;
  const max = sqlite.getFirstSync<{ m: number | null }>(
    `SELECT MAX(drop_index) AS m FROM sets WHERE session_exercise_id = ? AND set_number = ?;`,
    [sessionExerciseId, last.set_number],
  );
  const now = Date.now();
  const id = newId('set_');
  sqlite.withTransactionSync(() => {
    sqlite.runSync(
      `INSERT INTO sets (id, session_exercise_id, set_number, weight_kg, reps,
                         completed_at, rest_before_s, drop_index)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?);`,
      [id, sessionExerciseId, last.set_number, weightKg, reps, now, (max?.m ?? 0) + 1],
    );
    sqlite.runSync(
      `UPDATE sessions
          SET pending_rest_s = NULL,
              rest_started_at = ?,
              rest_paused_at = NULL,
              rest_accumulated_s = 0
        WHERE id = ?;`,
      [now, sessionId],
    );
  });
  bumpRevision();
  return id;
}

export function updateSet(setId: string, weightKg: number, reps: number): void {
  sqlite.runSync(`UPDATE sets SET weight_kg = ?, reps = ? WHERE id = ?;`, [weightKg, reps, setId]);
  bumpRevision();
}

export function deleteSet(setId: string): void {
  const row = sqlite.getFirstSync<SetRow>(`SELECT * FROM sets WHERE id = ?;`, [setId]);
  if (!row) return;
  sqlite.withTransactionSync(() => {
    if (row.drop_index > 0) {
      // One drop: the set and its other drops stay; later drops move up.
      sqlite.runSync(`DELETE FROM sets WHERE id = ?;`, [setId]);
      sqlite.runSync(
        `UPDATE sets SET drop_index = drop_index - 1
          WHERE session_exercise_id = ? AND set_number = ? AND drop_index > ?;`,
        [row.session_exercise_id, row.set_number, row.drop_index],
      );
      return;
    }
    // A set goes with its drops.
    sqlite.runSync(`DELETE FROM sets WHERE session_exercise_id = ? AND set_number = ?;`, [
      row.session_exercise_id,
      row.set_number,
    ]);
    // Keep set numbers contiguous so the table never shows a gap.
    sqlite.runSync(
      `UPDATE sets SET set_number = set_number - 1
        WHERE session_exercise_id = ? AND set_number > ?;`,
      [row.session_exercise_id, row.set_number],
    );
  });
  bumpRevision();
}

/**
 * Records a set the user chose not to perform.
 *
 * Deliberately stored rather than silently omitted: a session where set 3 was
 * skipped is a different session from one with three sets, and the difference
 * matters when reading the log back weeks later. Skipped sets carry no load and
 * are excluded from every volume and progression aggregate.
 */
export function skipSet(sessionId: string, sessionExerciseId: string): string {
  const now = Date.now();
  const session = getSession(sessionId);
  const setId = newId('set_');
  const max = sqlite.getFirstSync<{ m: number | null }>(
    `SELECT MAX(set_number) AS m FROM sets WHERE session_exercise_id = ?;`,
    [sessionExerciseId],
  );
  const setNumber = (max?.m ?? 0) + 1;

  sqlite.withTransactionSync(() => {
    sqlite.runSync(
      `INSERT INTO sets (id, session_exercise_id, set_number, weight_kg, reps,
                         completed_at, rest_before_s, skipped)
       VALUES (?, ?, ?, 0, 0, ?, ?, 1);`,
      [
        setId,
        sessionExerciseId,
        setNumber,
        now,
        setNumber === 1 ? null : (session?.pending_rest_s ?? null),
      ],
    );
    sqlite.runSync(
      `UPDATE sessions
          SET pending_rest_s = NULL,
              rest_started_at = ?,
              rest_paused_at = NULL,
              rest_accumulated_s = 0
        WHERE id = ?;`,
      [now, sessionId],
    );
  });
  bumpRevision();
  return setId;
}

/**
 * Swaps the exercise for TODAY only — the "no free lat pulldown machine, doing
 * pull-ups instead" case. The weekly routine is untouched.
 *
 * Refuses once sets are logged: those sets belong to the old exercise, and
 * silently reattributing them would corrupt both exercises' history. The caller
 * surfaces this so the user can remove the sets first if they really mean it.
 */
export function replaceSessionExercise(
  sessionExerciseId: string,
  exerciseId: string,
): { ok: true } | { ok: false; reason: 'has-sets'; performed: number } {
  const performed = sqlite.getFirstSync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM sets WHERE session_exercise_id = ? AND skipped = 0;`,
    [sessionExerciseId],
  );
  const count = performed?.n ?? 0;
  if (count > 0) return { ok: false, reason: 'has-sets', performed: count };

  sqlite.withTransactionSync(() => {
    // Skipped placeholders carry no data and belonged to the old exercise;
    // they have nothing to say about the new one.
    sqlite.runSync(`DELETE FROM sets WHERE session_exercise_id = ? AND skipped = 1;`, [
      sessionExerciseId,
    ]);
    sqlite.runSync(`UPDATE session_exercises SET exercise_id = ? WHERE id = ?;`, [
      exerciseId,
      sessionExerciseId,
    ]);
  });
  bumpRevision();
  return { ok: true };
}

// --------------------------------------------------------------- rest timer

/** Snapshot of the timer fields, for the pure helpers in rest-timer.ts. */
export function toRestState(s: SessionRow): RestState {
  return {
    startedAt: s.rest_started_at,
    pausedAt: s.rest_paused_at,
    accumulatedS: s.rest_accumulated_s,
  };
}

export function pauseRest(sessionId: string): void {
  sqlite.runSync(
    `UPDATE sessions SET rest_paused_at = ?
      WHERE id = ? AND rest_started_at IS NOT NULL AND rest_paused_at IS NULL;`,
    [Date.now(), sessionId],
  );
  bumpRevision();
}

export function resumeRest(sessionId: string): void {
  const s = getSession(sessionId);
  if (!s || s.rest_paused_at == null || s.rest_started_at == null) return;
  const banked = s.rest_accumulated_s + Math.floor((s.rest_paused_at - s.rest_started_at) / 1000);
  sqlite.runSync(
    `UPDATE sessions SET rest_accumulated_s = ?, rest_started_at = ?, rest_paused_at = NULL
      WHERE id = ?;`,
    [banked, Date.now(), sessionId],
  );
  bumpRevision();
}

export function resetRest(sessionId: string): void {
  sqlite.runSync(
    `UPDATE sessions SET rest_started_at = ?, rest_accumulated_s = 0, rest_paused_at = NULL
      WHERE id = ?;`,
    [Date.now(), sessionId],
  );
  bumpRevision();
}

/**
 * Stops the stopwatch and parks the measured duration. Called by both
 * START SET and SKIP — they differ only in what the UI does next.
 */
export function stopRest(sessionId: string): number {
  const s = getSession(sessionId);
  if (!s || s.rest_started_at == null) return 0;
  const elapsed = restElapsedSeconds(toRestState(s), Date.now());
  sqlite.runSync(
    `UPDATE sessions
        SET pending_rest_s = ?, rest_started_at = NULL, rest_paused_at = NULL,
            rest_accumulated_s = 0
      WHERE id = ?;`,
    [elapsed, sessionId],
  );
  bumpRevision();
  return elapsed;
}

// ------------------------------------------------------------ session close

export function completeSession(sessionId: string): void {
  sqlite.withTransactionSync(() => {
    sqlite.runSync(
      `UPDATE sessions SET status = 'completed', ended_at = ?,
              rest_started_at = NULL, rest_paused_at = NULL, pending_rest_s = NULL
        WHERE id = ?;`,
      [Date.now(), sessionId],
    );
    const session = getSession(sessionId);
    if (session?.plan_recorded) {
      // The plan is kept: a planned exercise with nothing done is recorded as
      // skipped ("not reached" unless a reason was given), so the log can tell
      // "skipped today" from "not in this workout".
      sqlite.runSync(
        `UPDATE session_exercises
            SET skipped = 1, skip_reason = COALESCE(skip_reason, 'not_reached')
          WHERE session_id = ? AND ad_hoc = 0
            AND NOT EXISTS (SELECT 1 FROM sets s WHERE s.session_exercise_id = session_exercises.id AND s.skipped = 0);`,
        [sessionId],
      );
      // Extras added but never done were never part of anything.
      sqlite.runSync(
        `DELETE FROM session_exercises
          WHERE session_id = ? AND ad_hoc = 1
            AND NOT EXISTS (SELECT 1 FROM sets s WHERE s.session_exercise_id = session_exercises.id);`,
        [sessionId],
      );
    } else {
      // Sessions started before v7: as before, untouched exercises go.
      sqlite.runSync(
        `DELETE FROM session_exercises
          WHERE session_id = ?
            AND NOT EXISTS (SELECT 1 FROM sets s WHERE s.session_exercise_id = session_exercises.id);`,
        [sessionId],
      );
    }
  });
  bumpRevision();
}

export function discardSession(sessionId: string): void {
  sqlite.runSync(`DELETE FROM sessions WHERE id = ?;`, [sessionId]);
  sqlite.runSync(
    `DELETE FROM session_exercises WHERE session_id NOT IN (SELECT id FROM sessions);`,
  );
  sqlite.runSync(
    `DELETE FROM sets WHERE session_exercise_id NOT IN (SELECT id FROM session_exercises);`,
  );
  bumpRevision();
}

/** 1–5, or null to clear. Asked once, after Finish; never during the workout. */
export function setSessionEffort(sessionId: string, effort: number | null): void {
  sqlite.runSync(`UPDATE sessions SET effort = ? WHERE id = ?;`, [effort, sessionId]);
  bumpRevision();
}

export function setSessionNote(sessionId: string, note: string): void {
  sqlite.runSync(`UPDATE sessions SET note = ? WHERE id = ?;`, [note.trim() || null, sessionId]);
  bumpRevision();
}

// ----------------------------------------------------------------- prefill

/**
 * What the number wells should show for the next set: the same set number
 * from the last time this workout was done, so repeating last session costs
 * zero taps. Rules and fallbacks live in features/workout/prefill.ts.
 */
export function prefillFor(
  sessionId: string,
  sessionExerciseId: string,
  exerciseId: string,
): Prefill {
  const previous = getPreviousPerformance(exerciseId, sessionId);
  const exercise = getExercise(exerciseId);
  return choosePrefill(
    getSets(sessionExerciseId),
    previous?.sets ?? null,
    Boolean(exercise?.is_bodyweight),
  );
}

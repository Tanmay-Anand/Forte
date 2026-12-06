import { sqlite } from '../client';
import { newId } from '@/lib/id';
import { bumpRevision } from '@/lib/db-hooks';
import type { Equipment, MuscleGroup } from '@/data/exercises.seed';
import { lastSetCount } from '../presets-migrate';
import { clampPlannedSets, DEFAULT_PLANNED_SETS, uniqueName } from '@/features/routine/presets';

/**
 * The week and its workout presets (src/features/routine/presets.ts).
 *
 * A preset is a named, ordered list of exercises with planned sets. Each day
 * links to a preset or is a rest day; the same preset can be on several days,
 * and editing it changes all of them. Any preset can also be started on any
 * day without changing the plan.
 */

export type ExerciseRow = {
  id: string;
  name: string;
  equipment: Equipment;
  muscle_group: MuscleGroup;
  weight_step: number;
  is_bodyweight: number;
  is_custom: number;
};

export type RoutineDayRow = {
  day_of_week: number;
  /** The preset's name; null when the day has none. */
  name: string | null;
  is_rest: number;
  workout_id: string | null;
};

export type RoutineDaySummary = RoutineDayRow & {
  exercise_count: number;
  /** workout | rest | unconfigured — DESIGN.md 5.2 */
  state: 'workout' | 'rest' | 'unconfigured';
};

export type RoutineExerciseRow = {
  /** workout_exercises.id */
  id: string;
  workout_id: string;
  exercise_id: string;
  position: number;
  planned_sets: number;
  name: string;
  equipment: Equipment;
  muscle_group: MuscleGroup;
  weight_step: number;
  is_bodyweight: number;
};

export type WorkoutSummary = {
  id: string;
  name: string;
  exercise_count: number;
  planned_sets: number;
  /** Days of the week that use it, Monday first. */
  days: number[];
};

function classify(row: RoutineDayRow, count: number): RoutineDaySummary['state'] {
  if (row.is_rest === 1) return 'rest';
  return row.workout_id && count > 0 ? 'workout' : 'unconfigured';
}

// ---------------------------------------------------------------- the week

export function getWeek(): RoutineDaySummary[] {
  const rows = sqlite.getAllSync<RoutineDayRow & { exercise_count: number }>(
    `SELECT d.day_of_week, w.name AS name, d.is_rest, d.workout_id,
            (SELECT COUNT(*) FROM workout_exercises x WHERE x.workout_id = d.workout_id) AS exercise_count
       FROM routine_days d
       LEFT JOIN workouts w ON w.id = d.workout_id
      ORDER BY d.day_of_week;`,
  );
  return rows.map((r) => ({ ...r, state: classify(r, r.exercise_count) }));
}

export function getDay(dayOfWeek: number): RoutineDaySummary | null {
  return getWeek().find((d) => d.day_of_week === dayOfWeek) ?? null;
}

/** The exercises of the preset this day uses; none for a rest or unplanned day. */
export function getDayExercises(dayOfWeek: number): RoutineExerciseRow[] {
  const day = getDay(dayOfWeek);
  return day?.workout_id && !day.is_rest ? getWorkoutExercises(day.workout_id) : [];
}

/** Puts a preset on a day (null leaves the day unplanned). */
export function assignWorkout(dayOfWeek: number, workoutId: string | null): void {
  sqlite.runSync(`UPDATE routine_days SET workout_id = ?, is_rest = 0, updated_at = ? WHERE day_of_week = ?;`, [
    workoutId,
    Date.now(),
    dayOfWeek,
  ]);
  bumpRevision();
}

/** A rest day keeps no preset; the preset itself is untouched. */
export function setRestDay(dayOfWeek: number, isRest: boolean): void {
  sqlite.runSync(
    `UPDATE routine_days SET is_rest = ?, workout_id = CASE WHEN ? THEN NULL ELSE workout_id END, updated_at = ?
      WHERE day_of_week = ?;`,
    [isRest ? 1 : 0, isRest ? 1 : 0, Date.now(), dayOfWeek],
  );
  bumpRevision();
}

// ---------------------------------------------------------------- presets

export function listWorkouts(): WorkoutSummary[] {
  const rows = sqlite.getAllSync<{ id: string; name: string; exercise_count: number; planned_sets: number | null }>(
    `SELECT w.id, w.name,
            (SELECT COUNT(*) FROM workout_exercises x WHERE x.workout_id = w.id) AS exercise_count,
            (SELECT SUM(planned_sets) FROM workout_exercises x WHERE x.workout_id = w.id) AS planned_sets
       FROM workouts w
      ORDER BY w.name COLLATE NOCASE;`,
  );
  const days = sqlite.getAllSync<{ day_of_week: number; workout_id: string }>(
    `SELECT day_of_week, workout_id FROM routine_days WHERE workout_id IS NOT NULL AND is_rest = 0 ORDER BY day_of_week;`,
  );
  return rows.map((r) => ({
    ...r,
    planned_sets: r.planned_sets ?? 0,
    days: days.filter((d) => d.workout_id === r.id).map((d) => d.day_of_week),
  }));
}

export function getWorkout(id: string): WorkoutSummary | null {
  return listWorkouts().find((w) => w.id === id) ?? null;
}

export function getWorkoutExercises(workoutId: string): RoutineExerciseRow[] {
  return sqlite.getAllSync<RoutineExerciseRow>(
    `SELECT x.id, x.workout_id, x.exercise_id, x.position, x.planned_sets,
            e.name, e.equipment, e.muscle_group, e.weight_step, e.is_bodyweight
       FROM workout_exercises x
       JOIN exercises e ON e.id = x.exercise_id
      WHERE x.workout_id = ?
      ORDER BY x.position;`,
    [workoutId],
  );
}

const takenNames = (exceptId?: string) =>
  sqlite
    .getAllSync<{ id: string; name: string }>('SELECT id, name FROM workouts;')
    .filter((w) => w.id !== exceptId)
    .map((w) => w.name);

/** A new, empty preset, named uniquely ("Pull", then "Pull 2"). Optionally put on a day too. */
export function createWorkout(name: string, dayOfWeek?: number): string {
  const id = newId('w_');
  const now = Date.now();
  sqlite.withTransactionSync(() => {
    sqlite.runSync('INSERT INTO workouts (id, name, created_at, updated_at) VALUES (?, ?, ?, ?);', [
      id,
      uniqueName(name, takenNames()),
      now,
      now,
    ]);
    if (dayOfWeek) {
      sqlite.runSync(`UPDATE routine_days SET workout_id = ?, is_rest = 0, updated_at = ? WHERE day_of_week = ?;`, [
        id,
        now,
        dayOfWeek,
      ]);
    }
  });
  bumpRevision();
  return id;
}

/** False when another preset already has that name (names are how sessions are compared). */
export function renameWorkout(id: string, name: string): boolean {
  const clean = name.trim();
  if (!clean) return true;
  if (takenNames(id).some((n) => n.toLowerCase() === clean.toLowerCase())) return false;
  sqlite.runSync('UPDATE workouts SET name = ?, updated_at = ? WHERE id = ?;', [clean, Date.now(), id]);
  bumpRevision();
  return true;
}

/** A copy with the same exercises and planned sets, for changing one day only. */
export function duplicateWorkout(id: string): string | null {
  const source = getWorkout(id);
  if (!source) return null;
  const copy = newId('w_');
  const now = Date.now();
  sqlite.withTransactionSync(() => {
    sqlite.runSync('INSERT INTO workouts (id, name, created_at, updated_at) VALUES (?, ?, ?, ?);', [
      copy,
      uniqueName(`${source.name} copy`, takenNames()),
      now,
      now,
    ]);
    getWorkoutExercises(id).forEach((x, position) => {
      sqlite.runSync(
        `INSERT INTO workout_exercises (id, workout_id, exercise_id, position, planned_sets) VALUES (?, ?, ?, ?, ?);`,
        [newId('wx_'), copy, x.exercise_id, position, x.planned_sets],
      );
    });
  });
  bumpRevision();
  return copy;
}

/** Refused while a day uses it: say which days, so the person can change them first. */
export function deleteWorkout(id: string): { ok: true } | { ok: false; days: number[] } {
  const used = getWorkout(id)?.days ?? [];
  if (used.length) return { ok: false, days: used };
  sqlite.runSync('DELETE FROM workouts WHERE id = ?;', [id]);
  bumpRevision();
  return { ok: true };
}

/** Adds at the end, planning as many sets as were done last time in this workout (else 3). */
export function addExerciseToWorkout(workoutId: string, exerciseId: string): void {
  const max = sqlite.getFirstSync<{ m: number | null }>(
    'SELECT MAX(position) AS m FROM workout_exercises WHERE workout_id = ?;',
    [workoutId],
  );
  const name = getWorkout(workoutId)?.name ?? '';
  sqlite.runSync(
    `INSERT INTO workout_exercises (id, workout_id, exercise_id, position, planned_sets) VALUES (?, ?, ?, ?, ?);`,
    [newId('wx_'), workoutId, exerciseId, (max?.m ?? -1) + 1, lastSetCount(sqlite, name, exerciseId) ?? DEFAULT_PLANNED_SETS],
  );
  bumpRevision();
}

export function removeWorkoutExercise(id: string): void {
  sqlite.runSync('DELETE FROM workout_exercises WHERE id = ?;', [id]);
  bumpRevision();
}

export function replaceWorkoutExercise(id: string, exerciseId: string): void {
  sqlite.runSync('UPDATE workout_exercises SET exercise_id = ? WHERE id = ?;', [exerciseId, id]);
  bumpRevision();
}

export function setPlannedSets(id: string, sets: number): void {
  sqlite.runSync('UPDATE workout_exercises SET planned_sets = ? WHERE id = ?;', [clampPlannedSets(sets), id]);
  bumpRevision();
}

export function moveWorkoutExercise(workoutId: string, id: string, delta: -1 | 1): void {
  const ids = getWorkoutExercises(workoutId).map((x) => x.id);
  const index = ids.indexOf(id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= ids.length) return;
  [ids[index], ids[target]] = [ids[target] as string, ids[index] as string];
  sqlite.withTransactionSync(() => {
    ids.forEach((x, position) => sqlite.runSync('UPDATE workout_exercises SET position = ? WHERE id = ?;', [position, x]));
  });
  bumpRevision();
}

// ---------------------------------------------------------------- exercises

export function searchExercises(query: string, group: MuscleGroup | 'all'): ExerciseRow[] {
  const q = `%${query.trim()}%`;
  const clauses = ['archived_at IS NULL'];
  const params: (string | number)[] = [];
  if (query.trim()) {
    clauses.push('name LIKE ?');
    params.push(q);
  }
  if (group !== 'all') {
    clauses.push('muscle_group = ?');
    params.push(group);
  }
  return sqlite.getAllSync<ExerciseRow>(
    `SELECT id, name, equipment, muscle_group, weight_step, is_bodyweight, is_custom
       FROM exercises
      WHERE ${clauses.join(' AND ')}
      ORDER BY name COLLATE NOCASE
      LIMIT 300;`,
    params,
  );
}

/** Exercises the user has actually logged, most recent first. Better ranking than alphabetical. */
export function recentExercises(limit = 6): ExerciseRow[] {
  return sqlite.getAllSync<ExerciseRow>(
    `SELECT e.id, e.name, e.equipment, e.muscle_group, e.weight_step, e.is_bodyweight, e.is_custom,
            MAX(sn.started_at) AS last_used
       FROM exercises e
       JOIN session_exercises se ON se.exercise_id = e.id
       JOIN sessions sn ON sn.id = se.session_id AND sn.status = 'completed'
      WHERE e.archived_at IS NULL
      GROUP BY e.id
      ORDER BY last_used DESC
      LIMIT ?;`,
    [limit],
  );
}

export function createExercise(
  name: string,
  equipment: Equipment,
  muscleGroup: MuscleGroup,
): string | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const existing = sqlite.getFirstSync<{ id: string }>(
    `SELECT id FROM exercises WHERE name = ? COLLATE NOCASE;`,
    [trimmed],
  );
  if (existing) return existing.id;

  const id = newId('ex_');
  const step = equipment === 'machine' ? 2.5 : equipment === 'barbell' ? 2.5 : 1.25;
  sqlite.runSync(
    `INSERT INTO exercises (id, name, equipment, muscle_group, is_custom, weight_step, is_bodyweight)
     VALUES (?, ?, ?, ?, 1, ?, ?);`,
    [id, trimmed, equipment, muscleGroup, step, equipment === 'bodyweight' ? 1 : 0],
  );
  bumpRevision();
  return id;
}

export function getExercise(id: string): ExerciseRow | null {
  return (
    sqlite.getFirstSync<ExerciseRow>(
      `SELECT id, name, equipment, muscle_group, weight_step, is_bodyweight, is_custom
         FROM exercises WHERE id = ?;`,
      [id],
    ) ?? null
  );
}

import type { SQLiteDatabase } from 'expo-sqlite';
import { newId } from '@/lib/id';
import { DEFAULT_PLANNED_SETS, presetsFromRoutine, usualSetCount } from '@/features/routine/presets';

/**
 * How many sets of an exercise you usually do in a workout of this name: the
 * starting point for its planned sets (usualSetCount). Null when never done.
 */
export function lastSetCount(db: SQLiteDatabase, workoutName: string, exerciseId: string): number | null {
  const rows = db.getAllSync<{ n: number }>(
    `SELECT COUNT(s.id) AS n
       FROM session_exercises se
       JOIN sessions sn ON sn.id = se.session_id
       JOIN sets s ON s.session_exercise_id = se.id AND s.skipped = 0 AND s.drop_index = 0
      WHERE se.exercise_id = ? AND sn.name = ? COLLATE NOCASE AND sn.status = 'completed'
      GROUP BY se.id
      ORDER BY sn.started_at DESC
      LIMIT 3;`,
    [exerciseId, workoutName],
  );
  return usualSetCount(rows.map((r) => r.n));
}

/**
 * Builds presets from routine_days + routine_exercises (the routine as it was
 * stored before presets), links each day to its preset, and links past
 * sessions to the preset of the same name so renaming one keeps its history.
 * Used by migration v7 and when importing a backup made before presets.
 */
export function rebuildWorkoutsFromRoutine(db: SQLiteDatabase): void {
  const days = db.getAllSync<{ day_of_week: number; name: string | null; is_rest: number }>(
    'SELECT day_of_week, name, is_rest FROM routine_days;',
  );
  const items = db.getAllSync<{ day_of_week: number; exercise_id: string; position: number }>(
    'SELECT day_of_week, exercise_id, position FROM routine_exercises;',
  );
  const now = Date.now();
  db.execSync('UPDATE routine_days SET workout_id = NULL;');
  db.execSync('DELETE FROM workout_exercises;');
  db.execSync('DELETE FROM workouts;');
  for (const plan of presetsFromRoutine(days, items)) {
    const id = newId('w_');
    db.runSync('INSERT INTO workouts (id, name, created_at, updated_at) VALUES (?, ?, ?, ?);', [id, plan.name, now, now]);
    plan.exerciseIds.forEach((exerciseId, position) => {
      db.runSync(
        `INSERT INTO workout_exercises (id, workout_id, exercise_id, position, planned_sets)
         VALUES (?, ?, ?, ?, ?);`,
        [newId('wx_'), id, exerciseId, position, lastSetCount(db, plan.sessionName, exerciseId) ?? DEFAULT_PLANNED_SETS],
      );
    });
    for (const dow of plan.days) {
      db.runSync('UPDATE routine_days SET workout_id = ? WHERE day_of_week = ?;', [id, dow]);
    }
  }
  db.execSync(
    `UPDATE sessions
        SET workout_id = (SELECT w.id FROM workouts w WHERE w.name = sessions.name COLLATE NOCASE)
      WHERE workout_id IS NULL;`,
  );
}

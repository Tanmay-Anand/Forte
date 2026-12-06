import { test } from 'node:test';
import assert from 'node:assert/strict';
import { presetsFromRoutine, uniqueName, clampPlannedSets } from '../src/features/routine/presets.ts';

const day = (dow, name, isRest = 0) => ({ day_of_week: dow, name, is_rest: isRest });
const items = (dow, ...ids) => ids.map((exercise_id, position) => ({ day_of_week: dow, exercise_id, position }));

test('each planned day becomes a preset; rest and empty unnamed days get none', () => {
  const plans = presetsFromRoutine(
    [day(1, 'Chest + Triceps'), day(2, null), day(3, 'Back + Biceps'), day(4, null, 1), day(5, 'Shoulder + Legs')],
    [...items(1, 'bench', 'mte'), ...items(3, 'lat', 'row'), ...items(5, 'sdp', 'calf')],
  );
  assert.deepEqual(
    plans.map((p) => [p.name, p.exerciseIds.join(','), p.days.join(',')]),
    [
      ['Chest + Triceps', 'bench,mte', '1'],
      ['Back + Biceps', 'lat,row', '3'],
      ['Shoulder + Legs', 'sdp,calf', '5'],
    ],
  );
});

test('a duplicated day shares one preset; same name, different exercises stays apart', () => {
  const plans = presetsFromRoutine(
    [day(1, 'Pull'), day(4, 'Pull'), day(6, 'pull')],
    [...items(1, 'lat', 'row'), ...items(4, 'lat', 'row'), ...items(6, 'row', 'curl')],
  );
  assert.deepEqual(
    plans.map((p) => [p.name, p.days.join(',')]),
    [
      ['Pull', '1,4'],
      ['pull (Sat)', '6'],
    ],
  );
});

test('exercise order is kept, and an unnamed day with exercises is a "Workout"', () => {
  const plans = presetsFromRoutine([day(2, '  ')], [{ day_of_week: 2, exercise_id: 'b', position: 1 }, { day_of_week: 2, exercise_id: 'a', position: 0 }]);
  assert.deepEqual([plans[0].name, plans[0].exerciseIds], ['Workout', ['a', 'b']]);
});

test('new names never collide, ignoring case', () => {
  assert.equal(uniqueName('Pull', ['Push']), 'Pull');
  assert.equal(uniqueName('pull', ['Pull', 'Pull 2']), 'pull 3');
  assert.equal(uniqueName('  ', []), 'Workout');
});

test('planned sets stay between 1 and 10', () => {
  assert.deepEqual([clampPlannedSets(0), clampPlannedSets(4.4), clampPlannedSets(14)], [1, 4, 10]);
});

test('planned sets follow your usual count, not one short session', async () => {
  const { usualSetCount } = await import('../src/features/routine/presets.ts');
  assert.equal(usualSetCount([1, 3, 3]), 3); // newest first: one cut-off session
  assert.equal(usualSetCount([4, 3]), 4); // a tie goes to the larger
  assert.equal(usualSetCount([5]), 5);
  assert.equal(usualSetCount([]), null);
});

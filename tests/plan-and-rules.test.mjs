import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHistory,
  exerciseFindings,
  periodBrief,
  sessionBaseline,
  sessionBrief,
  workoutTargets,
} from '../src/features/analysis/index.ts';

/**
 * Rules that use the plan (planned vs done), the rest floor and off-day
 * targets. Most fixtures are copied from real exports: Back + Biceps on 1 Dec
 * 2026 and Chest + Triceps on 3 Dec 2026, with the sessions before them. The
 * 2 Dec Shoulder + Legs session is rebuilt from its description (two planned
 * exercises skipped, one done with 3 of 4 sets).
 */

const EXERCISES = {
  lat: ['Lat Pulldown', 'back', 2.5],
  row: ['Machine Row', 'back', 2.5],
  preacher: ['Machine Preacher Curl', 'biceps', 2.5],
  cable: ['Cable Curl', 'biceps', 2.5],
  hammer: ['Hammer Curl', 'biceps', 2.5],
  rope: ['Rope Hammer Curl', 'biceps', 1.25],
  bench: ['Bench Press', 'chest', 2.5],
  mte: ['Machine Tricep Extension', 'triceps', 2.5],
  push: ['Tricep Pushdown', 'triceps', 2.5],
  ote: ['Overhead Tricep Extension', 'triceps', 1.25],
  sdp: ['Seated Dumbbell Press', 'shoulders', 2],
  lateral: ['Lateral Raise', 'shoulders', 1],
  pushup: ['Push-ups', 'chest', 2.5, true],
  legpress: ['Leg Press', 'quads', 5],
  legext: ['Leg Extension', 'quads', 2.5],
  calf: ['Standing Calf Raise', 'calves', 5],
  facepull: ['Face Pull', 'shoulders', 2.5],
};

/**
 * sessions: [{ date: 'YYYY-MM-DD', name, plan?: true, lifts: [[id, sets, opts?]] }]
 * sets: [[weight, reps, restSeconds?]]; the first set's rest is always null.
 * opts: { planned?: n, extra?: true, skipped?: true, reason?: 'time' }.
 * Sessions with plan: true record the plan (plan_recorded = 1).
 */
function history(sessions) {
  const input = { sessions: [], exercises: [], sessionExercises: [], sets: [] };
  sessions.forEach((s, i) => {
    const sid = `s${i}`;
    const start = Date.parse(`${s.date}T12:00:00Z`);
    input.sessions.push({
      id: sid,
      name: s.name,
      started_at: start,
      ended_at: start + (s.minutes ?? 45) * 60_000,
      status: 'completed',
      note: null,
      effort: null,
      plan_recorded: s.plan ? 1 : 0,
    });
    s.lifts.forEach(([ex, sets, opts = {}], position) => {
      const seid = `${sid}_${ex}`;
      input.sessionExercises.push({
        id: seid,
        session_id: sid,
        exercise_id: ex,
        position,
        skipped: opts.skipped ? 1 : 0,
        ad_hoc: opts.extra ? 1 : 0,
        planned_sets: opts.planned ?? null,
        skip_reason: opts.reason ?? null,
      });
      sets.forEach(([weight, reps, rest = null], n) => {
        input.sets.push({
          session_exercise_id: seid,
          set_number: n + 1,
          weight_kg: weight,
          reps,
          completed_at: start + n * 120_000,
          rest_before_s: n === 0 ? null : rest,
          skipped: 0,
          drop_index: 0,
        });
      });
    });
  });
  for (const [id, [name, group, step, bw]] of Object.entries(EXERCISES)) {
    input.exercises.push({ id, name, muscle_group: group, is_bodyweight: bw ? 1 : 0, weight_step: step });
  }
  return buildHistory(input);
}

const brief = (h, id) => sessionBrief(h, id, { unit: 'kg', includeNotes: false, body: null });
const mmss = (m, s) => m * 60 + s;

// ----------------------------------------------------------- real: 3 Dec

/** Chest + Triceps from the 3 Dec export: 16, 19, 30 Nov and 3 Dec. */
const CHEST = [
  {
    date: '2026-11-16',
    name: 'Chest + Triceps',
    lifts: [
      ['bench', [[20, 15], [25, 8, mmss(1, 25)], [40, 4, mmss(3, 32)], [35, 8, mmss(3, 3)]]],
      ['push', [[35, 8], [35, 10, mmss(1, 15)], [35, 8, mmss(2, 23)], [30, 10, mmss(3, 28)]]],
      ['ote', [[12.5, 8], [12.5, 8, mmss(3, 16)], [12.5, 8, 0]]],
    ],
  },
  {
    date: '2026-11-19',
    name: 'Chest + Triceps',
    lifts: [
      ['bench', [[20, 15], [30, 8, mmss(1, 46)], [40, 5, mmss(1, 59)], [40, 4, mmss(2, 35)]]],
      ['mte', [[35, 8], [30, 10, mmss(2, 22)], [30, 10, mmss(1, 20)], [30, 6, mmss(2, 2)]]],
      ['ote', [[12.5, 8], [12.5, 8, 2], [12.5, 8, 0]]],
    ],
  },
  {
    date: '2026-11-30',
    name: 'Chest + Triceps',
    lifts: [
      ['bench', [[20, 12], [30, 8, mmss(1, 29)], [30, 8, mmss(1, 32)], [35, 6, mmss(3, 0)]]],
      ['push', [[35, 8], [30, 7, mmss(1, 50)], [30, 8, mmss(1, 42)], [30, 10, mmss(4, 13)]]],
      ['ote', [[12.5, 10], [12.5, 8, mmss(2, 18)], [12.5, 10, 19], [12.5, 10, mmss(2, 3)]]],
    ],
  },
  {
    date: '2026-12-03',
    name: 'Chest + Triceps',
    lifts: [
      ['bench', [[20, 12], [35, 8, 55], [35, 8, mmss(1, 46)], [35, 7, mmss(2, 53)]]],
      ['mte', [[30, 8], [30, 10, mmss(1, 22)], [30, 6, mmss(1, 30)], [30, 8, mmss(1, 56)]]],
      ['ote', [[12.5, 10], [12.5, 8, mmss(2, 31)]]],
    ],
  },
];

// ------------------------------------------------------------- rest floor

test('rests under 15 s are logging slips: left out of the average', () => {
  const h = history(CHEST);
  const ote = (date) => h.sessions.find((s) => new Date(s.startedAt).toISOString().startsWith(date)).exercises.find((e) => e.exerciseId === 'ote');
  // 19 Nov logged 00:02 and 00:00: no real rest at all.
  assert.equal(ote('2026-11-19').avgRest, null);
  // 16 Nov: 03:16 counts, 00:00 doesn't.
  assert.equal(ote('2026-11-16').avgRest, mmss(3, 16));
  // 30 Nov: 00:19 is short but real.
  assert.equal(Math.round(ote('2026-11-30').avgRest), Math.round((mmss(2, 18) + 19 + mmss(2, 3)) / 3));
});

test('the export says "rest not recorded" instead of 00:00 or 00:02', () => {
  const h = history(CHEST);
  const text = brief(h, 's3');
  assert.ok(text.includes('12.5×8, 12.5×8 (rest not recorded), 12.5×8 (rest not recorded)'), text);
  assert.ok(text.includes('12.5×10 (rest 00:19)'));
  assert.ok(text.includes('"Rest not recorded" marks a rest under 15 s'));
});

// ------------------------------------------------------- off-day targets

const legDays = (...lastSessions) =>
  history([
    { date: '2026-11-21', name: 'Shoulder + Legs', lifts: [['legext', [[40, 12], [40, 12, 90], [40, 12, 90]]]] },
    { date: '2026-11-25', name: 'Shoulder + Legs', lifts: [['legext', [[40, 12], [40, 12, 90], [40, 12, 90]]]] },
    ...lastSessions,
  ]);

test('one bad Leg Extension session does not set the target', () => {
  const h = legDays({ date: '2026-11-28', name: 'Shoulder + Legs', lifts: [['legext', [[40, 6]]]] });
  const t = workoutTargets(h, 'Shoulder + Legs', ['legext'], 'kg').legext;
  assert.deepEqual([t.weightKg, t.reps], [40, 12]);
  assert.match(t.reason, /^28 Nov looked like an off day \(best set 40 kg × 6, against 40 kg × 12 on 25 Nov\)\. Repeat 25 Nov first\.$/);
});

test('two low sessions in a row are a real change: the target follows the latest', () => {
  const h = legDays(
    { date: '2026-11-28', name: 'Shoulder + Legs', lifts: [['legext', [[40, 6]]]] },
    { date: '2026-12-02', name: 'Shoulder + Legs', lifts: [['legext', [[40, 6]]]] },
  );
  const t = workoutTargets(h, 'Shoulder + Legs', ['legext'], 'kg').legext;
  assert.deepEqual([t.weightKg, t.reps], [40, 7]);
  assert.match(t.reason, /on 2 Dec/);
});

test('a normal session progresses as before, and the reason names its date', () => {
  const h = history(CHEST);
  const t = workoutTargets(h, 'Chest + Triceps', ['bench'], 'kg').bench;
  assert.deepEqual([t.weightKg, t.reps], [35, 8]);
  assert.equal(t.reason, 'On 3 Dec, sets at 35 kg ranged from 7 to 8 reps. Match 8 on every set first.');
});

// ----------------------------------------------------------- dated trends

test('"Lifting less" names the two sessions it judged', () => {
  const day = (date, reps) => ({ date, name: 'Push', lifts: [['bench', [[60, reps], [60, reps, 120]]]] });
  const h = history([
    day('2026-11-02', 8),
    day('2026-11-06', 8),
    day('2026-11-09', 8),
    day('2026-11-13', 8),
    day('2026-11-16', 4),
    day('2026-11-20', 4),
  ]);
  const f = exerciseFindings(h.exercises.bench, 'kg').find((x) => x.kind === 'regressing');
  assert.ok(f);
  assert.match(f.text, /^The last two sessions with it \(16 Nov, 20 Nov\) came in about/);
});

// ------------------------------------------- planned vs done: 2 Dec, rebuilt

/** A full Shoulder + Legs as planned, before plan tracking (plan_recorded 0). */
const shoulderLegs = (date) => ({
  date,
  name: 'Shoulder + Legs',
  lifts: [
    ['sdp', [[16, 10], [16, 10, 90], [16, 9, 95], [16, 8, 100]]],
    ['lateral', [[8, 12], [8, 12, 60], [8, 11, 60]]],
    ['pushup', [[0, 15], [0, 13, 60], [0, 12, 60]]],
    ['legpress', [[100, 12], [100, 12, 120], [100, 10, 120]]],
    ['legext', [[40, 12], [40, 12, 90], [40, 12, 90]]],
    ['calf', [[60, 15], [60, 15, 60], [60, 14, 60]]],
  ],
});

/**
 * 2 Dec: Seated Dumbbell Press 3 of 4 planned sets, Push-ups skipped (time),
 * Standing Calf Raise skipped (no reason). Everything else as planned.
 */
const DEC2 = {
  date: '2026-12-02',
  name: 'Shoulder + Legs',
  plan: true,
  lifts: [
    ['sdp', [[16, 10], [16, 10, 90], [16, 9, 95]], { planned: 4 }],
    ['lateral', [[8, 12], [8, 12, 60], [8, 12, 60]], { planned: 3 }],
    ['pushup', [], { planned: 3, skipped: true, reason: 'time' }],
    ['legpress', [[100, 12], [100, 12, 120], [100, 11, 120]], { planned: 3 }],
    ['legext', [[40, 12], [40, 12, 90], [40, 12, 90]], { planned: 3 }],
    ['calf', [], { planned: 3, skipped: true }],
  ],
};

const legsHistory = () =>
  history([shoulderLegs('2026-11-18'), shoulderLegs('2026-11-21'), shoulderLegs('2026-11-25'), shoulderLegs('2026-11-28'), DEC2]);

test('2 Dec: the export lists what was skipped and what was partial', () => {
  const h = legsHistory();
  const text = brief(h, 's4');
  assert.ok(text.includes('\nSkipped (planned): Push-ups (time), Standing Calf Raise\n'), text);
  assert.ok(text.includes('\nPartial: Seated Dumbbell Press (3 of 4 sets)\n'));
  assert.ok(!text.includes('Extra (not in the plan)'));
  // The rule, saying the older sessions in the brief can't show skips.
  assert.ok(text.includes('"Skipped (planned)" lists exercises in the session\'s plan that were not done'));
  assert.ok(text.includes('Sessions before 2 Dec record only what was done, not what was skipped.'));
});

test('2 Dec: volume is compared on shared exercises, and the skips are named', () => {
  const h = legsHistory();
  const b = sessionBaseline(h, 's4');
  assert.equal(b.basis, 'shared');
  // Same weights and reps on what was done: about level, not "29% below".
  assert.ok(Math.abs(b.volumeChange) < 0.05, `shared change ${b.volumeChange}`);
  assert.ok(b.totalChange < -0.05, `total change ${b.totalChange}`);
  const line = brief(h, 's4').split('\n').find((l) => l.startsWith('Calculated: on the exercises'));
  assert.ok(line, 'shared-basis line');
  assert.match(line, /volume is level with the median of the previous 4 Shoulder \+ Legs sessions/);
  assert.match(line, /Total volume, including exercises not shared, is 32% below it\./);
  assert.match(line, /This session skipped Push-ups, Standing Calf Raise from its plan\./);
});

test('2 Dec: a skip is not a drop; the target says when it was last done', () => {
  const h = legsHistory();
  const t = workoutTargets(h, 'Shoulder + Legs', ['calf'], 'kg').calf;
  assert.deepEqual([t.weightKg, t.reps], [60, 15]);
  assert.equal(t.reason, 'On 28 Nov, sets at 60 kg ranged from 14 to 15 reps. Match 15 on every set first. Skipped on 2 Dec.');
  // No "Lifting less" from a skip: calf has no 2 Dec point at all.
  assert.equal(h.exercises.calf.points.at(-1).at, Date.parse('2026-11-28T12:00:00Z'));
});

test('2 Dec: the period export puts each skip in date order', () => {
  const h = legsHistory();
  const text = periodBrief(h, Date.parse('2026-12-03T00:00:00Z'), { unit: 'kg', includeNotes: false, body: null });
  const calf = text.slice(text.indexOf('Standing Calf Raise:'));
  assert.match(calf, /- 28 Nov: 60×15[^\n]*\n- 2 Dec: skipped \(planned\)/);
  assert.ok(text.includes('- 2 Dec: skipped (planned, time)'));
  assert.ok(text.includes('3 of 4 planned sets'));
});

test('a session that did its plan exactly gets no plan lines', () => {
  const h = history([{ ...DEC2, lifts: DEC2.lifts.map(([id, sets]) => [id, sets.length ? sets : [[10, 10]], { planned: sets.length || 1 }]) }]);
  const text = brief(h, 's0');
  assert.ok(!text.includes('Skipped (planned):'));
  assert.ok(!text.includes('Partial:'));
});

test('sessions from before plan tracking get no lines, and the rule says why', () => {
  const h = history(CHEST);
  const text = brief(h, 's3');
  assert.ok(!text.includes('Skipped (planned):'));
  assert.ok(text.includes('These sessions record only what was done, so skips cannot be seen.'));
});

test('an exercise added on the day is an extra', () => {
  const h = history([{ ...DEC2, lifts: [...DEC2.lifts, ['facepull', [[20, 15], [20, 15, 60]], { extra: true }]] }]);
  assert.ok(brief(h, 's0').includes('\nExtra (not in the plan): Face Pull\n'));
  assert.equal(h.sessions[0].exercises.find((e) => e.exerciseId === 'facepull').partial, false);
});

test('when every session did the same exercises, total volume is compared as before', () => {
  const h = history([shoulderLegs('2026-11-18'), shoulderLegs('2026-11-21'), shoulderLegs('2026-11-25'), shoulderLegs('2026-11-28')]);
  const b = sessionBaseline(h, 's3');
  assert.equal(b.basis, 'all');
  assert.equal(b.volumeChange, b.totalChange);
});

test('a partial session never counts as "More reps, same weight"', () => {
  const day = (date, sets, planned) => ({
    date,
    name: 'Push',
    plan: true,
    lifts: [['bench', sets, { planned }]],
  });
  const three = [[60, 8], [60, 8, 120], [60, 8, 120]];
  const h = history([day('2026-11-02', [[60, 8], [60, 8, 120]], 3), day('2026-11-06', three, 3), day('2026-11-09', three, 3), day('2026-11-13', three, 3)]);
  assert.ok(!exerciseFindings(h.exercises.bench, 'kg').some((f) => f.kind === 'reps_up_weight_flat'));
});

test('2 Dec: stopping early is not an off day, but it does not move the target either', () => {
  const t = workoutTargets(legsHistory(), 'Shoulder + Legs', ['sdp'], 'kg').sdp;
  assert.deepEqual([t.weightKg, t.reps], [16, 10]);
  assert.equal(t.reason, 'On 2 Dec only 3 of 4 planned sets were done. Do them all at 16 kg × 10 first, as on 28 Nov.');
});

test('too little in common: says so instead of a misleading percentage', () => {
  const h = history([
    shoulderLegs('2026-11-18'),
    shoulderLegs('2026-11-21'),
    shoulderLegs('2026-11-25'),
    {
      date: '2026-12-06',
      name: 'Shoulder + Legs',
      plan: true,
      lifts: [
        ['lateral', [[8, 12]], { planned: 3 }],
        ...['sdp', 'pushup', 'legpress', 'legext', 'calf'].map((id) => [id, [], { planned: 3, skipped: true, reason: 'not_reached' }]),
      ],
    },
  ]);
  const b = sessionBaseline(h, 's3');
  assert.equal(b.tooDifferent, true);
  assert.ok(brief(h, 's3').includes('too few in common to compare like for like, so this compares total volume only.'));
});

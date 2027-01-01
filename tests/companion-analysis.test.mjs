import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analysis } from '../companion/server.mjs';
import { buildHistory, formatTarget, sessionBaseline, sessionBrief, usualVolumeLine, workoutTargets } from '../src/features/analysis/index.ts';

/**
 * The companion's pages against the phone, for the same backup: targets, the
 * line about usual volume, and what was skipped, partial or extra.
 */

const EXERCISES = { rdl: 'Romanian Deadlift', press: 'Leg Press', curl: 'Leg Curl', pull: 'Face Pull' };
const three = (kg, reps) => [[kg, reps], [kg, reps], [kg, reps]];

/** sessions: [{ date, name, plan?, lifts: [[id, sets, { planned?, extra?, reason? }?]] }] */
function backup(sessions) {
  const out = { format: 'forte-export', settings: [], sessions: [], sessionExercises: [], sets: [] };
  out.exercises = Object.entries(EXERCISES).map(([id, name]) => ({ id, name, muscle_group: 'hamstrings', is_bodyweight: 0, weight_step: 2.5 }));
  sessions.forEach((s, i) => {
    const at = Date.parse(`${s.date}T12:00:00Z`);
    out.sessions.push({ id: `s${i}`, name: s.name, started_at: at, ended_at: at + 3_600_000, status: 'completed', note: null, plan_recorded: s.plan ? 1 : 0 });
    s.lifts.forEach(([id, sets, o = {}], position) => {
      const se = `s${i}_${id}`;
      out.sessionExercises.push({
        id: se, session_id: `s${i}`, exercise_id: id, position, skipped: sets.length ? 0 : 1,
        ad_hoc: o.extra ? 1 : 0, planned_sets: o.planned ?? null, skip_reason: o.reason ?? null,
      });
      sets.forEach(([kg, reps], n) =>
        out.sets.push({ session_exercise_id: se, set_number: n + 1, weight_kg: kg, reps, completed_at: at, rest_before_s: n ? 90 : null }));
    });
    out.exportedAt = at + 7_200_000;
  });
  return out;
}

const legs = (date) => ({ date, name: 'Legs', lifts: [['rdl', three(75, 8)], ['press', three(200, 10)], ['curl', three(40, 12)]] });
/** Two of three Romanian Deadlift sets, most of the plan skipped, one extra. */
const CUT_SHORT = {
  date: '2026-12-02',
  name: 'Legs',
  plan: true,
  lifts: [
    ['rdl', [[77.5, 8], [75, 8]], { planned: 3 }],
    ['press', [], { planned: 3, reason: 'equipment' }],
    ['curl', [], { planned: 3 }],
    ['pull', three(20, 15), { extra: true }],
  ],
};
const BACKUP = backup([legs('2026-11-18'), legs('2026-11-21'), legs('2026-11-25'), CUT_SHORT]);
const page = (bundle) => analysis({ file: 'test.json', folder: '.' }, bundle);

test('companion: a partial session does not move the target', () => {
  const rdl = page(BACKUP).lifts.find((l) => l.id === 'rdl');
  assert.equal(rdl.target, '75 kg × 8');
  assert.equal(rdl.targetWhy, 'On 2 Dec only 2 of 3 planned sets were done. Do them all at 75 kg × 8 first, as on 25 Nov.');
});

test('companion: every target is the phone’s, and the last session’s are the AI brief’s', () => {
  const history = buildHistory(BACKUP);
  const brief = sessionBrief(history, 's3', { unit: 'kg', includeNotes: false, body: null });
  const shown = page(BACKUP).lifts;
  const phone = workoutTargets(history, 'Legs', Object.keys(EXERCISES), 'kg');
  assert.equal(shown.length, 4);
  for (const l of shown) {
    assert.deepEqual([l.target, l.targetWhy], [formatTarget(phone[l.id], 'kg'), phone[l.id].reason]);
    if (l.id === 'rdl' || l.id === 'pull') assert.ok(brief.includes(`- ${l.name}: ${l.target}. ${l.targetWhy}`), l.name);
  }
  assert.match(shown.find((l) => l.id === 'press').targetWhy, /Skipped on 2 Dec\.$/);
});

test('companion: a lift done in two workouts is judged within the one it was last done in', () => {
  const day = (date, name, kg) => ({ date, name, lifts: [['rdl', three(kg, 8)]] });
  const b = backup([day('2026-11-16', 'Legs', 75), day('2026-11-18', 'Heavy', 100), day('2026-11-20', 'Heavy', 100), day('2026-11-23', 'Legs', 75)]);
  // Against the heavy days 75 kg would read as an off day; against Legs it is normal.
  assert.equal(page(b).lifts[0].target, '77.5 kg × 8');
});

test('companion: too few exercises in common says so, with no percentage', () => {
  assert.equal(page(BACKUP).last.usual, 'Too few exercises in common with recent Legs sessions to compare volume.');
});

test('companion: the usual-volume line is the phone’s on a shared and a full comparison', () => {
  const noCurl = { ...legs('2026-11-28'), lifts: legs('2026-11-28').lifts.slice(0, 2) };
  for (const [last, basis] of [[noCurl, 'shared'], [legs('2026-11-28'), 'all']]) {
    const b = backup([legs('2026-11-18'), legs('2026-11-21'), legs('2026-11-25'), last]);
    const baseline = sessionBaseline(buildHistory(b), 's3');
    assert.equal(baseline.basis, basis);
    assert.equal(page(b).last.usual, usualVolumeLine(baseline, 'Legs', 'kg'));
  }
});

test('companion: sessions carry what was skipped, partial and extra', () => {
  const [last, before] = page(BACKUP).sessions;
  assert.deepEqual(last.plan, {
    counts: '1 partial · 2 skipped · 1 extra',
    lines: [
      { label: 'Skipped', text: 'Leg Press (equipment), Leg Curl' },
      { label: 'Partial', text: 'Romanian Deadlift (2 of 3 sets)' },
      { label: 'Extra', text: 'Face Pull' },
    ],
  });
  // Before plan tracking there is nothing to say.
  assert.equal(before.plan, null);
});

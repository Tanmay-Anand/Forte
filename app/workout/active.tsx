import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, ScrollView, Pressable, Alert, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import Feather from '@expo/vector-icons/Feather';

import { Text } from '@/ui/Text';
import { Icon } from '@/ui/Icon';
import { Button } from '@/ui/Button';
import { Chip, ControlChip, Divider, IconButton, useGutter } from '@/ui/primitives';
import { UndoStrip, useUndo } from '@/ui/UndoStrip';
import { ActionSheet, type SheetAction } from '@/ui/ActionSheet';
import { useTheme } from '@/ui/theme';
import { space, WORKOUT_ACTION_HEIGHT } from '@/ui/tokens';

import { useQuery } from '@/lib/db-hooks';
import { useSettings } from '@/store/settings';
import { fromDisplayWeight, toDisplayWeight, formatWeight, plural, type Unit } from '@/lib/format';
import { formatDuration, formatShortDate } from '@/lib/time';

import {
  completeSession,
  deleteSet,
  discardSession,
  getActiveSession,
  getDrops,
  getPreviousPerformance,
  getSessionExercises,
  getSets,
  insertExercisesIntoSession,
  logDrop,
  logSet,
  pauseRest,
  prefillFor,
  resetRest,
  resumeRest,
  setCurrentIndex,
  replaceSessionExercise,
  setExerciseSkipped,
  setSkipReason,
  SKIP_REASONS,
  skipSet,
  type SkipReason,
  stopRest,
  toRestState,
  updateSet,
  type SetRow,
} from '@/db/queries/session';
import { NumberWell } from '@/features/workout/NumberWell';
import { NumericKeypad } from '@/features/workout/NumericKeypad';
import { RestPanel, WorkoutClock } from '@/features/workout/RestPanel';
import { PreviousLine, SetTable } from '@/features/workout/SetTable';
import { ExercisePicker } from '@/features/routine/ExercisePicker';
import { placementSlots } from '@/features/workout/placement';
import { getExercise } from '@/db/queries/routine';
import { ensureNotificationPermission } from '@/features/workout/workout-notification';
import { countableRest, formatTarget, workoutTargets } from '@/features/analysis';
import { loadHistory } from '@/db/queries/analysis';

type Keypad = { field: 'weight' | 'reps' } | null;

const KEEP_AWAKE_TAG = 'forte-workout';

/**
 * Active Workout — DESIGN.md 5.4. The screen everything else feeds.
 *
 * Optimised for one-handed use at a 30cm viewing distance by someone whose
 * attention is on a barbell. Two taps per set in the steady state:
 * COMPLETE SET starts the rest stopwatch; START SET stops it and stores the
 * duration. Rest is never typed.
 */
export default function ActiveWorkoutScreen() {
  const router = useRouter();
  const { c, reducedMotion } = useTheme();
  const gutter = useGutter();
  // At large OS font sizes even the stepper-column wells cannot hold weight and
  // reps side by side, so they stack (DESIGN.md 9).
  const { fontScale } = useWindowDimensions();
  const stackWells = fontScale >= 1.5;
  const unit = useSettings((s) => s.unit);
  const keepAwakeEnabled = useSettings((s) => s.keepAwake);
  const undo = useUndo();
  // The exercise just skipped, for its optional reason and Undo; goes after a while.
  const [skipNote, setSkipNote] = useState<{ id: string; name: string; index: number } | null>(null);
  useEffect(() => {
    if (!skipNote) return;
    const t = setTimeout(() => setSkipNote(null), 12_000);
    return () => clearTimeout(t);
  }, [skipNote]);

  const [weight, setWeight] = useState(0);
  const [reps, setReps] = useState(8);
  const [keypad, setKeypad] = useState<Keypad>(null);
  const [editingSet, setEditingSet] = useState<SetRow | null>(null);
  const [addingExercise, setAddingExercise] = useState(false);
  // Exercises picked while the picker is open. They're placed when it closes,
  // after asking where they go (Next, Second to last, Last).
  const [pendingAdds, setPendingAdds] = useState<string[]>([]);
  const [placing, setPlacing] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [justCompleted, setJustCompleted] = useState(false);
  const [flashId, setFlashId] = useState<string | null>(null);
  // Logging a drop: the wells hold the lighter weight, and the primary button
  // logs it onto the last set instead of starting a new one.
  const [dropping, setDropping] = useState(false);

  const session = useQuery(() => getActiveSession(), []);
  const exercises = useQuery(() => (session ? getSessionExercises(session.id) : []), [session?.id]);

  const index = Math.min(session?.current_index ?? 0, Math.max(0, exercises.length - 1));
  const current = exercises[index];

  const sets = useQuery(() => (current ? getSets(current.id) : []), [current?.id]);
  const drops = useQuery(() => (current ? getDrops(current.id) : []), [current?.id]);
  const previous = useQuery(
    () => (current && session ? getPreviousPerformance(current.exercise_id, session.id) : null),
    [current?.exercise_id, session?.id],
  );
  // The same target as Today's, so one bad session doesn't set it (targets.ts).
  const target = useQuery(() => {
    if (!current || !session) return undefined;
    const t = workoutTargets(loadHistory(), session.name, [current.exercise_id], unit)[current.exercise_id];
    return t ? `Target ${formatTarget(t, unit)}` : undefined;
  }, [current?.exercise_id, session?.name, unit]);

  const isLastExercise = index >= exercises.length - 1;
  const rest = session ? toRestState(session) : null;
  const resting = rest?.startedAt != null;

  // useKeepAwake() activates on mount regardless of its argument, so the
  // setting has to be applied imperatively for section 6.2 to mean anything.
  useEffect(() => {
    if (!keepAwakeEnabled) return;
    void activateKeepAwakeAsync(KEEP_AWAKE_TAG);
    return () => {
      void deactivateKeepAwake(KEEP_AWAKE_TAG);
    };
  }, [keepAwakeEnabled]);

  // Lock-screen controls need POST_NOTIFICATIONS on Android 13+. Asked here,
  // the first time a workout opens, because that is when the request makes sense.
  const lockScreenControls = useSettings((s) => s.lockScreenControls);
  useEffect(() => {
    if (lockScreenControls) void ensureNotificationPermission();
  }, [lockScreenControls]);

  // Pre-fill the wells so repeating a set costs zero taps (DESIGN.md 5.4.1).
  const refill = () => {
    if (!session || !current) return;
    const fill = prefillFor(session.id, current.id, current.exercise_id);
    setWeight(Number(toDisplayWeight(fill.weightKg, unit).toFixed(2)));
    setReps(fill.reps);
  };
  useEffect(() => {
    refill();
    setDropping(false);
    // Keyed on ids, not objects: useQuery hands back fresh objects on every
    // revision, and re-filling on each one would wipe what the user just typed.
    // sets.length is the trigger to re-fill for the next set; drops.length
    // puts the next set's values back after a drop is logged.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, current?.id, sets.length, drops.length, unit]);

  const doneCount = useMemo(
    () => exercises.filter((e) => getSets(e.id).length > 0).length,
    // getSets reads SQLite, which React cannot see: sets.length is what tells
    // this to recount after a set is logged or removed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [exercises, sets.length],
  );

  // Every exercise's logged sets, for the done and upcoming rows of the list.
  const exerciseKey = exercises.map((e) => e.id).join(',');
  const allSets = useQuery(
    () => Object.fromEntries(exercises.map((e) => [e.id, getSets(e.id).filter((s) => !s.skipped)])),
    [exerciseKey],
  );
  // What was done last time on the exercises still to come: "Last 60 × 8 · 8".
  const upcomingLast = useQuery(
    () =>
      Object.fromEntries(
        exercises.slice(index + 1).map((e) => {
          const prev = session ? getPreviousPerformance(e.exercise_id, session.id) : null;
          return [e.exercise_id, prev ? setsLine(prev.sets.filter((s) => !s.skipped), unit) : ''];
        }),
      ),
    [exerciseKey, index, session?.id, unit],
  );

  // Bring the current exercise to the top when it changes, so the list never
  // hides the thing being logged.
  const scrollRef = useRef<ScrollView>(null);
  const [currentY, setCurrentY] = useState(0);
  useEffect(() => {
    scrollRef.current?.scrollTo({ y: Math.max(0, currentY - space.s), animated: !reducedMotion });
  }, [index, currentY, reducedMotion]);

  if (!session) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bgBase, padding: gutter }}>
        <Text variant="titleM">No active workout</Text>
        <Text variant="body" color="textSecondary" style={{ marginTop: space.s }}>
          This session has already been finished or discarded.
        </Text>
        <View style={{ marginTop: space.xl }}>
          <Button label="Back to Today" onPress={() => router.replace('/')} />
        </View>
      </SafeAreaView>
    );
  }

  // ------------------------------------------------------------- actions

  const completeSet = () => {
    if (!current) return;
    // Doing it after all: a set on a skipped exercise brings it back.
    if (current.skipped && !editingSet) setExerciseSkipped(current.id, false);
    if (editingSet) {
      updateSet(editingSet.id, fromDisplayWeight(weight, unit), reps);
      setEditingSet(null);
      return;
    }
    setFlashId(logSet(session.id, current.id, fromDisplayWeight(weight, unit), reps));
  };

  const lastSet = sets[sets.length - 1];
  const canDrop = Boolean(lastSet && !lastSet.skipped && !editingSet);
  const lastDrops = lastSet ? drops.filter((d) => d.set_number === lastSet.set_number) : [];

  /**
   * Start a drop: the same set carried straight on at a lower weight
   * (40 kg × 5, then 25 kg × 8). The wells start about a quarter lighter than
   * the last part of the set, rounded down to the exercise's weight step,
   * with the same reps; adjust them, then Complete Drop.
   */
  const startDrop = () => {
    if (!current || !lastSet) return;
    const from = lastDrops[lastDrops.length - 1] ?? lastSet;
    const shown = toDisplayWeight(from.weight_kg, unit);
    const step = current.weight_step > 0 ? current.weight_step : 1;
    setWeight(Math.max(0, Number((Math.floor((shown * 0.75) / step) * step).toFixed(2))));
    setReps(from.reps);
    setDropping(true);
  };

  const completeDrop = () => {
    if (!current) return;
    const id = logDrop(session.id, current.id, fromDisplayWeight(weight, unit), reps);
    if (id) setFlashId(id);
    // drops.length changes, which refills the wells for the next set.
  };

  const cancelDrop = () => {
    setDropping(false);
    refill();
  };

  /** START SET and SKIP differ only in what the UI does next. */
  const endRest = () => {
    stopRest(session.id);
  };

  /**
   * Skip this set: record that it was not performed and move straight into
   * rest, exactly as completing it would. Cheaper than deleting a set
   * afterwards, and it keeps the log honest.
   */
  const skipThisSet = () => {
    if (!current) return;
    setEditingSet(null);
    setFlashId(skipSet(session.id, current.id));
  };

  /**
   * Swap the exercise for today only — "no lat pulldown machine free, doing
   * pull-ups instead". The weekly routine is untouched.
   */
  const replaceToday = (exerciseId: string) => {
    if (!current) return;
    const result = replaceSessionExercise(current.id, exerciseId);
    if (!result.ok) {
      Alert.alert(
        'Sets already logged',
        `${current.name} has ${result.performed} performed ${result.performed === 1 ? 'set' : 'sets'} today. Remove them first, or add the other exercise instead so both are recorded.`,
      );
    }
  };

  const nextExercise = () => {
    if (resting) stopRest(session.id);
    if (isLastExercise) {
      finish();
      return;
    }
    setJustCompleted(true);
  };

  const advance = () => {
    setJustCompleted(false);
    setCurrentIndex(session.id, Math.min(index + 1, exercises.length - 1));
  };

  /**
   * One tap: the planned exercise is recorded as skipped and the next one
   * comes up, with an optional reason and Undo just above it. Only offered
   * before any set is logged; after that, moving on records it as partial.
   */
  const skipExercise = () => {
    if (!current) return;
    if (resting) stopRest(session.id);
    setExerciseSkipped(current.id, true);
    setSkipNote({ id: current.id, name: current.name, index });
    if (!isLastExercise) advance();
  };

  /** Tap any exercise in the list to work on it; nothing logged is lost. */
  const jumpTo = (i: number) => {
    if (i === index) return;
    setJustCompleted(false);
    setEditingSet(null);
    setDropping(false);
    setCurrentIndex(session.id, i);
  };

  const finish = () => {
    completeSession(session.id);
    router.replace(`/workout/summary?id=${session.id}`);
  };

  const discard = () => {
    // One of only two confirmation dialogs in the app, because this is the one
    // genuinely unrecoverable action (DESIGN.md 5.4.5).
    Alert.alert('Discard this workout?', 'Every set logged in this session will be deleted.', [
      { text: 'Keep training', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => {
          discardSession(session.id);
          router.replace('/');
        },
      },
    ]);
  };

  const removeSet = (set: SetRow) => {
    if (set.drop_index > 0) {
      deleteSet(set.id);
      undo.offer(`Drop removed from set ${set.set_number}`, () => {
        const id = current && logDrop(session.id, current.id, set.weight_kg, set.reps, set.set_number);
        if (id) setFlashId(id);
      });
      return;
    }
    // A set goes with its drops, and comes back with them.
    const itsDrops = drops.filter((d) => d.set_number === set.set_number);
    deleteSet(set.id);
    undo.offer(`Set ${set.set_number} removed`, () => {
      if (!current) return;
      setFlashId(logSet(session.id, current.id, set.weight_kg, set.reps));
      for (const d of itsDrops) logDrop(session.id, current.id, d.weight_kg, d.reps);
    });
  };

  const menuActions: SheetAction[] = [
    {
      label: 'Replace exercise',
      hint: 'Swaps it for today only — your weekly routine is unchanged',
      onPress: () => setReplacing(true),
    },
    { label: 'Add exercise', hint: 'Then choose where it goes', onPress: () => setAddingExercise(true) },
    ...(current?.skipped
      ? [{ label: 'Unskip exercise', onPress: () => setExerciseSkipped(current.id, false) }]
      : current && !current.ad_hoc && !(allSets[current.id]?.length ?? 0)
        ? [{ label: 'Skip exercise', hint: 'Recorded as skipped from the plan', onPress: skipExercise }]
        : []),
    { label: 'End workout', hint: 'Finish here and save what you logged', onPress: finish },
    { label: 'Discard workout', destructive: true, onPress: discard },
  ];

  // ------------------------------------------------- adding mid-workout

  const slots = placementSlots(
    exercises.map((e) => e.name),
    current ? index : -1,
  );

  const finishAdding = () => {
    setAddingExercise(false);
    if (pendingAdds.length === 0) return;
    // One place to put them (the current exercise is the last, or the
    // workout is empty): nothing to ask.
    const only = slots.length === 1 ? slots[0] : undefined;
    if (only) {
      insertExercisesIntoSession(session.id, pendingAdds, only.index);
      setPendingAdds([]);
      return;
    }
    setPlacing(true);
  };

  const placingIds = pendingAdds;
  const firstId = placingIds[0];
  const placingTitle =
    placingIds.length === 1 && firstId
      ? `Where should ${getExercise(firstId)?.name ?? 'it'} go?`
      : `Where should these ${placingIds.length} exercises go?`;
  const placementActions: SheetAction[] = slots.map((slot) => ({
    label: slot.label,
    hint: slot.hint,
    onPress: () => insertExercisesIntoSession(session.id, placingIds, slot.index),
  }));

  // ---------------------------------------------------- exercise completion

  if (justCompleted && current) {
    return (
      <ExerciseComplete
        name={current.name}
        sets={sets}
        unit={unit}
        isLast={isLastExercise}
        onNext={advance}
        onBack={() => setJustCompleted(false)}
        onAddExercise={() => {
          setJustCompleted(false);
          setAddingExercise(true);
        }}
      />
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bgBase }} edges={['top', 'bottom']}>
      {/* ------------------------------------------------------- header */}
      <View
        style={{
          paddingHorizontal: gutter,
          paddingBottom: space.s,
          borderBottomWidth: 1,
          borderColor: c.hairline,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <IconButton label="Minimise workout" onPress={() => router.back()} style={{ marginLeft: -12 }}>
            <Feather name="chevron-down" size={22} color={c.textSecondary} />
          </IconButton>
          <Text variant="titleM" style={{ flex: 1 }} numberOfLines={1}>
            {session.name}
          </Text>
          <WorkoutClock startedAt={session.started_at} />
          <IconButton label="Workout options" onPress={() => setMenuOpen(true)} style={{ marginRight: -12 }}>
            <Feather name="more-horizontal" size={22} color={c.textSecondary} />
          </IconButton>
        </View>

        {/*
          A labelled bar rather than a row of dots: a filled proportion is read
          at a glance, which is the whole point of a progress indicator mid-set.
        */}
        <View style={{ marginTop: space.xs }}>
          <Text variant="caption" color="textTertiary">
            {doneCount} of {plural(exercises.length, 'exercise')}
          </Text>
          <View
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 0, max: exercises.length, now: doneCount }}
            style={{ height: 2, backgroundColor: c.hairline, marginTop: space.s, overflow: 'hidden' }}
          >
            <View
              style={{
                width: `${exercises.length ? (doneCount / exercises.length) * 100 : 0}%`,
                height: '100%',
                backgroundColor: c.textPrimary,
              }}
            />
          </View>
        </View>
      </View>

      {/*
        Rest is a strip under the header: it is the state the whole screen is
        in, and here it never pushes the set being rested for out of view.
      */}
      {resting && rest && !dropping ? (
        <RestPanel
          state={rest}
          gutter={gutter}
          onPause={() => pauseRest(session.id)}
          onResume={() => resumeRest(session.id)}
          onReset={() => resetRest(session.id)}
          onSkip={endRest}
        />
      ) : null}

      {/* --------------------------------------------------------- body */}
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: space.xl }}
        keyboardShouldPersistTaps="handled"
      >
        {!current ? (
          <View style={{ paddingVertical: space.xxl }}>
            <Text variant="titleM">No exercises in this workout</Text>
            <Text variant="body" color="textSecondary" style={{ marginTop: space.s }}>
              Add one to start logging.
            </Text>
            <View style={{ marginTop: space.xl }}>
              <Button label="Add exercise" variant="secondary" onPress={() => setAddingExercise(true)} />
            </View>
          </View>
        ) : (
          <>
            {/* The whole workout is one list: done above, now, then what is next. */}
            {exercises.slice(0, index).map((e, i) => (
              <ExerciseRow
                key={e.id}
                position={i + 1}
                name={e.name}
                detail={e.skipped ? skippedLabel(e.skip_reason) : setsLine(allSets[e.id] ?? [], unit) || 'No sets'}
                done={!e.skipped && (allSets[e.id]?.length ?? 0) > 0}
                onPress={() => jumpTo(i)}
              />
            ))}

            <View
              onLayout={(ev) => setCurrentY(ev.nativeEvent.layout.y)}
              style={{ paddingTop: space.l, paddingBottom: space.l, borderBottomWidth: 1, borderColor: c.hairline }}
            >
              <Text variant="label" color="now">
                Now · {index + 1} of {exercises.length}
              </Text>
              <Text variant="titleL" style={{ marginTop: space.xs }}>
                {current.name}
              </Text>
              <Text variant="caption" color="textTertiary" style={{ marginTop: 2 }}>
                {current.equipment}
                {current.ad_hoc ? ' · added today' : ''}
              </Text>

              {current.skipped ? (
                <SkipReasons
                  title={`${skippedLabel(current.skip_reason)}. Log a set to do it after all.`}
                  reason={current.skip_reason}
                  onReason={(r) => setSkipReason(current.id, r)}
                  undoLabel="Unskip"
                  onUndo={() => setExerciseSkipped(current.id, false)}
                />
              ) : skipNote && skipNote.id !== current.id ? (
                <SkipReasons
                  title={`Skipped ${skipNote.name}. Why?`}
                  reason={exercises.find((e) => e.id === skipNote.id)?.skip_reason ?? null}
                  onReason={(r) => {
                    setSkipReason(skipNote.id, r);
                    setSkipNote(null);
                  }}
                  undoLabel="Undo"
                  onUndo={() => {
                    setExerciseSkipped(skipNote.id, false);
                    jumpTo(skipNote.index);
                    setSkipNote(null);
                  }}
                />
              ) : null}

              <View style={{ marginTop: space.l }}>
                {previous ? (
                  <PreviousLine
                    sets={previous.sets}
                    drops={previous.drops}
                    unit={unit}
                    when={formatShortDate(previous.startedAt)}
                    target={target}
                  />
                ) : (
                  <Text variant="caption" color="textTertiary" style={{ marginBottom: space.l }}>
                    First time logging this exercise.
                  </Text>
                )}
              </View>

              <Divider />

              <View style={{ marginTop: space.m }}>
                <SetTable
                  sets={sets}
                  drops={drops}
                  unit={unit}
                  flashId={flashId}
                  onEdit={beginEdit}
                  onRemove={removeSet}
                />
              </View>

              <UndoStrip pending={undo.pending} onDismiss={undo.dismiss} />

              {/* -------------------------------------- the set being entered */}
              <View style={{ marginTop: space.l }}>
                <Text variant="label" color="textSecondary">
                  {editingSet
                    ? editingSet.drop_index > 0
                      ? `Editing drop ${editingSet.drop_index} of set ${editingSet.set_number}`
                      : `Editing set ${editingSet.set_number}`
                    : dropping && lastSet
                      ? `Drop ${lastDrops.length + 1} · set ${lastSet.set_number}`
                      : `Set ${sets.length + 1}${current.planned_sets && sets.length < current.planned_sets ? ` of ${current.planned_sets}` : ''}`}
                </Text>
                <View
                  style={{
                    flexDirection: stackWells ? 'column' : 'row',
                    gap: space.m,
                    marginTop: space.s,
                  }}
                >
                  <NumberWell
                    value={weight}
                    step={current.weight_step}
                    decimals={2}
                    unit={unit}
                    onChange={setWeight}
                    onPressValue={() => setKeypad({ field: 'weight' })}
                    accessibilityLabel="Weight"
                    style={stackWells ? undefined : { flex: 1 }}
                  />
                  <NumberWell
                    value={reps}
                    step={1}
                    min={1}
                    max={200}
                    decimals={0}
                    unit="reps"
                    onChange={(n) => setReps(Math.round(n))}
                    onPressValue={() => setKeypad({ field: 'reps' })}
                    accessibilityLabel="Reps"
                    style={stackWells ? undefined : { flex: 1 }}
                  />
                </View>

                {/*
                  Words, not boxes: the one filled control on this screen is
                  the primary action below. On the last exercise the forward
                  action says what it does ("Finish workout"), and Add exercise
                  sits here because deciding to add calf raises happens now.
                */}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space.m, columnGap: space.xl }}>
                  {editingSet ? (
                    <TextAction label="Cancel edit" onPress={() => setEditingSet(null)} />
                  ) : dropping ? (
                    <TextAction label="Cancel drop" onPress={cancelDrop} />
                  ) : (
                    <>
                      <TextAction label="Skip set" onPress={skipThisSet} />
                      {!current.skipped && !current.ad_hoc && !(allSets[current.id]?.length ?? 0) ? (
                        <TextAction label="Skip exercise" onPress={skipExercise} />
                      ) : null}
                      {canDrop ? (
                        <TextAction label={lastDrops.length ? 'Another drop' : 'Drop set'} onPress={startDrop} />
                      ) : null}
                      <TextAction label="Add exercise" onPress={() => setAddingExercise(true)} />
                      {sets.length > 0 ? (
                        <TextAction
                          label={isLastExercise ? 'Finish workout' : 'Next exercise'}
                          strong
                          onPress={nextExercise}
                        />
                      ) : null}
                    </>
                  )}
                </View>
              </View>
            </View>

            {exercises.slice(index + 1).map((e, k) => {
              const i = index + 1 + k;
              const logged = allSets[e.id] ?? [];
              const last = upcomingLast[e.exercise_id];
              return (
                <ExerciseRow
                  key={e.id}
                  position={i + 1}
                  name={e.name}
                  detail={e.skipped ? skippedLabel(e.skip_reason) : logged.length ? setsLine(logged, unit) : last ? `Last ${last}` : e.equipment}
                  done={!e.skipped && logged.length > 0}
                  onPress={() => jumpTo(i)}
                />
              );
            })}
          </>
        )}
      </ScrollView>

      {/* ------------------------------------------- primary action bar */}
      {current ? (
        <View style={{ paddingHorizontal: gutter, paddingTop: space.s }}>
          {dropping && !editingSet ? (
            <Button label="Complete drop" onPress={completeDrop} height={WORKOUT_ACTION_HEIGHT} />
          ) : resting && !editingSet ? (
            <Button
              label={`Start set ${sets.length + 1}`}
              onPress={endRest}
              height={WORKOUT_ACTION_HEIGHT}
            />
          ) : (
            <Button
              label={editingSet ? 'Save set' : 'Complete set'}
              onPress={completeSet}
              height={WORKOUT_ACTION_HEIGHT}
            />
          )}
        </View>
      ) : null}

      <NumericKeypad
        visible={keypad !== null}
        title={keypad?.field === 'reps' ? 'Reps' : 'Weight'}
        unit={keypad?.field === 'reps' ? 'reps' : unit}
        initial={keypad?.field === 'reps' ? reps : weight}
        allowDecimal={keypad?.field !== 'reps'}
        onCancel={() => setKeypad(null)}
        onDone={(value) => {
          if (keypad?.field === 'reps') setReps(Math.max(1, Math.round(value)));
          else setWeight(Math.max(0, value));
          setKeypad(null);
        }}
      />

      <ExercisePicker
        visible={addingExercise}
        title="Add to this workout"
        onClose={finishAdding}
        onAdd={(exerciseId) => setPendingAdds((ids) => [...ids, exerciseId])}
      />

      {/* Cancel or a tap outside adds nothing; the picked exercises are dropped. */}
      <ActionSheet
        visible={placing}
        title={placingTitle}
        actions={placementActions}
        onClose={() => {
          setPlacing(false);
          setPendingAdds([]);
        }}
      />

      <ActionSheet
        visible={menuOpen}
        title={current?.name ?? 'Workout'}
        actions={menuActions}
        onClose={() => setMenuOpen(false)}
      />

      <ExercisePicker
        visible={replacing}
        title={`Replace ${current?.name ?? 'exercise'}`}
        onClose={() => setReplacing(false)}
        onAdd={(exerciseId) => {
          replaceToday(exerciseId);
          setReplacing(false);
        }}
      />
    </SafeAreaView>
  );

  function beginEdit(set: SetRow) {
    setDropping(false);
    setEditingSet(set);
    setWeight(Number(toDisplayWeight(set.weight_kg, unit).toFixed(2)));
    setReps(set.reps);
  }
}

/**
 * Exercise completion — DESIGN.md 5.4.4.
 * A confirmation glance, not a checkpoint: it auto-advances after four
 * seconds, and offers a way back because a user often wants one more set.
 */
function ExerciseComplete({
  name,
  sets,
  unit,
  isLast,
  onNext,
  onBack,
  onAddExercise,
}: {
  name: string;
  sets: SetRow[];
  unit: ReturnType<typeof useSettings.getState>['unit'];
  isLast: boolean;
  onNext: () => void;
  onBack: () => void;
  onAddExercise: () => void;
}) {
  const { c } = useTheme();
  const gutter = useGutter();

  // Auto-advance after four seconds: the summary is a confirmation glance, not
  // a checkpoint. Held in a ref so a parent re-render does not restart the
  // countdown and strand the user on this screen.
  const nextRef = useRef(onNext);
  nextRef.current = onNext;
  useEffect(() => {
    // Never auto-advance off the last exercise: there, "next" ends the
    // workout, and ending a session on a four-second timer is not a
    // confirmation glance — it is a decision made for the user.
    if (isLast) return;
    const id = setTimeout(() => nextRef.current(), 4000);
    return () => clearTimeout(id);
  }, [isLast]);

  const rests = sets.map((s) => s.rest_before_s).filter(countableRest);
  const avgRest = rests.length ? rests.reduce((a, b) => a + b, 0) / rests.length : null;
  const top = sets.reduce<SetRow | null>(
    (best, s) => (!best || s.weight_kg > best.weight_kg ? s : best),
    null,
  );

  return (
    <SafeAreaView
      style={{ flex: 1, backgroundColor: c.bgBase, paddingHorizontal: gutter }}
      edges={['top', 'bottom']}
    >
      <View style={{ flex: 1, justifyContent: 'center' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Icon name="check" size={22} color="positive" />
          <Text variant="titleL" color="positive" style={{ marginLeft: space.s }}>
            {name} completed
          </Text>
        </View>
        <View style={{ marginTop: space.l }}>
          <Text variant="num" color="textSecondary">
            {sets.length} {sets.length === 1 ? 'set' : 'sets'} ·{' '}
            {sets.map((s) => s.reps).join(', ')} reps
          </Text>
          {top ? (
            <Text variant="num" color="textSecondary" style={{ marginTop: space.xs }}>
              Top set {formatWeight(top.weight_kg, unit)} × {top.reps}
            </Text>
          ) : null}
          {avgRest != null ? (
            <Text variant="num" color="textSecondary" style={{ marginTop: space.xs }}>
              Average rest {formatDuration(avgRest)}
            </Text>
          ) : null}
        </View>
      </View>

      {/*
        On the last exercise this screen is the final fork, so both ways out
        are offered: add something else, or finish. Anywhere else it is just a
        confirmation glance that auto-advances.
      */}
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'center',
          gap: space.s,
          marginBottom: space.m,
        }}
      >
        <ControlChip label={`Back to ${name}`} icon="chevron-left" onPress={onBack} />
        <ControlChip label="Add exercise" icon="plus" onPress={onAddExercise} tone="accent" />
      </View>

      <Button
        label={isLast ? 'Finish workout' : 'Next exercise'}
        onPress={onNext}
        height={WORKOUT_ACTION_HEIGHT}
      />
      <View style={{ height: space.l }} />
    </SafeAreaView>
  );
}

/** "60 × 8 · 8 · 7", or "60 × 8 · 65 × 6" when the weight changed. */
function setsLine(sets: { weight_kg: number; reps: number }[], unit: Unit): string {
  if (!sets.length) return '';
  const first = sets[0]!.weight_kg;
  if (sets.every((s) => s.weight_kg === first)) {
    return `${formatWeight(first, unit, false)} × ${sets.map((s) => s.reps).join(' · ')}`;
  }
  return sets.map((s) => `${formatWeight(s.weight_kg, unit, false)} × ${s.reps}`).join(' · ');
}

/** A done or upcoming exercise in the workout list. Tap to work on it. */
function ExerciseRow({
  position,
  name,
  detail,
  done,
  onPress,
}: {
  position: number;
  name: string;
  detail: string;
  done: boolean;
  onPress: () => void;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${done ? 'done' : 'to do'}. ${detail}`}
      accessibilityHint="Opens this exercise"
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        columnGap: space.m,
        minHeight: 56,
        paddingVertical: space.s,
        borderBottomWidth: 1,
        borderColor: c.hairline,
        backgroundColor: pressed ? c.bgSunken : 'transparent',
      })}
    >
      <View style={{ width: 20, alignItems: 'center' }}>
        {done ? (
          <Icon name="check" size={16} color="positive" />
        ) : (
          <Text variant="num" color="textTertiary">
            {position}
          </Text>
        )}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="body" color={done ? 'textSecondary' : 'textPrimary'} numberOfLines={1}>
          {name}
        </Text>
        <Text variant="num" color="textTertiary" numberOfLines={1}>
          {detail}
        </Text>
      </View>
    </Pressable>
  );
}

const REASON_LABEL: Record<SkipReason, string> = {
  time: 'time',
  fatigue: 'fatigue',
  equipment: 'equipment',
  discomfort: 'discomfort',
  not_reached: 'not reached',
};

function skippedLabel(reason: SkipReason | null): string {
  return reason ? `Skipped · ${REASON_LABEL[reason]}` : 'Skipped';
}

/** "Skipped Push-ups. Why?" with four optional reasons and a way back. */
function SkipReasons({
  title,
  reason,
  onReason,
  undoLabel,
  onUndo,
}: {
  title: string;
  reason: SkipReason | null;
  onReason: (r: SkipReason | null) => void;
  undoLabel: string;
  onUndo: () => void;
}) {
  return (
    <View style={{ marginTop: space.m }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', columnGap: space.m }}>
        <Text variant="caption" color="textSecondary" style={{ flex: 1 }}>
          {title}
        </Text>
        <TextAction label={undoLabel} onPress={onUndo} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: space.s, marginTop: space.s }}>
        {SKIP_REASONS.map((r) => (
          <Chip key={r.id} label={r.label} active={reason === r.id} onPress={() => onReason(reason === r.id ? null : r.id)} />
        ))}
      </View>
    </View>
  );
}

/** A control set as words: Skip set, Drop set, Next exercise. */
function TextAction({ label, onPress, strong }: { label: string; onPress: () => void; strong?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4, left: 8, right: 8 }}
      style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
    >
      <Text
        variant="bodyStrong"
        color={strong ? 'textPrimary' : 'textSecondary'}
        style={strong ? { textDecorationLine: 'underline' } : undefined}
      >
        {label}
      </Text>
    </Pressable>
  );
}

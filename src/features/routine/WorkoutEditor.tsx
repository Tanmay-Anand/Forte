import React, { useState } from 'react';
import { Alert, Pressable, TextInput, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { Text, useTextStyle } from '@/ui/Text';
import { Button } from '@/ui/Button';
import { IconButton, SectionLabel, Spacer } from '@/ui/primitives';
import { UndoStrip, useUndo } from '@/ui/UndoStrip';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';
import { useQuery } from '@/lib/db-hooks';
import { plural } from '@/lib/format';
import { dayName } from '@/lib/time';
import {
  addExerciseToWorkout,
  getWorkout,
  getWorkoutExercises,
  moveWorkoutExercise,
  removeWorkoutExercise,
  renameWorkout,
  replaceWorkoutExercise,
  setPlannedSets,
  type RoutineExerciseRow,
} from '@/db/queries/routine';
import { ExercisePicker } from './ExercisePicker';
import { MAX_PLANNED_SETS, MIN_PLANNED_SETS } from './presets';

/**
 * Edits one workout preset: its name, its exercises in order, and how many
 * sets each one plans. Used by a day (the preset that day does) and by the
 * preset itself from Plan. A preset can be on several days; this says which,
 * because a change here changes all of them.
 *
 * Still deliberately shallow (DESIGN.md 5.3): planned sets are the only
 * number. Weight, reps and rest are decided in the gym.
 */
export function WorkoutEditor({ workoutId }: { workoutId: string }) {
  const { c } = useTheme();
  // Same variant as the title it replaces, so renaming doesn't resize it. No
  // lineHeight: single-line Android inputs clip with one.
  const { lineHeight: _nameLineHeight, ...nameType } = useTextStyle('displayM');
  const undo = useUndo();
  const [picking, setPicking] = useState(false);
  const [replacingId, setReplacingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState('');

  const workout = useQuery(() => getWorkout(workoutId), [workoutId]);
  const exercises = useQuery(() => getWorkoutExercises(workoutId), [workoutId]);
  if (!workout) return null;

  const commitName = () => {
    if (!renameWorkout(workoutId, draftName)) {
      Alert.alert('Name already used', `There is already a workout called ${draftName.trim()}. Choose another name.`);
      return;
    }
    setEditingName(false);
  };

  const remove = (item: RoutineExerciseRow) => {
    removeWorkoutExercise(item.id);
    undo.offer(`${item.name} removed`, () => addExerciseToWorkout(workoutId, item.exercise_id));
  };

  const totalSets = exercises.reduce((a, x) => a + x.planned_sets, 0);

  return (
    <View>
      {editingName ? (
        <TextInput
          value={draftName}
          onChangeText={setDraftName}
          onBlur={commitName}
          onSubmitEditing={commitName}
          autoFocus
          placeholder="Pull"
          placeholderTextColor={c.textTertiary}
          style={{
            ...nameType,
            marginTop: space.xs,
            color: c.textPrimary,
            borderBottomWidth: 1,
            borderColor: c.textSecondary,
            paddingVertical: space.xs,
          }}
        />
      ) : (
        <Pressable
          onPress={() => {
            setDraftName(workout.name);
            setEditingName(true);
          }}
          accessibilityRole="button"
          accessibilityLabel={`Rename ${workout.name}`}
          style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.xs }}
        >
          <Text variant="displayM" style={{ flex: 1 }}>
            {workout.name}
          </Text>
          <Feather name="edit-2" size={16} color={c.textTertiary} />
        </Pressable>
      )}
      <Text variant="caption" color="textTertiary" style={{ marginTop: space.xs }}>
        {workout.days.length
          ? `On ${workout.days.map((d) => dayName(d).slice(0, 3)).join(', ')}. Changes here apply to ${workout.days.length === 1 ? 'that day' : 'each of them'}.`
          : 'Not on any day. Start it from Today, or choose it for a day.'}
      </Text>

      <Spacer h={space.xl} />
      <SectionLabel right={exercises.length ? `${plural(totalSets, 'set')} planned` : undefined}>Exercises</SectionLabel>

      {exercises.length === 0 ? (
        <Text variant="body" color="textSecondary" style={{ paddingVertical: space.l }}>
          No exercises yet. Add the ones this workout does.
        </Text>
      ) : (
        <View style={{ borderWidth: 1, borderColor: c.hairline, borderRadius: radius.card, overflow: 'hidden' }}>
          {exercises.map((item, index) => (
            <ExerciseRow
              key={item.id}
              item={item}
              first={index === 0}
              last={index === exercises.length - 1}
              onUp={() => moveWorkoutExercise(workoutId, item.id, -1)}
              onDown={() => moveWorkoutExercise(workoutId, item.id, 1)}
              onRemove={() => remove(item)}
              onReplace={() => setReplacingId(item.id)}
              onSets={(n) => setPlannedSets(item.id, n)}
            />
          ))}
        </View>
      )}

      <UndoStrip pending={undo.pending} onDismiss={undo.dismiss} />

      <Spacer h={space.l} />
      <Button label="+ Add Exercise" variant="secondary" onPress={() => setPicking(true)} />

      <ExercisePicker
        visible={picking}
        onClose={() => setPicking(false)}
        onAdd={(exerciseId) => addExerciseToWorkout(workoutId, exerciseId)}
      />
      {/*
        Replacing here changes the preset, so every day that uses it. To swap
        for one session only, use "Replace exercise" during the workout.
      */}
      <ExercisePicker
        visible={replacingId !== null}
        title="Replace exercise"
        onClose={() => setReplacingId(null)}
        onAdd={(exerciseId) => {
          if (replacingId) replaceWorkoutExercise(replacingId, exerciseId);
          setReplacingId(null);
        }}
      />
    </View>
  );
}

function ExerciseRow({
  item,
  first,
  last,
  onUp,
  onDown,
  onRemove,
  onReplace,
  onSets,
}: {
  item: RoutineExerciseRow;
  first: boolean;
  last: boolean;
  onUp: () => void;
  onDown: () => void;
  onRemove: () => void;
  onReplace: () => void;
  onSets: (n: number) => void;
}) {
  const { c } = useTheme();
  const n = item.planned_sets;
  return (
    <View
      style={{
        paddingLeft: space.m,
        paddingTop: space.s,
        borderTopWidth: first ? 0 : 1,
        borderColor: c.hairline,
        backgroundColor: c.bgRaised,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Pressable
          onPress={onReplace}
          accessibilityRole="button"
          accessibilityLabel={`Replace ${item.name}`}
          style={{ flex: 1, paddingVertical: space.xs }}
        >
          <Text variant="body" numberOfLines={1}>
            {item.name}
          </Text>
          <Text variant="caption" color="textTertiary" style={{ marginTop: 2 }}>
            {item.equipment} · {item.muscle_group} · tap to replace
          </Text>
        </Pressable>
        <IconButton label={`Remove ${item.name}`} onPress={onRemove}>
          <Feather name="x" size={18} color={c.textTertiary} />
        </IconButton>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <IconButton
          label={`One fewer set of ${item.name}`}
          onPress={() => onSets(n - 1)}
          style={{ opacity: n <= MIN_PLANNED_SETS ? 0.25 : 1, marginLeft: -space.s }}
        >
          <Feather name="minus" size={16} color={c.textSecondary} />
        </IconButton>
        <Text
          variant="num"
          color="textPrimary"
          accessibilityLabel={`${plural(n, 'set')} planned`}
          style={{ minWidth: 56, textAlign: 'center' }}
        >
          {plural(n, 'set')}
        </Text>
        <IconButton
          label={`One more set of ${item.name}`}
          onPress={() => onSets(n + 1)}
          style={{ opacity: n >= MAX_PLANNED_SETS ? 0.25 : 1 }}
        >
          <Feather name="plus" size={16} color={c.textSecondary} />
        </IconButton>
        <View style={{ flex: 1 }} />
        <IconButton label={`Move ${item.name} up`} onPress={onUp} style={{ opacity: first ? 0.25 : 1 }}>
          <Feather name="chevron-up" size={18} color={c.textSecondary} />
        </IconButton>
        <IconButton label={`Move ${item.name} down`} onPress={onDown} style={{ opacity: last ? 0.25 : 1 }}>
          <Feather name="chevron-down" size={18} color={c.textSecondary} />
        </IconButton>
      </View>
    </View>
  );
}

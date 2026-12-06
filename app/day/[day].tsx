import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Text } from '@/ui/Text';
import { Icon } from '@/ui/Icon';
import { Button } from '@/ui/Button';
import { Divider, Screen, SectionLabel, Spacer } from '@/ui/primitives';
import { ActionSheet, type SheetAction } from '@/ui/ActionSheet';
import { space } from '@/ui/tokens';
import { useQuery } from '@/lib/db-hooks';
import {
  assignWorkout,
  createWorkout,
  duplicateWorkout,
  getDay,
  listWorkouts,
  setRestDay,
} from '@/db/queries/routine';
import { WorkoutEditor } from '@/features/routine/WorkoutEditor';
import { WorkoutList, describe } from '@/features/routine/WorkoutList';
import { dayName } from '@/lib/time';

/**
 * One day of the week — DESIGN.md 5.3. A day does one workout preset (Pull,
 * Push…) or rests. The preset is edited right here; it may be on other days
 * too, and the editor says so. "Just this day" makes a copy first.
 */
export default function DayScreen() {
  const { day } = useLocalSearchParams<{ day: string }>();
  const dow = Number(day);
  const router = useRouter();
  const [choosing, setChoosing] = useState(false);

  const summary = useQuery(() => getDay(dow), [dow]);
  const workouts = useQuery(() => listWorkouts(), []);

  if (!Number.isFinite(dow) || dow < 1 || dow > 7) {
    return (
      <Screen>
        <Text variant="titleM">Unknown day</Text>
      </Screen>
    );
  }

  const workoutId = summary && !summary.is_rest ? summary.workout_id : null;
  const current = workouts.find((w) => w.id === workoutId) ?? null;
  const others = workouts.filter((w) => w.id !== workoutId);

  const newWorkout = () => createWorkout('New workout', dow);

  const choices: SheetAction[] = [
    ...others.map((w) => ({
      label: `Do ${w.name}`,
      hint: describe(w),
      onPress: () => assignWorkout(dow, w.id),
    })),
    { label: 'New workout', hint: `An empty workout for ${dayName(dow)}`, onPress: newWorkout },
    ...(current && current.days.length > 1
      ? [
          {
            label: `Change ${dayName(dow)} only`,
            hint: `Makes a copy of ${current.name} for this day, so the other days keep theirs`,
            onPress: () => {
              const copy = duplicateWorkout(current.id);
              if (copy) assignWorkout(dow, copy);
            },
          },
        ]
      : []),
  ];

  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: space.s }}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Back to Plan"
          hitSlop={12}
          style={{ flexDirection: 'row', alignItems: 'center' }}
        >
          <Icon name="chevron-left" size={18} />
          <Text variant="body" color="textSecondary" style={{ marginLeft: space.xs }}>
            Plan
          </Text>
        </Pressable>
        <Pressable onPress={() => router.back()} accessibilityRole="button" hitSlop={12}>
          <Text variant="bodyStrong" color="textPrimary">
            Done
          </Text>
        </Pressable>
      </View>

      <Spacer h={space.m} />
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text variant="label" color="textSecondary" style={{ flex: 1 }}>
          {dayName(dow)}
          {summary?.is_rest ? ' · Rest day' : ''}
        </Text>
        {current ? (
          <Pressable onPress={() => setChoosing(true)} accessibilityRole="button" hitSlop={12}>
            <Text variant="label" color="textPrimary" style={{ textDecorationLine: 'underline' }}>
              Change workout
            </Text>
          </Pressable>
        ) : null}
      </View>

      {current ? (
        <WorkoutEditor workoutId={current.id} />
      ) : (
        <>
          <Text variant="displayM" color="textTertiary" style={{ marginTop: space.xs }}>
            {summary?.is_rest ? 'Rest' : 'Not planned'}
          </Text>
          <Spacer h={space.xl} />
          <SectionLabel>{workouts.length ? 'Choose a workout' : 'No workouts yet'}</SectionLabel>
          <WorkoutList workouts={workouts} onPick={(w) => assignWorkout(dow, w.id)} />
          <Spacer h={space.l} />
          <Button label="+ New Workout" variant="secondary" onPress={newWorkout} />
        </>
      )}

      {!summary?.is_rest ? (
        <>
          <Spacer h={space.xl} />
          <Divider />
          <Spacer h={space.l} />
          <Pressable
            onPress={() => {
              // The preset is kept, so nothing is lost: choose it again any time.
              setRestDay(dow, true);
              router.back();
            }}
            accessibilityRole="button"
          >
            <Text variant="body" color="negative">
              Make this a rest day
            </Text>
          </Pressable>
        </>
      ) : null}

      <ActionSheet visible={choosing} title={`${dayName(dow)} does…`} actions={choices} onClose={() => setChoosing(false)} />
    </Screen>
  );
}

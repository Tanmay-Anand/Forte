import React from 'react';
import { Alert, Pressable, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Text } from '@/ui/Text';
import { Icon } from '@/ui/Icon';
import { Divider, Screen, Spacer } from '@/ui/primitives';
import { space } from '@/ui/tokens';
import { useQuery } from '@/lib/db-hooks';
import { dayName } from '@/lib/time';
import { deleteWorkout, duplicateWorkout, getWorkout } from '@/db/queries/routine';
import { WorkoutEditor } from '@/features/routine/WorkoutEditor';

/** One workout preset, opened from Plan → Workouts. */
export default function WorkoutScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const workout = useQuery(() => (id ? getWorkout(id) : null), [id]);

  if (!workout) {
    return (
      <Screen>
        <Text variant="titleM">Workout not found</Text>
      </Screen>
    );
  }

  const remove = () => {
    if (workout.days.length) {
      Alert.alert(
        'Still on the plan',
        `${workout.name} is on ${workout.days.map(dayName).join(', ')}. Choose another workout for ${workout.days.length === 1 ? 'that day' : 'those days'} first.`,
      );
      return;
    }
    Alert.alert(`Delete ${workout.name}?`, 'Past sessions of it are kept. Only the plan goes.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          if (deleteWorkout(workout.id).ok) router.back();
        },
      },
    ]);
  };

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
      <Text variant="label" color="textSecondary">
        Workout
      </Text>
      <WorkoutEditor workoutId={workout.id} />

      <Spacer h={space.xl} />
      <Divider />
      <Spacer h={space.l} />
      <Pressable
        onPress={() => {
          const copy = duplicateWorkout(workout.id);
          if (copy) router.replace(`/workouts/${copy}`);
        }}
        accessibilityRole="button"
      >
        <Text variant="body">Duplicate</Text>
      </Pressable>
      <Spacer h={space.l} />
      {/* Past sessions keep their name and numbers: deleting a preset only removes the plan. */}
      <Pressable onPress={remove} accessibilityRole="button">
        <Text variant="body" color="negative">
          Delete workout
        </Text>
      </Pressable>
    </Screen>
  );
}

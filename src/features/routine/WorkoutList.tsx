import React from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '@/ui/Text';
import { Icon } from '@/ui/Icon';
import { useTheme } from '@/ui/theme';
import { space } from '@/ui/tokens';
import { plural } from '@/lib/format';
import type { WorkoutSummary } from '@/db/queries/routine';

/** "5 exercises · 16 sets" */
export function describe(w: WorkoutSummary): string {
  const parts = [plural(w.exercise_count, 'exercise'), `${plural(w.planned_sets, 'set')}`];
  return parts.join(' · ');
}

/** Presets as ruled rows; tapping one picks it. */
export function WorkoutList({ workouts, onPick }: { workouts: WorkoutSummary[]; onPick: (w: WorkoutSummary) => void }) {
  const { c } = useTheme();
  if (!workouts.length) {
    return (
      <Text variant="body" color="textSecondary" style={{ paddingVertical: space.m }}>
        Make one: a name and the exercises it does. Any day can use it.
      </Text>
    );
  }
  return (
    <View style={{ borderTopWidth: 1, borderColor: c.hairline }}>
      {workouts.map((w) => (
        <Pressable
          key={w.id}
          onPress={() => onPick(w)}
          accessibilityRole="button"
          accessibilityLabel={`${w.name}, ${describe(w)}`}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            minHeight: 56,
            paddingVertical: space.s,
            borderBottomWidth: 1,
            borderColor: c.hairline,
            backgroundColor: pressed ? c.bgSunken : 'transparent',
          })}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text variant="bodyStrong" numberOfLines={1}>
              {w.name}
            </Text>
            <Text variant="caption" color="textTertiary">
              {describe(w)}
            </Text>
          </View>
          <Icon name="chevron-right" size={18} color="textTertiary" />
        </Pressable>
      ))}
    </View>
  );
}

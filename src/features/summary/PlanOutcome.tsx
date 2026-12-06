import React from 'react';
import { View } from 'react-native';
import { Text } from '@/ui/Text';
import { SectionLabel } from '@/ui/primitives';
import { space } from '@/ui/tokens';
import type { SessionEntry } from '@/features/analysis';

const REASON: Record<string, string> = {
  time: 'time',
  fatigue: 'fatigue',
  equipment: 'equipment',
  discomfort: 'discomfort',
  not_reached: 'not reached',
};

/**
 * Planned vs done: "4 done · 1 partial · 2 skipped · 1 extra", then the names.
 * Shown only for sessions that kept their plan, and only when something
 * differed from it: a session that did exactly its plan needs no block.
 */
export function PlanOutcome({ session }: { session: SessionEntry }) {
  if (!session.planRecorded) return null;
  const skipped = session.skipped ?? [];
  const partial = session.exercises.filter((e) => e.partial);
  const extra = session.exercises.filter((e) => e.extra);
  if (!skipped.length && !partial.length && !extra.length) return null;
  const done = session.exercises.filter((e) => !e.partial && !e.extra).length;

  const counts = [
    done ? `${done} done` : null,
    partial.length ? `${partial.length} partial` : null,
    skipped.length ? `${skipped.length} skipped` : null,
    extra.length ? `${extra.length} extra` : null,
  ].filter(Boolean);

  return (
    <View style={{ marginTop: space.l }}>
      <SectionLabel right={counts.join(' · ')}>Against the plan</SectionLabel>
      {skipped.length ? (
        <Line
          label="Skipped"
          text={skipped.map((x) => (x.reason && REASON[x.reason] ? `${x.name} (${REASON[x.reason]})` : x.name)).join(', ')}
        />
      ) : null}
      {partial.length ? (
        <Line label="Partial" text={partial.map((e) => `${e.name} (${e.sets.length} of ${e.plannedSets} sets)`).join(', ')} />
      ) : null}
      {extra.length ? <Line label="Extra" text={extra.map((e) => e.name).join(', ')} /> : null}
    </View>
  );
}

function Line({ label, text }: { label: string; text: string }) {
  return (
    <Text variant="body" style={{ marginTop: space.xs }}>
      <Text variant="bodyStrong">{label}: </Text>
      <Text variant="body" color="textSecondary">
        {text}
      </Text>
    </Text>
  );
}

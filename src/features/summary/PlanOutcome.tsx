import React from 'react';
import { View } from 'react-native';
import { Text } from '@/ui/Text';
import { SectionLabel } from '@/ui/primitives';
import { space } from '@/ui/tokens';
import { planOutcome, type SessionEntry } from '@/features/analysis';

/**
 * Planned vs done: "4 done · 1 partial · 2 skipped · 1 extra", then the names.
 * Shown only for sessions that kept their plan, and only when something
 * differed from it: a session that did exactly its plan needs no block.
 */
export function PlanOutcome({ session }: { session: SessionEntry }) {
  const outcome = planOutcome(session);
  if (!outcome) return null;

  return (
    <View style={{ marginTop: space.l }}>
      <SectionLabel right={outcome.counts}>Against the plan</SectionLabel>
      {outcome.lines.map((l) => (
        <Line key={l.label} label={l.label} text={l.text} />
      ))}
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

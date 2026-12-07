import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { COACH_COPY, type CoachStep } from '../lib/coachMarks';
import { borderRadius, colors, shadows, spacing, typography } from '../theme';

export function ChartCoachMarks({
  step,
  onSkip,
}: {
  step: CoachStep | null;
  onSkip: () => void;
}) {
  if (!step) return null;
  const copy = COACH_COPY[step];
  const index = ['levels', 'atlas', 'timeframe', 'ticker'].indexOf(step) + 1;

  return (
    <View pointerEvents="box-none" style={styles.overlay}>
      <View style={styles.card}>
        <Text style={styles.kicker}>Tip {index} of 4</Text>
        <Text style={styles.title}>{copy.title}</Text>
        <Text style={styles.body}>{copy.body}</Text>
        <TouchableOpacity onPress={onSkip} accessibilityRole="button" hitSlop={8}>
          <Text style={styles.skip}>Skip tips</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    bottom: spacing.lg,
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    borderColor: colors.primary[200],
    padding: spacing.lg,
    ...shadows.md,
  },
  kicker: {
    ...typography.labelSm,
    color: colors.primary[600],
    marginBottom: spacing.xs,
  },
  title: {
    ...typography.labelLg,
    color: colors.neutral[900],
    marginBottom: spacing.xs,
  },
  body: {
    ...typography.bodySm,
    color: colors.neutral[600],
    marginBottom: spacing.md,
  },
  skip: {
    ...typography.labelSm,
    color: colors.primary[700],
  },
});

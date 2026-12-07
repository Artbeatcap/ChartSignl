import { Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { COACH_COPY, COACH_STEPS, type CoachStep } from '../lib/coachMarks';
import { borderRadius, colors, shadows, spacing, typography } from '../theme';

export function ChartCoachMarks({
  step,
  onNext,
  onSkip,
}: {
  step: CoachStep | null;
  onNext: () => void;
  onSkip: () => void;
}) {
  if (!step) return null;
  const copy = COACH_COPY[step];
  const index = COACH_STEPS.indexOf(step) + 1;
  const isLast = index === COACH_STEPS.length;

  return (
    <View pointerEvents="box-none" style={styles.overlay}>
      <Pressable
        onPress={onNext}
        accessibilityRole="button"
        accessibilityHint="Shows the next tip"
        style={styles.card}
      >
        <Text style={styles.kicker}>Tip {index} of {COACH_STEPS.length}</Text>
        <Text style={styles.title}>{copy.title}</Text>
        <Text style={styles.body}>{copy.body}</Text>
        <View style={styles.actions}>
          <TouchableOpacity
            onPress={(event) => {
              event.stopPropagation();
              onSkip();
            }}
            accessibilityRole="button"
            hitSlop={8}
          >
            <Text style={styles.skip}>Skip tips</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={(event) => {
              event.stopPropagation();
              onNext();
            }}
            accessibilityRole="button"
            style={styles.next}
          >
            <Text style={styles.nextText}>{isLast ? 'Done' : 'Next'}</Text>
          </TouchableOpacity>
        </View>
      </Pressable>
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
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  skip: {
    ...typography.labelSm,
    color: colors.primary[700],
  },
  next: {
    backgroundColor: colors.primary[500],
    borderRadius: 999,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  nextText: {
    ...typography.labelSm,
    color: colors.white,
  },
});

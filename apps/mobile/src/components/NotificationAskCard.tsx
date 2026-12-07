import { useRef } from 'react';
import {
  Animated,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button } from './Button';
import { cardPrimaryLabel, swipeCountsAsNotNow } from '../lib/pushPermission';
import { borderRadius, colors, spacing, typography } from '../theme';

export function NotificationAskCard({
  visible,
  canAskAgain,
  onAccept,
  onDecline,
}: {
  visible: boolean;
  canAskAgain: boolean;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const translateY = useRef(new Animated.Value(0)).current;
  const declineRef = useRef(onDecline);
  declineRef.current = onDecline;

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gesture) =>
        gesture.dy > 8 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
      onPanResponderMove: (_, gesture) => {
        if (gesture.dy > 0) translateY.setValue(gesture.dy);
      },
      onPanResponderRelease: (_, gesture) => {
        if (swipeCountsAsNotNow(gesture.dy)) {
          declineRef.current();
          return;
        }
        Animated.spring(translateY, { toValue: 0, useNativeDriver: true }).start();
      },
    })
  ).current;

  if (Platform.OS === 'web' || !visible) return null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onDecline} statusBarTranslucent>
      <View style={styles.root}>
        <Pressable style={styles.backdrop} onPress={onDecline} accessibilityLabel="Not now" />
        <Animated.View
          style={[styles.sheet, { transform: [{ translateY }] }]}
          {...panResponder.panHandlers}
        >
          <View style={styles.grabber} />
          <View style={styles.iconWrap}>
            <Ionicons name="notifications" size={22} color={colors.primary[600]} />
          </View>
          <Text style={styles.title}>Get alerted at your levels</Text>
          <Text style={styles.body}>
            We will notify you when price reaches a level you set, and send the morning brief before the open.
          </Text>
          <Button
            title={cardPrimaryLabel(canAskAgain)}
            onPress={onAccept}
            size="lg"
            fullWidth
          />
          <Pressable onPress={onDecline} accessibilityRole="button" style={styles.notNow}>
            <Text style={styles.notNowText}>Not now</Text>
          </Pressable>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xl,
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.neutral[200],
    marginBottom: spacing.md,
  },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.primary[50],
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  title: {
    ...typography.labelLg,
    color: colors.neutral[900],
    marginBottom: spacing.sm,
  },
  body: {
    ...typography.bodyMd,
    color: colors.neutral[600],
    marginBottom: spacing.lg,
  },
  notNow: {
    alignItems: 'center',
    paddingVertical: spacing.md,
  },
  notNowText: {
    ...typography.bodyMd,
    color: colors.neutral[500],
  },
});

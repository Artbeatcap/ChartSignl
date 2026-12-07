import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { colors } from '../theme';

/** Soft teal ring. Same 750ms pulse as the alert-bell hint, and it loops while active. */
export function CoachTargetOutline({
  active,
  children,
  radius = 12,
}: {
  active: boolean;
  children: ReactNode;
  radius?: number;
}) {
  const opacity = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    if (!active) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 750, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.35, duration: 750, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [active, opacity]);

  return (
    <View>
      {children}
      {active ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.ring, { borderRadius: radius, opacity }]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  ring: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: 2,
    borderColor: colors.primary[500],
  },
});

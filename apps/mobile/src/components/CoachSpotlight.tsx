import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, StyleSheet, useWindowDimensions, View } from 'react-native';
import { colors } from '../theme';
import {
  formatCoachRect,
  logCoach,
  placeCard,
  visibleHoleBars,
  type EdgeInsets,
  type Rect,
} from '../lib/coachSpotlight';

const DIM = 'rgba(15, 23, 42, 0.6)';

/**
 * Darkens everything except a rounded window on the target.
 * The window itself has no view over it, so taps reach the control underneath.
 * Taps on the dark area are swallowed.
 */
export function CoachSpotlight({
  rect,
  visible,
  targetRect,
  insets,
  fallbackHost = null,
  padding = 8,
  radius = 12,
  children,
}: {
  /** Hole in window coordinates. Null draws the card with no dark overlay. */
  rect: Rect | null;
  visible: boolean;
  /** Target used to place the card. May be set even when the dim is hidden. */
  targetRect: Rect | null;
  insets: EdgeInsets;
  /** Screen root, used when this overlay cannot measure itself. */
  fallbackHost?: Rect | null;
  padding?: number;
  radius?: number;
  children: ReactNode;
}) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const hostRef = useRef<View>(null);
  const [host, setHost] = useState<Rect | null>(null);
  const [drawn, setDrawn] = useState<Rect | null>(null);
  const [cardHeight, setCardHeight] = useState(180);
  const [mounted, setMounted] = useState(visible);
  const opacity = useRef(new Animated.Value(0)).current;
  const drawnRef = useRef<Rect | null>(null);
  const moved = useRef(false);
  const hostPath = useRef<'overlay' | 'screen' | 'window' | null>(null);

  const rememberHost = (next: Rect | null, path: 'overlay' | 'screen' | 'window') => {
    logCoach(`[coach] host ${formatCoachRect(next)} path ${path}`);
    if (!next) return;
    hostPath.current = path;
    setHost((prev) =>
      prev && prev.x === next.x && prev.y === next.y && prev.width === next.width && prev.height === next.height
        ? prev
        : next,
    );
  };

  const readHost = () => {
    const node = hostRef.current;
    if (!node || typeof node.measureInWindow !== 'function') {
      rememberHost(null, 'overlay');
      return;
    }
    node.measureInWindow((x, y, width, height) => {
      if (width <= 0 || height <= 0) {
        rememberHost(null, 'overlay');
        return;
      }
      rememberHost({ x, y, width, height }, 'overlay');
    });
  };

  useLayoutEffect(() => {
    if (!mounted) return undefined;
    let cancelled = false;
    let measured = false;
    const node = hostRef.current;
    if (node && typeof node.measureInWindow === 'function') {
      node.measureInWindow((x, y, width, height) => {
        if (cancelled) return;
        if (width <= 0 || height <= 0) {
          rememberHost(null, 'overlay');
          return;
        }
        measured = true;
        rememberHost({ x, y, width, height }, 'overlay');
      });
    } else {
      rememberHost(null, 'overlay');
    }
    const timer = setTimeout(() => {
      if (cancelled || measured || hostPath.current === 'overlay') return;
      if (fallbackHost && fallbackHost.width > 0 && fallbackHost.height > 0) {
        rememberHost(fallbackHost, 'screen');
        return;
      }
      rememberHost({ x: 0, y: 0, width: windowWidth, height: windowHeight }, 'window');
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [fallbackHost, mounted, visible, windowHeight, windowWidth]);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      moved.current = false;
      Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: false }).start();
      return;
    }
    const fade = Animated.timing(opacity, { toValue: 0, duration: 200, useNativeDriver: false });
    fade.start(({ finished }) => {
      if (finished) {
        setMounted(false);
        setDrawn(null);
        drawnRef.current = null;
      }
    });
    return () => fade.stop();
  }, [opacity, visible]);

  useEffect(() => {
    if (!visible || !rect || !host) return;
    const local: Rect = {
      x: rect.x - host.x,
      y: rect.y - host.y,
      width: rect.width,
      height: rect.height,
    };
    const from = drawnRef.current;
    if (!from || !moved.current) {
      drawnRef.current = local;
      setDrawn(local);
      moved.current = true;
      return;
    }
    const anim = new Animated.Value(0);
    const id = anim.addListener(({ value }) => {
      const next = {
        x: from.x + (local.x - from.x) * value,
        y: from.y + (local.y - from.y) * value,
        width: from.width + (local.width - from.width) * value,
        height: from.height + (local.height - from.height) * value,
      };
      drawnRef.current = next;
      setDrawn(next);
    });
    const timing = Animated.timing(anim, { toValue: 1, duration: 250, useNativeDriver: false });
    timing.start(() => anim.removeListener(id));
    return () => {
      timing.stop();
      anim.removeListener(id);
    };
  }, [host, rect, visible]);

  if (!mounted) return null;

  const placement = placeCard(
    targetRect,
    { width: windowWidth, height: windowHeight },
    cardHeight,
    insets,
  );
  const localCard = host
    ? toLocalCard(placement, host, windowHeight, windowWidth)
    : { bottom: 12 as number | undefined, top: undefined as number | undefined, left: 12, right: 12 as number | undefined, width: undefined as number | undefined };
  const bars = drawn && host ? visibleHoleBars(drawn, padding, { width: host.width, height: host.height }) : [];
  const maxHeight = cardLimit(localCard, targetRect, host, padding);

  return (
    <Animated.View
      collapsable={false}
      pointerEvents={visible ? 'box-none' : 'none'}
      style={[styles.fill, { opacity }]}
    >
      <View
        ref={hostRef}
        collapsable={false}
        pointerEvents="box-none"
        style={styles.fill}
        onLayout={readHost}
      >
        {drawn
          ? bars.map((bar, index) =>
              bar.width > 0 && bar.height > 0 ? (
                <View
                  key={index}
                  onStartShouldSetResponder={() => true}
                  onMoveShouldSetResponder={() => true}
                  style={{
                    position: 'absolute',
                    left: bar.x,
                    top: bar.y,
                    width: bar.width,
                    height: bar.height,
                    backgroundColor: DIM,
                  }}
                />
              ) : null,
            )
          : null}
        {drawn ? (
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: drawn.x - padding,
              top: drawn.y - padding,
              width: drawn.width + padding * 2,
              height: drawn.height + padding * 2,
              borderWidth: 2,
              borderColor: colors.primary[500],
              borderRadius: radius,
            }}
          />
        ) : null}
        <View
          pointerEvents="box-none"
          style={[
            styles.card,
            localCard,
            { maxWidth: placement.maxWidth, maxHeight, overflow: maxHeight < cardHeight ? 'hidden' : 'visible' },
          ]}
        >
          <View
            pointerEvents="box-none"
            onLayout={(event) => {
              const next = Math.ceil(event.nativeEvent.layout.height);
              if (next > 0 && next !== cardHeight) setCardHeight(next);
            }}
          >
            {children}
          </View>
        </View>
      </View>
    </Animated.View>
  );
}

/** Keep the card on its side of the hole, even when the copy is taller than the gap. */
function cardLimit(
  local: { top?: number; bottom?: number },
  target: Rect | null,
  host: Rect | null,
  padding: number,
): number {
  if (!target || !host) return 10000;
  const holeTop = target.y - host.y - padding;
  const holeBottom = target.y - host.y + target.height + padding;
  if (local.top != null) return Math.max(0, holeTop - local.top);
  const bottom = local.bottom ?? 0;
  return Math.max(0, host.height - bottom - holeBottom);
}

function toLocalCard(
  placement: ReturnType<typeof placeCard>,
  host: Rect,
  windowHeight: number,
  windowWidth: number,
): { top?: number; bottom?: number; left: number; right?: number; width?: number } {
  const fit = Math.min(placement.maxWidth, Math.max(0, host.width - 24));
  const left = Math.max(12, (host.width - fit) / 2);
  if (placement.side === 'top') {
    return { top: Math.max(12, (placement.top ?? 0) - host.y), left, width: fit };
  }
  const gapFromWindow = (placement.bottom ?? 0) - (windowHeight - (host.y + host.height));
  return { bottom: Math.max(12, gapFromWindow), left, width: fit };
}

const styles = StyleSheet.create({
  fill: {
    ...StyleSheet.absoluteFillObject,
  },
  card: {
    position: 'absolute',
  },
});

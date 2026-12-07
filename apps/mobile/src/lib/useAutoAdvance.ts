import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { createAutoAdvance } from './autoAdvance';

export { createAutoAdvance } from './autoAdvance';

export function useAutoAdvance(next: () => void, delayMs = 250): {
  advance: (select: () => void) => void;
  pending: boolean;
} {
  const [pending, setPending] = useState(false);
  const nextRef = useRef(next);
  nextRef.current = next;
  const controller = useRef<ReturnType<typeof createAutoAdvance> | null>(null);
  if (!controller.current) {
    controller.current = createAutoAdvance({
      next: () => {
        setPending(false);
        nextRef.current();
      },
      delayMs,
      schedule: (fn, ms) => {
        const id = setTimeout(fn, ms);
        return { cancel: () => clearTimeout(id) };
      },
    });
  }

  useFocusEffect(
    useCallback(() => {
      controller.current?.reset();
      setPending(false);
      return () => {
        controller.current?.cancel();
      };
    }, [])
  );

  const advance = useCallback((select: () => void) => {
    setPending(true);
    controller.current?.advance(select);
  }, []);

  return { advance, pending };
}

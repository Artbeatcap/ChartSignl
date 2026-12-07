import type { RefObject } from 'react';
import type { View } from 'react-native';
import type { CoachStep } from './coachMarks';
import type { Rect } from './coachSpotlight';

const targets = new Map<CoachStep, RefObject<View | null>>();

export function registerCoachTarget(step: CoachStep, ref: RefObject<View | null>): () => void {
  targets.set(step, ref);
  return () => {
    if (targets.get(step) === ref) targets.delete(step);
  };
}

export function measureCoachTarget(step: CoachStep): Promise<Rect | null> {
  return measureView(targets.get(step)?.current ?? null);
}

export function measureView(node: View | null): Promise<Rect | null> {
  if (!node || typeof node.measureInWindow !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    node.measureInWindow((x, y, width, height) => {
      if (![x, y, width, height].every((value) => Number.isFinite(value)) || width <= 0 || height <= 0) {
        resolve(null);
        return;
      }
      resolve({ x, y, width, height });
    });
  });
}

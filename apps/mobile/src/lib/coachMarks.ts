import { useCallback, useEffect, useState } from 'react';

/**
 * Chart walkthrough. Bubble copy follows the four steps named in the
 * walkthrough prompt. claude/chart-first-run-hints.md is not in this tree.
 */

export const COACH_STEPS = ['levels', 'atlas', 'timeframe', 'ticker'] as const;
export type CoachStep = (typeof COACH_STEPS)[number];
export type TourEnded = 'done' | 'skipped';
export type CoachLevelsStatus = 'idle' | 'loading' | 'ready' | 'failed';

const STEP_KEY: Record<CoachStep, string> = {
  levels: 'chartsignl.coach.v1.levels',
  atlas: 'chartsignl.coach.v1.atlas',
  timeframe: 'chartsignl.coach.v1.timeframe',
  ticker: 'chartsignl.coach.v1.ticker',
};
const ENDED_KEY = 'chartsignl.coach.v1.ended';

export const COACH_COPY: Record<CoachStep, { title: string; body: string }> = {
  levels: {
    title: 'Tap a level',
    body: 'Tap the highlighted line or its price tag to see why that price matters.',
  },
  atlas: {
    title: 'Ask Atlas',
    body: 'Atlas reads these levels and tells you whether they set up a trade. Tap Ask Atlas whenever you want a read.',
  },
  timeframe: {
    title: 'Change the timeframe',
    body: 'Switch the range to match how you trade. The levels recalculate.',
  },
  ticker: {
    title: 'Pick your own ticker',
    body: 'Tap the symbol to search any stock or ETF.',
  },
};

export interface CoachState {
  seen: Record<CoachStep, boolean>;
  ended: TourEnded | null;
  sheetOpen: boolean;
  searchOpen: boolean;
  levelsStatus: CoachLevelsStatus;
  analysisPresent: boolean;
}

export type CoachEvent =
  | { type: 'hydrate'; seen: Partial<Record<CoachStep, boolean>>; ended: TourEnded | null }
  | { type: 'levels'; status: CoachLevelsStatus }
  | { type: 'sheet'; open: boolean }
  | { type: 'search'; open: boolean }
  | { type: 'analysis'; present: boolean }
  | { type: 'action'; step: CoachStep }
  | { type: 'next' }
  | { type: 'skip' };

export interface CoachView {
  state: CoachState;
  bubble: CoachStep | null;
  warn: string | null;
}

export function initialCoachState(): CoachState {
  return {
    seen: { levels: false, atlas: false, timeframe: false, ticker: false },
    ended: null,
    sheetOpen: false,
    searchOpen: false,
    levelsStatus: 'idle',
    analysisPresent: false,
  };
}

function visibleBubble(state: CoachState): CoachStep | null {
  if (state.ended || state.analysisPresent) return null;
  if (state.sheetOpen || state.searchOpen) return null;
  if (state.levelsStatus !== 'ready') return null;
  return COACH_STEPS.find((step) => !state.seen[step]) ?? null;
}

export function nextStep(state: CoachState, event: CoachEvent): CoachView {
  if (event.type === 'next' && !visibleBubble(state)) {
    return { state, bubble: null, warn: null };
  }
  if (state.ended && (event.type === 'action' || event.type === 'skip' || event.type === 'next')) {
    return { state, bubble: null, warn: null };
  }

  const next: CoachState = {
    ...state,
    seen: { ...state.seen },
  };
  let warn: string | null = null;

  switch (event.type) {
    case 'hydrate':
      next.seen = { ...next.seen, ...event.seen };
      next.ended = event.ended;
      break;
    case 'levels':
      next.levelsStatus = event.status;
      if (event.status === 'loading') warn = 'levels loading';
      if (event.status === 'failed') warn = 'levels failed';
      break;
    case 'sheet':
      next.sheetOpen = event.open;
      break;
    case 'search':
      next.searchOpen = event.open;
      break;
    case 'analysis':
      next.analysisPresent = event.present;
      break;
    case 'action':
      next.seen[event.step] = true;
      break;
    case 'next': {
      const current = visibleBubble(state);
      if (current) next.seen[current] = true;
      break;
    }
    case 'skip':
      next.ended = 'skipped';
      break;
    default:
      break;
  }

  if (!next.ended && COACH_STEPS.every((step) => next.seen[step])) {
    next.ended = 'done';
  }

  return { state: next, bubble: visibleBubble(next), warn };
}

/** Apply one event and tell tour listeners when it ends. Next never runs Atlas. */
export function commitCoachEvent(state: CoachState, event: CoachEvent): CoachState {
  const view = nextStep(state, event);
  if (view.state !== state && state.ended !== view.state.ended && view.state.ended) {
    if (replayActive) {
      replayActive = false;
      emitReplayEnded(view.state.ended);
    } else {
      emitTourEnded(view.state.ended);
    }
  }
  return view.state;
}

export function isReplayActive(): boolean {
  return replayActive;
}

export function applyEnvironment(
  state: CoachState,
  input: {
    active: boolean;
    levelsStatus: CoachLevelsStatus;
    sheetOpen: boolean;
    searchOpen: boolean;
  }
): CoachView {
  let view = nextStep(state, { type: 'analysis', present: !input.active });
  view = nextStep(view.state, { type: 'levels', status: input.levelsStatus });
  view = nextStep(view.state, { type: 'sheet', open: input.sheetOpen });
  view = nextStep(view.state, { type: 'search', open: input.searchOpen });
  return view;
}

const tourListeners = new Set<(ended: TourEnded) => void>();
const replayListeners = new Set<(ended: TourEnded) => void>();
const resetListeners = new Set<() => void>();
let replayActive = false;

export function subscribeTourEnded(cb: (ended: TourEnded) => void): () => void {
  tourListeners.add(cb);
  return () => {
    tourListeners.delete(cb);
  };
}

function emitTourEnded(ended: TourEnded): void {
  tourListeners.forEach((listener) => listener(ended));
}

export function subscribeReplayEnded(cb: (ended: TourEnded) => void): () => void {
  replayListeners.add(cb);
  return () => {
    replayListeners.delete(cb);
  };
}

function emitReplayEnded(ended: TourEnded): void {
  replayListeners.forEach((listener) => listener(ended));
}

export function onCoachReset(cb: () => void): () => void {
  resetListeners.add(cb);
  return () => {
    resetListeners.delete(cb);
  };
}

async function storage() {
  const mod = await import('@react-native-async-storage/async-storage');
  return mod.default;
}

export async function getTourEnded(): Promise<TourEnded | null> {
  try {
    const value = await (await storage()).getItem(ENDED_KEY);
    return value === 'done' || value === 'skipped' ? value : null;
  } catch (error) {
    console.error('[coach] ended flag was not read', error);
    return null;
  }
}

async function loadStoredCoach(): Promise<{
  seen: Partial<Record<CoachStep, boolean>>;
  ended: TourEnded | null;
}> {
  const store = await storage();
  const pairs = await store.multiGet([...COACH_STEPS.map((step) => STEP_KEY[step]), ENDED_KEY]);
  const seen: Partial<Record<CoachStep, boolean>> = {};
  for (const step of COACH_STEPS) {
    const match = pairs.find(([key]) => key === STEP_KEY[step]);
    if (match?.[1] === '1') seen[step] = true;
  }
  const endedRaw = pairs.find(([key]) => key === ENDED_KEY)?.[1];
  const ended = endedRaw === 'done' || endedRaw === 'skipped' ? endedRaw : null;
  return { seen, ended };
}

async function persistCoachState(prev: CoachState, next: CoachState): Promise<void> {
  try {
    const store = await storage();
    const writes: [string, string][] = [];
    for (const step of COACH_STEPS) {
      if (!prev.seen[step] && next.seen[step]) writes.push([STEP_KEY[step], '1']);
    }
    if (prev.ended !== next.ended && next.ended) {
      writes.push([ENDED_KEY, next.ended]);
    }
    if (writes.length > 0) await store.multiSet(writes);
  } catch (error) {
    console.error('[coach] progress was not saved', error);
  }
}

async function clearCoachStorage(): Promise<void> {
  const store = await storage();
  await store.multiRemove([...COACH_STEPS.map((step) => STEP_KEY[step]), ENDED_KEY]);
}

export async function resetCoachTips(): Promise<void> {
  try {
    await clearCoachStorage();
  } catch (error) {
    console.error('[coach] tips were not reset', error);
  }
  resetListeners.forEach((listener) => listener());
}

/** Start the tips over. The notification card does not react when this tour ends. */
export async function replayCoachTips(): Promise<void> {
  try {
    await clearCoachStorage();
  } catch (error) {
    console.error('[coach] tips were not replayed', error);
  }
  replayActive = true;
  resetListeners.forEach((listener) => listener());
}

export function useChartCoach(input: {
  active: boolean;
  levelsStatus: CoachLevelsStatus;
  sheetOpen: boolean;
  searchOpen: boolean;
}): {
  bubble: CoachStep | null;
  ready: boolean;
  mark: (step: CoachStep) => void;
  next: () => void;
  skip: () => void;
} {
  const [state, setState] = useState(initialCoachState);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void loadStoredCoach()
      .then((stored) => {
        if (cancelled) return;
        setHydrated(true);
        setState((current) => nextStep(current, { type: 'hydrate', ...stored }).state);
      })
      .catch((error) => {
        console.error('[coach] progress was not read', error);
        if (!cancelled) setHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => onCoachReset(() => setState(initialCoachState())), []);

  useEffect(() => {
    if (!input.active) return;
    if (input.levelsStatus === 'loading') console.warn('[coach] levels loading; tour deferred');
    if (input.levelsStatus === 'failed') console.warn('[coach] levels failed; tour deferred');
  }, [input.active, input.levelsStatus]);

  const mark = useCallback((step: CoachStep) => {
    setState((current) => {
      const next = commitCoachEvent(current, { type: 'action', step });
      void persistCoachState(current, next);
      return next;
    });
  }, []);

  const next = useCallback(() => {
    setState((current) => {
      const visible = applyEnvironment(current, input).state;
      const advanced = commitCoachEvent(visible, { type: 'next' });
      void persistCoachState(current, advanced);
      return advanced;
    });
  }, [input]);

  const skip = useCallback(() => {
    setState((current) => {
      const nextState = commitCoachEvent(current, { type: 'skip' });
      void persistCoachState(current, nextState);
      return nextState;
    });
  }, []);

  const view = applyEnvironment(state, input);
  return {
    bubble: hydrated ? view.bubble : null,
    ready: hydrated,
    mark,
    next,
    skip,
  };
}

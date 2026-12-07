import assert from 'node:assert/strict';
import {
  commitCoachEvent,
  initialCoachState,
  isReplayActive,
  nextStep,
  replayCoachTips,
  subscribeTourEnded,
  type CoachState,
  type TourEnded,
} from './coachMarks';

function ready(state: CoachState = initialCoachState()): CoachState {
  return nextStep(state, { type: 'levels', status: 'ready' }).state;
}

async function main() {
  const start = ready();
  assert.equal(nextStep(start, { type: 'levels', status: 'ready' }).bubble, 'levels');

  const afterLevels = nextStep(start, { type: 'action', step: 'levels' });
  assert.equal(afterLevels.bubble, 'atlas');
  assert.equal(afterLevels.state.seen.levels, true);

  const earlyTimeframe = nextStep(start, { type: 'action', step: 'timeframe' });
  assert.equal(earlyTimeframe.state.seen.timeframe, true);
  assert.equal(earlyTimeframe.bubble, 'levels');

  let state = start;
  for (const step of ['levels', 'atlas', 'ticker', 'timeframe'] as const) {
    state = nextStep(state, { type: 'action', step }).state;
  }
  assert.equal(state.ended, 'done');
  assert.equal(nextStep(state, { type: 'levels', status: 'ready' }).bubble, null);

  const skipped = nextStep(start, { type: 'skip' });
  assert.equal(skipped.state.ended, 'skipped');
  assert.equal(skipped.bubble, null);
  assert.equal(nextStep(skipped.state, { type: 'action', step: 'levels' }).state.ended, 'skipped');

  const sheet = nextStep(start, { type: 'sheet', open: true });
  assert.equal(sheet.bubble, null);
  assert.equal(nextStep(sheet.state, { type: 'sheet', open: false }).bubble, 'levels');

  const search = nextStep(start, { type: 'search', open: true });
  assert.equal(search.bubble, null);
  assert.equal(nextStep(search.state, { type: 'search', open: false }).bubble, 'levels');

  const historical = nextStep(start, { type: 'analysis', present: true });
  assert.equal(historical.bubble, null);

  const loading = nextStep(start, { type: 'levels', status: 'loading' });
  assert.equal(loading.warn, 'levels loading');
  assert.equal(loading.bubble, null);
  const failed = nextStep(start, { type: 'levels', status: 'failed' });
  assert.equal(failed.warn, 'levels failed');
  assert.equal(failed.bubble, null);

  const idle = initialCoachState();
  const untouched = nextStep(idle, { type: 'next' });
  assert.equal(untouched.state, idle);
  assert.equal(untouched.bubble, null);

  let stepped = start;
  const order = ['levels', 'atlas', 'timeframe', 'ticker'] as const;
  for (let i = 0; i < order.length - 1; i += 1) {
    const view = nextStep(stepped, { type: 'next' });
    assert.equal(view.state.seen[order[i]], true);
    assert.equal(view.bubble, order[i + 1]);
    stepped = view.state;
  }

  const heard: TourEnded[] = [];
  const unsubscribe = subscribeTourEnded((ended) => heard.push(ended));
  const finished = commitCoachEvent(stepped, { type: 'next' });
  unsubscribe();
  assert.equal(finished.ended, 'done');
  assert.equal(finished.seen.ticker, true);
  assert.deepEqual(heard, ['done']);

  let mixed = start;
  mixed = nextStep(mixed, { type: 'action', step: 'levels' }).state;
  mixed = nextStep(mixed, { type: 'next' }).state;
  mixed = nextStep(mixed, { type: 'action', step: 'timeframe' }).state;
  const mixedDone = commitCoachEvent(mixed, { type: 'next' });
  assert.equal(mixedDone.seen.atlas, true);
  assert.equal(mixedDone.seen.ticker, true);
  assert.equal(mixedDone.ended, 'done');

  let analyzeCalls = 0;
  const handleAnalyze = () => {
    analyzeCalls += 1;
  };
  let tour = start;
  while (nextStep(tour, { type: 'levels', status: 'ready' }).bubble) {
    tour = nextStep(tour, { type: 'next' }).state;
  }
  handleAnalyze;
  assert.equal(tour.ended, 'done');
  assert.equal(tour.seen.atlas, true);
  assert.equal(analyzeCalls, 0);

  const replayHeard: TourEnded[] = [];
  const stopReplayListen = subscribeTourEnded((ended) => replayHeard.push(ended));
  await replayCoachTips();
  assert.equal(isReplayActive(), true);
  let replay = start;
  for (let i = 0; i < 4; i += 1) replay = commitCoachEvent(replay, { type: 'next' });
  assert.equal(replay.ended, 'done');
  assert.deepEqual(replayHeard, []);
  assert.equal(isReplayActive(), false);
  stopReplayListen();

  const skipHeard: TourEnded[] = [];
  const stopSkipListen = subscribeTourEnded((ended) => skipHeard.push(ended));
  await replayCoachTips();
  const replaySkipped = commitCoachEvent(ready(), { type: 'skip' });
  assert.equal(replaySkipped.ended, 'skipped');
  assert.deepEqual(skipHeard, []);
  assert.equal(isReplayActive(), false);
  stopSkipListen();

  const afterReplay: TourEnded[] = [];
  const stopAfter = subscribeTourEnded((ended) => afterReplay.push(ended));
  let again = start;
  for (let i = 0; i < 3; i += 1) again = nextStep(again, { type: 'next' }).state;
  commitCoachEvent(again, { type: 'next' });
  assert.deepEqual(afterReplay, ['done']);
  stopAfter();

  console.log('coachMarks tests passed');
}

main();

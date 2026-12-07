import assert from 'node:assert/strict';
import { initialCoachState, nextStep, type CoachState } from './coachMarks';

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

  console.log('coachMarks tests passed');
}

main();

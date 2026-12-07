import assert from 'node:assert/strict';
import { createAutoAdvance, type AutoAdvanceTimer } from './autoAdvance';

function harness() {
  let stored = '';
  let navigations = 0;
  let queued: { fn: () => void } | null = null;
  const controller = createAutoAdvance({
    next: () => {
      navigations += 1;
    },
    delayMs: 250,
    schedule: (fn) => {
      queued = { fn };
      const timer: AutoAdvanceTimer = {
        cancel: () => {
          if (queued?.fn === fn) queued = null;
        },
      };
      return timer;
    },
  });
  return {
    controller,
    select(value: string) {
      controller.advance(() => {
        stored = value;
      });
    },
    run() {
      const pending = queued;
      queued = null;
      pending?.fn();
    },
    hasTimer() {
      return queued !== null;
    },
    stored: () => stored,
    navigations: () => navigations,
  };
}

function main() {
  const once = harness();
  once.select('day');
  assert.equal(once.navigations(), 0);
  assert.equal(once.hasTimer(), true);
  once.run();
  assert.equal(once.navigations(), 1);
  assert.equal(once.stored(), 'day');

  const twice = harness();
  twice.select('day');
  twice.select('swing');
  twice.run();
  assert.equal(twice.navigations(), 1);
  assert.equal(twice.stored(), 'swing');
  assert.equal(twice.hasTimer(), false);

  const cancelled = harness();
  cancelled.select('new');
  cancelled.controller.cancel();
  assert.equal(cancelled.hasTimer(), false);
  cancelled.run();
  assert.equal(cancelled.navigations(), 0);
  assert.equal(cancelled.stored(), 'new');

  const again = harness();
  again.select('beginner');
  again.controller.reset();
  assert.equal(again.hasTimer(), false);
  again.select('experienced');
  again.run();
  assert.equal(again.navigations(), 1);
  assert.equal(again.stored(), 'experienced');

  console.log('useAutoAdvance tests passed');
}

main();
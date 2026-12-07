import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  applyCardAction,
  cardPrimaryLabel,
  cardTimesForDecision,
  decideCard,
  emptyCardRecord,
  fallbackDueFor,
  handleCardChoice,
  readPermissionForRegistration,
  requestSystemPermission,
  resolvePushPermission,
  setPermissionClientForTests,
  swipeCountsAsNotNow,
  type PushPermissionState,
} from './pushPermission';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function showable(overrides: Partial<Parameters<typeof decideCard>[0]> = {}) {
  return decideCard({
    status: 'denied',
    tourEnded: 'done',
    fallbackDue: false,
    timesShown: 0,
    lastDeclinedAt: null,
    now: 0,
    ...overrides,
  });
}

async function main() {
  let calls = 0;
  const denied = await resolvePushPermission(
    { status: 'denied', canAskAgain: false },
    async () => {
      calls += 1;
      return { status: 'granted', canAskAgain: true };
    }
  );
  assert.equal(calls, 0);
  assert.equal(denied.status, 'denied');

  const asked = await resolvePushPermission(
    { status: 'undetermined', canAskAgain: true },
    async () => {
      calls += 1;
      return { status: 'granted', canAskAgain: false };
    }
  );
  assert.equal(calls, 1);
  assert.equal(asked.status, 'granted');

  let registrationRequests = 0;
  const readOnly = await readPermissionForRegistration(async () => {
    return { status: 'undetermined', canAskAgain: true };
  });
  assert.equal(readOnly.status, 'undetermined');
  assert.equal(registrationRequests, 0);
  const registrationSource = readFileSync('src/lib/usePushNotifications.ts', 'utf8');
  const registrationFn = registrationSource.slice(
    registrationSource.indexOf('async function registerForPushNotifications'),
    registrationSource.indexOf('async function registerTokenWithBackend')
  );
  assert.equal(registrationFn.includes('requestPermissionsAsync'), false);
  assert.ok(registrationFn.indexOf('ensureAndroidChannels') < registrationFn.indexOf('getPermissionsAsync'));

  assert.equal(showable(), 'show');
  assert.equal(showable({ status: 'granted', tourEnded: null, fallbackDue: false }), 'skip_granted');
  assert.equal(
    showable({ status: 'granted', tourEnded: 'done', fallbackDue: true, timesShown: 0 }),
    'skip_granted'
  );
  assert.equal(showable({ tourEnded: null, fallbackDue: false }), 'skip_not_ready');
  assert.equal(showable({ tourEnded: null, fallbackDue: true }), 'show');
  assert.equal(showable({ timesShown: 2 }), 'skip_cap');
  assert.equal(showable({ timesShown: 2, lastDeclinedAt: 0, now: 8 * DAY }), 'skip_cap');
  assert.equal(showable({ timesShown: 1, lastDeclinedAt: 0, now: 6 * DAY + 23 * HOUR }), 'skip_cooldown');
  assert.equal(showable({ timesShown: 1, lastDeclinedAt: 0, now: 7 * DAY }), 'show');
  assert.equal(cardTimesForDecision({ ...emptyCardRecord(), accepted: true, timesShown: 1 }), 2);

  let requests = 0;
  const accepted = await handleCardChoice('turn_on', emptyCardRecord(), 10, async () => {
    requests += 1;
  });
  assert.equal(requests, 1);
  assert.equal(accepted.accepted, true);

  const declined = await handleCardChoice('not_now', emptyCardRecord(), 25, async () => {
    requests += 1;
  });
  assert.equal(requests, 1);
  assert.equal(declined.lastDeclinedAt, 25);
  assert.equal(declined.accepted, false);
  assert.equal(applyCardAction(emptyCardRecord(), 'not_now', 40).lastDeclinedAt, 40);
  assert.equal(swipeCountsAsNotNow(81), true);
  assert.equal(swipeCountsAsNotNow(10), false);

  assert.equal(cardPrimaryLabel(true), 'Turn on notifications');
  assert.equal(cardPrimaryLabel(false), 'Open settings');

  const order: string[] = [];
  let permissionCalls = 0;
  let settingsOpens = 0;
  let release: (state: PushPermissionState) => void = () => {};
  const gate = new Promise<PushPermissionState>((resolve) => {
    release = resolve;
  });
  setPermissionClientForTests({
    ensureChannels: async () => {
      order.push('channels');
    },
    getPermissions: async () => ({ status: 'undetermined', canAskAgain: true }),
    requestPermissions: async () => {
      permissionCalls += 1;
      order.push('request');
      return gate;
    },
    openSettings: async () => {
      settingsOpens += 1;
    },
    onGranted: () => {},
    updateSnapshot: () => {},
  });
  const first = requestSystemPermission();
  const second = requestSystemPermission();
  release({ status: 'granted', canAskAgain: false });
  const [firstResult, secondResult] = await Promise.all([first, second]);
  assert.equal(permissionCalls, 1);
  assert.equal(firstResult, 'granted');
  assert.equal(secondResult, 'granted');
  assert.deepEqual(order, ['channels', 'request']);

  setPermissionClientForTests({
    ensureChannels: async () => {
      order.push('channels-blocked');
    },
    getPermissions: async () => ({ status: 'denied', canAskAgain: false }),
    requestPermissions: async () => {
      permissionCalls += 1;
      return { status: 'granted', canAskAgain: false };
    },
    openSettings: async () => {
      settingsOpens += 1;
    },
    onGranted: () => {},
    updateSnapshot: () => {},
  });
  const opened = await requestSystemPermission();
  assert.equal(opened, 'opened_settings');
  assert.equal(settingsOpens, 1);
  assert.equal(permissionCalls, 1);
  assert.equal(order.includes('channels-blocked'), true);

  assert.equal(fallbackDueFor(null, 'session-a'), false);
  assert.equal(fallbackDueFor('session-a', 'session-a'), false);
  assert.equal(fallbackDueFor('session-a', 'session-b'), true);

  setPermissionClientForTests(null);
  console.log('pushPermission tests passed');
}

main();

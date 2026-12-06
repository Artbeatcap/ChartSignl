import assert from 'node:assert/strict';
import { resolvePushPermission } from './pushPermission';

async function main() {
  let calls = 0;
  const result = await resolvePushPermission(
    { status: 'denied', canAskAgain: false },
    async () => {
      calls += 1;
      return { status: 'granted', canAskAgain: true };
    }
  );

  assert.equal(calls, 0);
  assert.equal(result.status, 'denied');
  assert.equal(result.canAskAgain, false);

  const asked = await resolvePushPermission(
    { status: 'undetermined', canAskAgain: true },
    async () => {
      calls += 1;
      return { status: 'granted', canAskAgain: false };
    }
  );
  assert.equal(calls, 1);
  assert.equal(asked.status, 'granted');
  console.log('pushPermission tests passed');
}

main();

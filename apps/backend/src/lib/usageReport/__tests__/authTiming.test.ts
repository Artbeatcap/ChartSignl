import assert from 'node:assert/strict';
import { classifyAuthMethod } from '../authMethod.js';
import { classifyVerificationTime } from '../verificationTiming.js';

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

test('earliest identity wins over a later-linked Google account', () => {
  assert.equal(
    classifyAuthMethod({
      identities: [
        { provider: 'email', createdAt: '2026-01-01T00:00:00.000Z' },
        { provider: 'google', createdAt: '2026-06-01T00:00:00.000Z' },
      ],
    }),
    'email'
  );
  assert.equal(
    classifyAuthMethod({
      identities: [
        { provider: 'google', createdAt: '2026-01-01T00:00:00.000Z' },
        { provider: 'email', createdAt: '2026-06-01T00:00:00.000Z' },
      ],
    }),
    'google'
  );
});

test('without timestamps, email is preferred over Google/Apple when both exist', () => {
  assert.equal(
    classifyAuthMethod({ identities: [{ provider: 'google' }, { provider: 'email' }] }),
    'email'
  );
  assert.equal(classifyAuthMethod({ providers: ['google', 'email'] }), 'email');
  assert.equal(classifyAuthMethod({ appProvider: 'apple' }), 'apple');
  assert.equal(classifyAuthMethod({ providers: ['google'] }), 'google');
  assert.equal(classifyAuthMethod({}), 'email');
});

test('classifyVerificationTime buckets match the weekly report ranges', () => {
  const end = Date.parse('2026-12-14T05:00:00.000Z');
  const created = '2026-12-08T12:00:00.000Z';
  assert.equal(classifyVerificationTime(created, '2026-12-08T12:04:00.000Z', end), 'under_5m');
  assert.equal(classifyVerificationTime(created, '2026-12-08T12:19:00.000Z', end), 'from_5m_to_20m');
  assert.equal(classifyVerificationTime(created, '2026-12-08T13:00:00.000Z', end), 'from_20m_to_24h');
  assert.equal(classifyVerificationTime(created, '2026-12-10T12:00:00.000Z', end), 'over_24h');
  assert.equal(classifyVerificationTime(created, null, end), 'unconfirmed');
  assert.equal(classifyVerificationTime(created, '2026-12-15T12:00:00.000Z', end), 'unconfirmed');
});

test('one missing timestamp does not turn a later link into the signup method', () => {
  assert.equal(classifyAuthMethod({ identities: [
    { provider: 'email' }, { provider: 'google', createdAt: '2026-12-10T10:00:00Z' },
  ] }), 'email');
});

test('verification timing handles exact thresholds and the end-exclusive weekly cutoff', () => {
  const created = '2026-12-08T12:00:00.000Z';
  const start = Date.parse(created);
  const end = start + 2 * 86_400_000;
  const bucket = (delay: number) => classifyVerificationTime(created, new Date(start + delay).toISOString(), end);
  assert.equal(bucket(300_000), 'from_5m_to_20m');
  assert.equal(bucket(1_200_000), 'from_20m_to_24h');
  assert.equal(bucket(86_400_000), 'from_20m_to_24h');
  assert.equal(bucket(86_400_001), 'over_24h');
  assert.equal(bucket(end - start), 'unconfirmed');
});

console.log(`authTiming tests: ${passed} passed`);

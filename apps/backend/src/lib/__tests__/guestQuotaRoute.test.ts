import assert from 'node:assert/strict';
import test from 'node:test';

// Run this file as its own test process. Install the HTTP double before Supabase initializes.
process.env.SUPABASE_URL = 'https://fixture.invalid';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'offline-only';
process.env.OPENAI_API_KEY = 'offline-only';
const cookie = '00000000-0000-4000-8000-000000000001';
const headers = { cookie: 'cs_guest=' + cookie, 'x-real-ip': '192.0.2.1' };
const events: Array<{ event_type: string; match_kind: string }> = [];
let rows: unknown[] = [];
let failRead = false;
let failWrite = false;
const unexpected: string[] = [];
const originalFetch = global.fetch;
global.fetch = async (request, init) => {
  const url = new URL(String(request));
  if (url.host === 'fixture.invalid' && url.pathname === '/rest/v1/guest_usage' && init?.method === 'GET') {
    if (failRead) return Response.json({ message: 'fixture lookup failure' }, { status: 400 });
    return Response.json(rows);
  }
  if (url.host === 'fixture.invalid' && url.pathname === '/rest/v1/guest_quota_events' && init?.method === 'POST') {
    events.push(JSON.parse(String(init.body)));
    if (failWrite) return Response.json({ message: 'fixture write failure' }, { status: 400 });
    return new Response(null, { status: 201 });
  }
  unexpected.push(url.pathname);
  throw new Error('Network disabled');
};
const { default: route } = await import('../../routes/analyzeGuest.js');
const { hashGuestIp } = await import('../guestUsage.js');
const ip_hash = hashGuestIp(headers['x-real-ip']);
const used = { guest_key: cookie, ip_hash, last_used_at: new Date().toISOString() };
const request = async (path: string, method = 'POST') => {
  events.length = 0;
  const response = await route.request(path, { method, headers });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(unexpected, []);
  return response;
};
test.after(() => { global.fetch = originalFetch; });

test('GET returns a lock without recording an attempted run', async () => {
  rows = [used];
  assert.deepEqual(await (await request('/', 'GET')).json(), { success: true, remaining: 0 });
  assert.deepEqual(events, []);
});

test('a denied request followed by a signup click records just one quota match', async () => {
  rows = [used];
  assert.equal((await request('/')).status, 429);
  // Concurrent telemetry calls can complete in either order.
  assert.deepEqual([...events].sort((a, b) => a.event_type.localeCompare(b.event_type)), [
    { event_type: 'blocked_analyze', match_kind: 'both' },
    { event_type: 'quota_match', match_kind: 'both' },
  ]);
  assert.equal((await request('/locked-cta')).status, 200);
  assert.deepEqual(events, [{ event_type: 'locked_cta', match_kind: 'both' }]);
});

test('a shared IP click can be observed without an attempted run or an identifier', async () => {
  rows = [{ ...used, guest_key: 'different' }];
  assert.equal((await request('/locked-cta')).status, 200);
  assert.deepEqual(events, [{ event_type: 'locked_cta', match_kind: 'ip' }]);
});

test('stale or unverifiable locks do not create click telemetry', async () => {
  rows = [];
  assert.equal((await request('/locked-cta')).status, 200);
  assert.deepEqual(events, []);
  failRead = true;
  try {
    assert.equal((await request('/locked-cta')).status, 200);
    assert.deepEqual(events, []);
  } finally { failRead = false; }
});

test('a telemetry outage preserves 429 responses and successful CTA navigation', async () => {
  rows = [{ ...used, ip_hash: 'different' }];
  failWrite = true;
  try {
    assert.equal((await request('/')).status, 429);
    assert.equal((await request('/locked-cta')).status, 200);
    assert.deepEqual(events, [{ event_type: 'locked_cta', match_kind: 'cookie' }]);
  } finally { failWrite = false; }
});
